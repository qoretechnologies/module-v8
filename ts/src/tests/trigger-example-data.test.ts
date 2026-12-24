// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { readdirSync, readFileSync } from 'fs';
import http from 'http';
import https from 'https';
import { join } from 'path';
import { NewAzureDevOpsWorkItem, UpdatedAzureDevOpsWorkItem } from '../apps/azure-devops/triggers';

// Example data describes an event without making one

const requests: string[] = [];

beforeEach(() => {
  requests.length = 0;
  const record =
    (name: string) =>
    (...args: any[]): any => {
      requests.push(`${name} ${args[0]?.path ?? args[0]}`);
      return Promise.resolve({ data: { id: 'subscription', details: {} } });
    };
  for (const name of ['get', 'post', 'put', 'patch', 'deleteReq'] as const) {
    jest.spyOn(QorusRequest, name).mockImplementation(record(name));
  }
  jest.spyOn(global, 'fetch').mockImplementation(record('fetch'));
  for (const [name, client] of Object.entries({ http, https })) {
    for (const method of ['request', 'get'] as const) {
      jest.spyOn(client, method).mockImplementation((...args: any[]) => {
        requests.push(`${name}.${method} ${args[0]}`);
        throw new Error('no request is expected');
      });
    }
  }
});
afterEach(() => jest.restoreAllMocks());

const triggers: [string, any][] = [
  ['new work item', NewAzureDevOpsWorkItem],
  ['updated work item', UpdatedAzureDevOpsWorkItem],
];
const context = (opts?: Record<string, unknown>) => ({
  conn_opts: { token: 'token', organization: 'organization' },
  opts,
});

/** Lists the differences between a value and the type that describes it */
const differences = (value: any, type: any, path = 'event'): string[] => {
  const name = typeof type === 'string' ? type : type.type;
  if (name === 'string') {
    return typeof value === 'string' && value ? [] : [`${path}: no text`];
  }
  if (name === 'integer') {
    return Number.isInteger(value) ? [] : [`${path}: no integer`];
  }
  if (name !== 'hash') {
    return [`${path}: unexpected type ${JSON.stringify(name)}`];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [`${path}: no hash`];
  }
  if (!type.fields) {
    return [];
  }
  return [
    ...Object.keys(value)
      .filter((key) => !type.fields[key])
      .map((key) => `${path}.${key}: not described`),
    ...Object.entries<any>(type.fields).flatMap(([key, field]) =>
      key in value
        ? differences(value[key], field.type, `${path}.${key}`)
        : [`${path}.${key}: missing`]
    ),
  ];
};

describe.each(triggers)('Azure DevOps: %s', (_name, trigger) => {
  it.each([
    ['without options', undefined],
    ['with a project', { project: 'project' }],
    ['with a type', { project: 'project', itemType: 'Task' }],
    [
      'with a type and changed fields',
      { project: 'project', itemType: 'Task', changedFields: ['System.Title'] },
    ],
  ])('makes no request for example data %s', async (_case, opts) => {
    const example = await Promise.resolve(trigger.get_example_event_data(context(opts))).catch(
      () => undefined
    );

    expect(requests).toEqual([]);
    expect(example).toBeDefined();
  });

  it('has example data in the form of its event', async () => {
    const example = await trigger.get_example_event_data(context({ project: 'project' }));

    // the column of a board has an ID of the board in its name, so the example has none
    expect(
      differences(example, trigger.event_info.type).filter(
        (text) => !/_Kanban\.Column: missing$/.test(text)
      )
    ).toEqual([]);
  });

  it('returns an example that the caller can change', async () => {
    const project = context({ project: 'project' });
    const example = await trigger.get_example_event_data(project);
    const unchanged = JSON.stringify(example);
    for (const key of Object.keys(example.event ?? example)) {
      delete (example.event ?? example)[key];
    }

    expect(JSON.stringify(await trigger.get_example_event_data(project))).toBe(unchanged);
  });

  it('removes the registration that it is given', async () => {
    await trigger.webhook_deregister(context(), 'https://example.com/webhook', {
      subscriptionId: 'registered',
    });

    expect(requests).toEqual(['deleteReq /_apis/hooks/subscriptions/registered']);
  });

  it('registers the address that it is given', async () => {
    await expect(
      trigger.webhook_register(context({ project: 'project' }), 'https://example.com/webhook')
    ).resolves.toEqual({ subscriptionId: 'subscription' });

    expect(requests).toEqual(['post /_apis/hooks/subscriptions']);
    expect((QorusRequest.post as jest.Mock).mock.calls[0][0].data.consumerInputs.url).toBe(
      'https://example.com/webhook'
    );
  });
});

it('has no address of a service that collects requests in the sources', () => {
  const services =
    /webhook\.site|webhook\.cool|requestbin|pipedream\.net|beeceptor|hookbin|requestcatcher|mockbin|postb\.in|ptsv\d|typedwebhook|svix\.com\/in|smee\.io|ngrok|localtunnel|loca\.lt|trycloudflare|burpcollaborator|oastify|interact\.sh/i;
  const sources = join(__dirname, '..');
  const files = readdirSync(sources, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.[cm]?[jt]sx?$|\.json$/.test(file) && join(sources, file) !== __filename
  );

  expect(files.length).toBeGreaterThan(1000);
  expect(files.filter((file) => services.test(readFileSync(join(sources, file), 'utf8')))).toEqual(
    []
  );
});
