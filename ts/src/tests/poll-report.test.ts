// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The warning for a failed poll names the HTTP status of the service's last answer, whatever the answer and the error of
 * the app look like. A server of the test answers, and the triggers use the libraries of the apps.
 */

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import axios from 'axios';
import nodeFetch from 'node-fetch';
import { channel } from 'node:diagnostics_channel';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { createPollReporter } from '../global/helpers/poll-report';
import { runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';

const PRIVATE = 'private detail';
const bodies: Record<string, string> = {
  json: JSON.stringify({ error: { message: PRIVATE, status: 'UNAUTHENTICATED' } }),
  list: JSON.stringify([{ message: PRIVATE }]),
  qore: JSON.stringify({ status: 401, err: 'AUTH', desc: PRIVATE }),
  text: PRIVATE,
  html: `<html><h1>${PRIVATE}</h1></html>`,
  none: '',
};

describe('The status of a failed poll', () => {
  const agent = new http.Agent({ keepAlive: true });
  let server: http.Server;
  let url: string;

  // /<status>/<body>/<delay in ms>; the status 0 closes the connection
  beforeAll(async () => {
    server = http.createServer((request, response) => {
      const [, status, body, delay] = String(request.url).split('/');
      setTimeout(
        () => {
          if (status === '0') {
            request.socket.destroy();
            return;
          }
          response.writeHead(Number(status), { 'Content-Type': 'text/plain' });
          response.end(bodies[body]);
        },
        Number(delay ?? 0)
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    agent.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // each throws an error of its own for an answer that failed, as the apps do: without the status
  const failure = () => new Error('Failed to get the items');
  const libraries: Record<string, (path: string) => Promise<void>> = {
    fetch: async (path) => {
      const response = await fetch(url + path);
      await response.text();
      if (!response.ok) throw failure();
    },
    http: (path) =>
      new Promise((resolve, reject) => {
        http
          .get(url + path, { agent }, (response) => {
            response.resume();
            response.on('end', () =>
              Number(response.statusCode) < 400 ? resolve() : reject(failure())
            );
          })
          .on('error', () => reject(failure()));
      }),
    axios: async (path) => {
      await axios.get(url + path).catch(() => {
        throw failure();
      });
    },
    'node-fetch': async (path) => {
      const response = await nodeFetch(url + path);
      await response.text();
      if (!response.ok) throw failure();
    },
    QorusRequest: async (path) => {
      await QorusRequest.get({ path }, { url, endpointId: 'synthetic' }).catch(() => {
        throw failure();
      });
    },
  };
  const names = Object.keys(libraries);
  const { fetch: get } = libraries;

  /** Runs polls of one trigger, and returns the states that the host gets */
  const run = async (...polls: (() => unknown)[]): Promise<number[]> => {
    const states: number[] = [];
    const checkpoint = {
      get: () => undefined,
      set: () => undefined,
      reportPoll: (state: number) => {
        states.push(state);
      },
    };
    await runWithTriggerCheckpoint(checkpoint, async () => {
      const reporter = createPollReporter();
      for (const poll of polls) {
        try {
          await poll();
          reporter.recovered();
        } catch (error) {
          reporter.failed(error);
        }
      }
    });
    return states;
  };

  describe.each(names)('with %s', (name) => {
    const send = libraries[name];

    it.each(Object.keys(bodies))('is the one of the answer, with the body "%s"', async (body) => {
      const states = await run(
        () => send(`/401/${body}`),
        () => send(`/401/${body}`),
        () => send(`/503/${body}`),
        () => send(`/200/${body}`),
        () => send(`/404/${body}`)
      );
      expect(states).toEqual([401, 503, 0, 404]);
    });

    it('is the one of the last page', async () => {
      const pages = async () => {
        await send('/200/json');
        await send('/200/json');
        await send('/429/json');
      };
      await expect(run(pages)).resolves.toEqual([429]);
    });

    it('is not named without an answer, also after one that failed', async () => {
      await expect(run(() => send('/0'))).resolves.toEqual([-2]);
      const pages = async () => {
        await send('/404/json').catch(() => undefined);
        await send('/0');
      };
      await expect(run(pages)).resolves.toEqual([-2]);
    });

    it('belongs to the trigger that sent the request', async () => {
      const codes = Array.from(
        { length: 20 },
        (_, i) => [400, 401, 403, 404, 429, 500, 503][i % 7]
      );
      const states = await Promise.all(
        codes.map((code, i) =>
          run(
            () => send(`/200/json/${(i * 7) % 20}`),
            () => send(`/${code}/json/${(i * 11) % 20}`)
          )
        )
      );
      expect(states).toEqual(codes.map((code) => [code]));
    });
  });

  it('is the one of the error, if the error has one', async () => {
    const error = (statusCode: number) => Object.assign(failure(), { statusCode });
    const poll = (statusCode: number) => async () => {
      await get('/401/json').catch(() => undefined);
      throw error(statusCode);
    };
    await expect(run(poll(503), poll(0))).resolves.toEqual([503, -1]);
  });

  it('is not named if the app goes on after the answer and fails for another reason', async () => {
    const poll = async () => {
      await get('/404/json').catch(() => undefined);
      await get('/200/json');
      throw new TypeError('another reason');
    };
    await expect(run(poll)).resolves.toEqual([-2]);
  });

  it('is the one of an expected answer, if the app then fails without another request', async () => {
    const poll = async () => {
      await get('/404/json').catch(() => undefined);
      throw new TypeError('another reason');
    };
    await expect(run(poll)).resolves.toEqual([404]);
  });

  // the answers arrive in the order of their delays; the app waits for both
  it.each([
    ['401 first and 200 last', '/401/json/0', '/200/json/30', 401],
    ['200 first and 401 last', '/200/json/0', '/401/json/30', 401],
    ['401 twice', '/401/json/0', '/401/json/30', 401],
    ['401 first and 503 last', '/401/json/0', '/503/json/30', -2],
    ['503 first and 401 last', '/503/json/0', '/401/json/30', -2],
  ])('with two requests at the same time: %s', async (_order, first, second, state) => {
    const poll = async () => {
      const results = await Promise.allSettled([get(first), get(second)]);
      if (results.some(({ status }) => status === 'rejected')) throw failure();
    };
    await expect(run(poll)).resolves.toEqual([state]);
  });

  it('is the one of the first answer that failed, if the app does not wait for the other', async () => {
    const poll = () => Promise.all([get('/401/json/0'), get('/503/json/30')]);
    await expect(run(poll)).resolves.toEqual([401]);
  });

  it('does not come from the poll before', async () => {
    const noRequest = () => {
      throw new TypeError('before the first request');
    };
    await expect(run(() => get('/401/json'), noRequest)).resolves.toEqual([401, -2]);
    const goesOn = () => get('/401/json').catch(() => undefined);
    await expect(run(goesOn, noRequest)).resolves.toEqual([-2]);
  });

  it('does not come from a late answer to the poll before', async () => {
    let late: Promise<unknown> = Promise.resolve();
    const states = await run(
      () => {
        late = get('/503/json/30').catch(() => undefined);
        return get('/401/json');
      },
      async () => {
        await late;
        throw new TypeError('before the first request');
      }
    );
    expect(states).toEqual([401, -2]);
  });

  it('does not come from requests outside of the polls', async () => {
    let poll: () => void = () => undefined;
    const waiting = new Promise<void>((_resolve, reject) => {
      poll = () => reject(failure());
    });
    const states = run(() => waiting);
    await get('/401/json').catch(() => undefined);
    poll();
    await expect(states).resolves.toEqual([-2]);
  });

  it('does not depend on what else is published to its channels', async () => {
    const poll = async () => {
      for (const name of ['undici:request:create', 'http.client.response.finish']) {
        channel(name).publish(undefined);
        channel(name).publish({ request: 'text', response: null });
      }
      await get('/401/json');
    };
    await expect(run(poll)).resolves.toEqual([401]);
    // an error of a listener would end the process in the next turn
    await new Promise((resolve) => setImmediate(resolve));
  });
});

describe('The events of requests', () => {
  afterEach(() => {
    jest.dontMock('node:diagnostics_channel');
    jest.resetModules();
  });

  const start = async (subscribe: jest.Mock) => {
    jest.resetModules();
    jest.doMock('node:diagnostics_channel', () => ({ subscribe }));
    const report = await import('../global/helpers/poll-report');
    const { runWithTriggerCheckpoint: runTrigger } =
      await import('../global/helpers/trigger-checkpoint');
    const reportPoll = jest.fn();
    const host = { get: () => undefined, set: () => undefined, reportPoll };
    return { create: () => runTrigger(host, report.createPollReporter), report, reportPoll };
  };

  it('are listened to once, from the first trigger on', async () => {
    const subscribe = jest.fn();
    const { create, report } = await start(subscribe);
    report.createPollReporter();
    expect(subscribe).not.toHaveBeenCalled();
    create();
    create();
    expect(subscribe.mock.calls.map(([name]) => name)).toEqual([
      'undici:request:create',
      'http.client.request.start',
      'undici:request:headers',
      'http.client.response.finish',
    ]);
  });

  it('are not needed for the warning', async () => {
    const subscribe = jest.fn(() => {
      throw new Error('not available');
    });
    const { create, reportPoll } = await start(subscribe);
    const reporter = create();
    reporter.failed(new Error('Failed to get the items'));
    reporter.failed({ statusCode: 401 });
    reporter.recovered();
    expect(reportPoll.mock.calls).toEqual([[-2], [401], [0]]);
  });
});
