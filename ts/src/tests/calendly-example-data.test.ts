// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import createCalendlyApp from '../apps/calendly';
import { fetchCalendlyRecords } from '../apps/calendly/helpers/constants';

// Example data of the Calendly triggers: Calendly's own sample, or a static event if there is none

const TOKEN = 'made-up-token';
const requests: string[] = [];
let answers: Record<string, () => unknown>;

const request = async ({ path }: any, { url }: any): Promise<any> => {
  requests.push(`${url}${path}`);
  if (!answers[path]) {
    throw new Error(`unexpected request ${url}${path}`);
  }
  return { data: answers[path]() };
};

beforeEach(() => {
  requests.length = 0;
  answers = {
    '/users/me': () => ({ resource: { uri: 'user', current_organization: 'organization' } }),
    '/sample_webhook_data': () => ({ event: 'sample' }),
  };
  for (const name of ['get', 'post', 'put', 'patch', 'deleteReq'] as const) {
    jest.spyOn(QorusRequest, name).mockImplementation(request);
  }
});
afterEach(() => jest.restoreAllMocks());

const fail = () => {
  throw new Error('HTTP 403');
};
const USER = 'https://api.calendly.com/users/me';
const SAMPLE = 'https://api.calendly.com/sample_webhook_data';

/** Lists the differences between a value and the type that describes it */
const differences = (value: any, type: any, path = 'event'): string[] => {
  const name = typeof type === 'string' ? type : type.type;
  switch (name) {
    case 'string':
      return typeof value === 'string' && value ? [] : [`${path}: no text`];
    case 'number':
      return typeof value === 'number' ? [] : [`${path}: no number`];
    case 'bool':
      return typeof value === 'boolean' ? [] : [`${path}: no boolean`];
    case 'list':
      return Array.isArray(value) && value.length
        ? value.flatMap((entry, i) => differences(entry, type.element_type, `${path}[${i}]`))
        : [`${path}: no entries`];
    case 'hash':
      return [
        ...Object.keys(value ?? {})
          .filter((key) => !type.fields[key])
          .map((key) => `${path}.${key}: not described`),
        ...Object.entries<any>(type.fields).flatMap(([key, field]) =>
          differences(value?.[key], field.type, `${path}.${key}`)
        ),
      ];
    default:
      return [`${path}: unexpected type ${JSON.stringify(name)}`];
  }
};

describe.each([
  ['invitee_created', 'invitee.created'],
  ['invitee_canceled', 'invitee.canceled'],
  ['invitee_no_show_created', 'invitee_no_show.created'],
  ['new_form_submission_created', 'routing_form_submission.created'],
])('Calendly: %s', (action, event) => {
  const trigger: any = createCalendlyApp('en').actions.find((entry) => entry.action === action);
  const example = (opts: Record<string, unknown> = {}) =>
    trigger.get_example_event_data({ conn_opts: { token: TOKEN }, opts });

  it('returns the sample of the service', async () => {
    await expect(example()).resolves.toEqual({ event: 'sample' });
    expect(requests).toEqual([USER, SAMPLE]);
  });

  it.each([
    ['without options', {}],
    ['for an organization', { scope: 'organization' }],
    ['for a user', { scope: 'user' }],
    ['for a group', { scope: 'group', group: 'group' }],
  ])('returns a static event if there is no sample %s', async (_case, opts) => {
    answers['/sample_webhook_data'] = fail;
    const data = await example(opts);

    expect(requests).toEqual([USER, SAMPLE]);
    expect(data.event).toBe(event);
    expect(differences(data, trigger.event_info.type)).toEqual([]);
    expect(JSON.stringify(data)).not.toContain(TOKEN);
  });

  it('returns a static event that the caller can change', async () => {
    answers['/sample_webhook_data'] = fail;
    const data = await example();
    delete data.payload.tracking.utm_source;

    expect(differences(await example(), trigger.event_info.type)).toEqual([]);
  });

  it('returns a static event if the sample is empty', async () => {
    answers['/sample_webhook_data'] = () => undefined;

    expect((await example()).event).toBe(event);
    expect(requests).toEqual([USER, SAMPLE]);
  });

  it('reports a login that is not accepted', async () => {
    answers['/users/me'] = fail;

    await expect(example()).rejects.toThrow('HTTP 403');
    expect(requests).toEqual([USER]);
  });
});

it('reads the next page from the service, whatever host the page names', async () => {
  answers['/users'] = () => ({
    collection: [1],
    pagination: { next_page: 'https://other.example.com/more?page_token=2' },
  });
  answers['/more'] = () => ({ collection: [2], pagination: {} });

  await expect(fetchCalendlyRecords({ token: TOKEN, path: 'users' })).resolves.toEqual([1, 2]);
  expect(requests).toEqual(['https://api.calendly.com/users', 'https://api.calendly.com/more']);
});
