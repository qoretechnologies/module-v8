// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { gaxios } from 'google-auth-library';
import http from 'http';
import { AddressInfo } from 'net';
import { Readable } from 'stream';
import { sendConfirmed } from '../global/helpers/google-write-once';
import { createClaudeClient } from '../apps/claude/helpers/constants';
import { createPatreonClient } from '../apps/patreon/helpers/constants';
import { fetchConfirmed, fetchConfirmedJson, getNextHop } from '../global/helpers/redirected-write';

const TEXT =
  "The service didn't confirm the request. It may have been carried out: check before you send it again.";
const LOGIN = { Authorization: 'Bearer invented', 'x-api-key': 'invented' };

interface IRequest {
  method: string;
  url: string;
  body: string;
  headers: http.IncomingHttpHeaders;
}
type TAnswer = {
  status: number;
  location?: string;
  body?: string;
  delay?: number;
  type?: string;
};

const servers: http.Server[] = [];
/** A service that answers the requests in their order; the last answer is repeated */
const serve = async (answers: TAnswer[], beforeAnswer?: (server: http.Server) => void) => {
  const requests: IRequest[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const { method, url, headers } = request;
      requests.push({
        method: method!,
        url: url!,
        body: Buffer.concat(chunks).toString(),
        headers,
      });
      const answer = answers[Math.min(requests.length, answers.length) - 1];
      beforeAnswer?.(server);
      setTimeout(() => {
        response.writeHead(answer.status, {
          Connection: 'close',
          'Content-Type': answer.type ?? 'application/json',
          ...(answer.location !== undefined && { Location: answer.location }),
        });
        response.end(answer.body ?? '{"id":"1"}');
      }, answer.delay ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);

  return { requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

interface ISend {
  method?: string;
  body?: any;
  signal?: AbortSignal;
}
type TClient = (url: string, options?: ISend) => Promise<any>;

const CLIENTS: Array<[string, TClient]> = [
  [
    'fetch()',
    async (url, { method = 'POST', body, signal } = {}) => {
      const response = await fetchConfirmed(url, {
        method,
        headers: { ...LOGIN, ...(body && { 'Content-Type': 'application/json' }) },
        body,
        signal,
        ...(body instanceof ReadableStream && { duplex: 'half' }),
      } as RequestInit);
      if (!response.ok) {
        throw new Error(`HTTP status ${response.status}`);
      }

      return response.json();
    },
  ],
  [
    "Google's library",
    async (url, { method = 'POST', body, signal } = {}) => {
      const { data } = await new gaxios.Gaxios().request({
        url,
        method: method as any,
        headers: { ...LOGIN, ...(body && { 'Content-Type': 'application/json' }) },
        data: body instanceof ReadableStream ? Readable.fromWeb(body as any) : body,
        signal,
        adapter: sendConfirmed,
        retry: true,
      });

      return data;
    },
  ],
];
const BODY = '{"a":1}';
const fail = (promise: Promise<unknown>): Promise<Error> =>
  promise.then(
    () => {
      throw new Error('no error');
    },
    (error) => error
  );

describe.each(CLIENTS)('a request of %s that writes and is redirected', (_, send) => {
  it.each<[number, string, string, boolean]>([
    [301, 'POST', 'GET', false],
    [302, 'POST', 'GET', false],
    [303, 'POST', 'GET', false],
    [307, 'POST', 'POST', true],
    [308, 'POST', 'POST', true],
    [301, 'PUT', 'PUT', true],
    [302, 'PATCH', 'PATCH', true],
    [303, 'PUT', 'GET', false],
    [307, 'PUT', 'PUT', true],
  ])('at the same host: %i after %s becomes %s', async (status, method, next, keepsBody) => {
    const { requests, url } = await serve([{ status, location: '../b?c=d' }, { status: 200 }]);
    await expect(send(`${url}/x/a`, { method, body: BODY })).resolves.toEqual({ id: '1' });
    expect(requests.map((one) => [one.method, one.url, one.body])).toEqual([
      [method, '/x/a', BODY],
      [next, '/b?c=d', keepsBody ? BODY : ''],
    ]);
    expect(requests[1].headers).toMatchObject({
      authorization: LOGIN.Authorization,
      'x-api-key': LOGIN['x-api-key'],
    });
    expect(requests[1].headers['content-type']).toBe(keepsBody ? 'application/json' : undefined);
  });

  it('resolves each address against the one that answered', async () => {
    const { requests, url } = await serve([
      { status: 307, location: '/b/c' },
      { status: 308, location: 'd' },
      { status: 200 },
    ]);
    await send(`${url}/a`, { body: BODY });
    expect(requests.map((one) => one.url)).toEqual(['/a', '/b/c', '/b/d']);
  });

  it.each([301, 302, 303, 307, 308])(
    'to another port or name with %i: nothing is sent there',
    async (status) => {
      const other = await serve([{ status: 200 }]);
      const port = other.url.replace(/.*:/, '');
      for (const location of [
        `${other.url}/b?secret=invented`,
        `//localhost:${port}/b?secret=invented`,
      ]) {
        const { requests, url } = await serve([{ status, location }]);
        const error = await fail(send(`${url}/a`, { body: BODY }));
        expect(error.message).toBe(`${TEXT} (HTTP status ${status})`);
        expect(requests).toHaveLength(1);
      }
      expect(other.requests).toHaveLength(0);
    }
  );

  it.each([undefined, '', 'http://[', 'ftp://127.0.0.1/b'])(
    'to the address %p: it is not followed',
    async (location) => {
      const { requests, url } = await serve([{ status: 307, location }]);
      const error = await fail(send(`${url}/a`, { body: BODY }));
      expect(error.message).toBe(`${TEXT} (HTTP status 307)`);
      expect(requests).toHaveLength(1);
    }
  );

  it.each([':p@', 'user@', 'user:p@'])(
    'to the same host with a login in the address (%s): it is not followed',
    async (login) => {
      const answer: TAnswer = { status: 307 };
      const { requests, url } = await serve([answer, { status: 200 }]);
      answer.location = `${url.replace('//', `//${login}`)}/b`;
      const error = await fail(send(`${url}/a`, { body: BODY }));
      expect(error.message).toBe(`${TEXT} (HTTP status 307)`);
      expect(requests).toHaveLength(1);
    }
  );

  it('without an end: five redirects are followed', async () => {
    const { requests, url } = await serve([{ status: 307, location: '/a' }]);
    const error = await fail(send(`${url}/a`, { body: BODY }));
    expect(error.message).toBe(`${TEXT} (HTTP status 307)`);
    expect(requests).toHaveLength(6);
  });

  it('to a host that does not listen any more: the service had the request', async () => {
    const { requests, url } = await serve([{ status: 307, location: '/b' }], (server) =>
      server.close()
    );
    const error = await fail(send(`${url}/a`, { body: BODY }));
    expect(error.message).toBe(`${TEXT} (no answer after a redirect)`);
    expect(requests).toHaveLength(1);
    // the same address as the first one of a request: nothing was sent
    const unsent = await fail(send(`${url}/a`, { body: BODY }));
    expect(unsent.message).not.toContain(TEXT);
    expect(requests).toHaveLength(1);
  });

  it('has one time limit for all requests', async () => {
    const answers = [
      { status: 307, location: '/b', delay: 600 },
      { status: 200, delay: 600 },
    ];
    const slow = await serve(answers);
    const error = await fail(
      send(`${slow.url}/a`, { body: BODY, signal: AbortSignal.timeout(900) })
    );
    expect(error.message).toContain(TEXT);
    expect(slow.requests).toHaveLength(2);
    const enough = await serve(answers);
    await send(`${enough.url}/a`, { body: BODY, signal: AbortSignal.timeout(10000) });
    expect(enough.requests).toHaveLength(2);
  });

  it('sends nothing more if it is cancelled during the redirect', async () => {
    const controller = new AbortController();
    const { requests, url } = await serve([{ status: 307, location: '/b', delay: 200 }], () =>
      controller.abort()
    );
    const error = await fail(send(`${url}/a`, { body: BODY, signal: controller.signal }));
    expect(error.message).toContain(TEXT);
    expect(requests).toHaveLength(1);
  });

  it.each([
    [301, 'POST', false],
    [302, 'POST', false],
    [303, 'POST', false],
    [307, 'POST', true],
    [308, 'POST', true],
    [302, 'PUT', true],
    [303, 'PUT', false],
  ])(
    'with %i after %s, and then refused: still the write: %p',
    async (status, method, stillWrites) => {
      for (const then of [400, 401, 403, 404, 429, 500, 503]) {
        const { requests, url } = await serve([{ status, location: '/b' }, { status: then }]);
        const error = await fail(send(`${url}/a`, { method, body: BODY }));
        const unconfirmed = !stillWrites || then >= 500;
        expect([then, error.message.includes(TEXT)]).toEqual([then, unconfirmed]);
        expect(error.message).toContain(`${then}`);
        // also after 429, which the libraries otherwise answer with the same request
        expect([then, requests.length]).toEqual([then, 2]);
      }
    }
  );

  it('is not followed if its body is a stream, which can be sent once only', async () => {
    const { requests, url } = await serve([{ status: 307, location: '/b' }, { status: 200 }]);
    const body = new Blob([BODY]).stream();
    const error = await fail(send(`${url}/a`, { body }));
    expect(error.message).toBe(`${TEXT} (HTTP status 307)`);
    expect(requests.map((one) => one.body)).toEqual([BODY]);
  });

  it('is another one than a request that only reads, whose redirects the library follows', async () => {
    const other = await serve([{ status: 200 }]);
    const { requests, url } = await serve([{ status: 302, location: `${other.url}/b` }]);
    await expect(send(`${url}/a`, { method: 'GET' })).resolves.toEqual({ id: '1' });
    expect([requests.length, other.requests.length]).toEqual([1, 1]);
  });
});

describe('the address of a redirect', () => {
  const next = (from: string, location: string) =>
    getNextHop(
      { status: 307, headers: new Headers({ location }) },
      { url: new URL(from), method: 'POST', headers: new Headers(LOGIN), body: BODY }
    );

  it.each([
    ['https://a.example/x', 'https://a.example/y', 'https://a.example/y'],
    ['https://a.example/x', 'https://A.example:443/y', 'https://a.example/y'],
    ['https://a.example/x', '//a.example/y', 'https://a.example/y'],
    ['http://a.example/x', 'https://a.example/x', 'https://a.example/x'],
    ['http://a.example:80/x', 'https://a.example:443/x', 'https://a.example/x'],
    ['http://a.example:8080/x', '/y', 'http://a.example:8080/y'],
  ])('%s to %s is at the same host', (from, location, expected) => {
    const hop = next(from, location);
    expect(hop?.url.href).toBe(expected);
    expect(hop?.headers.get('authorization')).toBe(LOGIN.Authorization);
  });

  it.each([
    ['https://a.example/x', 'http://a.example/x'],
    ['https://a.example/x', 'https://a.example:8443/x'],
    ['http://a.example/x', 'https://a.example:8443/x'],
    ['http://a.example:8080/x', 'https://a.example/x'],
    ['http://a.example:443/x', 'https://a.example/x'],
    ['http://a.example/x', 'http://a.example:443/x'],
    ['https://a.example/x', 'https://www.a.example/x'],
    ['https://a.example/x', 'https://a.example.other.example/x'],
    ['https://a.example/x', 'https://a.example@other.example/x'],
    ['https://a.example/x', 'https://user@a.example/x'],
    ['https://a.example/x', 'https://user:p@a.example/x'],
    ['https://a.example/x', 'https://:p@a.example/x'],
    ['https://a.example/x', '\\\\other.example/x'],
    ['https://a.example/x', 'data:,x'],
  ])('%s to %s is at another host, or none', (from, location) => {
    expect(next(from, location)).toBeUndefined();
  });
});

describe('fetchConfirmed() with a Request object', () => {
  it('refuses one that writes before it is sent', async () => {
    const { requests, url } = await serve([{ status: 200 }]);
    const request = new Request(url, { method: 'POST', headers: LOGIN, body: 'b' });
    await expect(fetchConfirmed(request)).rejects.toThrow('not a Request object');
    await expect(fetchConfirmed(new Request(url), { method: 'DELETE' })).rejects.toThrow(
      'not a Request object'
    );
    expect(requests).toHaveLength(0);
  });

  it('sends one that reads', async () => {
    const { requests, url } = await serve([{ status: 200 }]);
    const response = await fetchConfirmed(new Request(url, { headers: LOGIN }));
    expect([response.status, requests.map(({ method }) => method)]).toEqual([200, ['GET']]);
  });
});

describe('fetchConfirmedJson()', () => {
  const PAGE = { status: 200, type: 'text/html', body: '<html>Please sign in</html>' };
  const UNCONFIRMED = /may have been carried out/;

  it.each([PAGE, { ...PAGE, body: '' }, { status: 201, body: '{"id":' }])(
    'does not take %j for a request that writes, and sends it once',
    async (answer) => {
      const { requests, url } = await serve([answer]);
      await expect(fetchConfirmedJson(url, { method: 'POST', body: BODY })).rejects.toThrow(
        UNCONFIRMED
      );
      expect(requests).toHaveLength(1);
    }
  );

  it.each([
    [{ status: 200, type: 'text/plain', body: '{"id":"1"}' }, 'POST'],
    [{ status: 204, body: '' }, 'DELETE'],
    // the library makes its error of a refusal
    [{ ...PAGE, status: 404 }, 'POST'],
    [PAGE, 'GET'],
  ])('gives the library %j for %s', async (answer, method) => {
    const { url } = await serve([answer]);
    const response = await fetchConfirmedJson(url, { method });
    expect(response.status).toBe(answer.status);
    expect(await response.text()).toBe(answer.body);
  });

  it.each(['application/json', 'text/plain'])(
    'reads an answer of the type %s once',
    async (type) => {
      const { url } = await serve([{ status: 200, type, body: '{"id":"1"}' }]);
      const clone = jest.spyOn(Response.prototype, 'clone');
      try {
        const response = await fetchConfirmedJson(url, { method: 'POST', body: BODY });
        expect(await response.json()).toEqual({ id: '1' });
        expect(clone).toHaveBeenCalledTimes(1);
      } finally {
        clone.mockRestore();
      }
    }
  );

  it('is what the clients of Claude and Patreon send with', async () => {
    const { requests, url } = await serve([PAGE]);
    const claude = createClaudeClient('invented').withOptions({ baseURL: url, maxRetries: 0 });
    const error = await fail(
      claude.messages.create({ model: 'invented', max_tokens: 1, messages: [] })
    );
    expect(`${error} ${(error as any).cause}`).toMatch(UNCONFIRMED);
    expect(requests).toHaveLength(1);

    const patreon: any = createPatreonClient('invented');
    expect(patreon.oauth.rest.options.fetch).toBe(fetchConfirmedJson);
  });
});
