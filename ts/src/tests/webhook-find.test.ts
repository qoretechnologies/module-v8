// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The webhook of a registration that had no answer is found by its address.  No request leaves the process.

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import helpScout from '../apps/helpscout';
import * as triggers from '../apps/helpscout/triggers';
import payPal from '../apps/paypal';
import * as payPalTriggers from '../apps/paypal/triggers';
import pipedrive from '../apps/pipedrive';
import * as pipedriveTriggers from '../apps/pipedrive/triggers';

const url = 'https://host.example/hook/invented';
const context = { conn_opts: { token: 'invented' }, opts: {} } as any;
const get = jest.spyOn(QorusRequest, 'get');
const deleteReq = jest.spyOn(QorusRequest, 'deleteReq');

/** Each list is one page of the answer */
const answer = (...pages: { id: number; url: string }[][]) =>
  get.mockImplementation(
    async (request: any) =>
      ({
        data: {
          ...(pages.length && { _embedded: { webhooks: pages[request.params.page - 1] } }),
          page: { number: request.params.page, size: 50, totalPages: pages.length },
        },
      }) as never
  );

beforeEach(() => {
  get.mockReset();
  deleteReq.mockReset();
  deleteReq.mockResolvedValue({ data: {} } as never);
});

afterAll(() => {
  jest.restoreAllMocks();
});

describe.each(Object.entries(triggers))('%s', (_name, trigger: any) => {
  it('finds its webhook, also on a later page, and deletes it with what it found', async () => {
    answer([{ id: 1, url: `${url}x` }], [{ id: 2, url }]);
    const found = await trigger.webhook_find(context, url);
    expect(found).toEqual({ webhook_id: '2' });
    expect(get.mock.calls.map(([request]: any) => request.path)).toEqual([
      '/v2/webhooks',
      '/v2/webhooks',
    ]);

    await trigger.webhook_deregister(context, url, found);
    expect(deleteReq.mock.calls.map(([request]: any) => request.path)).toEqual(['/v2/webhooks/2']);
  });
});

describe('The search for a webhook of Help Scout', () => {
  const find = () => triggers.HelpScoutNewCustomer.webhook_find(context, url);

  it('finds nothing without exactly one webhook with this address', async () => {
    answer();
    expect(await find()).toBeUndefined();
    answer([
      { id: 1, url: 'https://host.example/hook/other' },
      { id: 2, url: url.toUpperCase() },
    ]);
    expect(await find()).toBeUndefined();
    answer([
      { id: 1, url },
      { id: 2, url },
    ]);
    expect(await find()).toBeUndefined();
  });

  it('raises the error of the service', async () => {
    get.mockRejectedValue(new Error('no list today'));
    await expect(find()).rejects.toThrow('no list today');
  });

  it('needs a token', async () => {
    await expect(
      triggers.HelpScoutNewCustomer.webhook_find({ conn_opts: {}, opts: {} } as any, url)
    ).rejects.toThrow('token');
    expect(get).not.toHaveBeenCalled();
  });
});

describe('The list of a service without pages', () => {
  it.each(Object.entries(payPalTriggers))('PayPal %s', async (_name, trigger: any) => {
    const payPalContext = {
      conn_opts: { token: 'invented', environment: 'api-m.sandbox' },
      opts: {},
    };
    get.mockResolvedValue({
      data: {
        webhooks: [
          { id: 'a', url: `${url}x` },
          { id: 'b', url },
        ],
      },
    } as never);
    const found = await trigger.webhook_find(payPalContext, url);
    expect(found).toEqual({ webhookId: 'b' });
    expect(get.mock.calls.map(([request]: any) => request.path)).toEqual([
      '/v1/notifications/webhooks',
    ]);
    await trigger.webhook_deregister(payPalContext, url, found);
    expect(deleteReq.mock.calls.map(([request]: any) => request.path)).toEqual([
      '/v1/notifications/webhooks/b',
    ]);

    get.mockResolvedValue({ data: { webhooks: [] } } as never);
    expect(await trigger.webhook_find(payPalContext, url)).toBeUndefined();
  });

  it.each(Object.entries(pipedriveTriggers))('Pipedrive %s', async (_name, trigger: any) => {
    const webhooks = [
      { id: 1, subscription_url: `${url}x` },
      { id: 2, subscription_url: url },
    ];
    get.mockResolvedValue({ data: { success: true, data: webhooks } } as never);
    const found = await trigger.webhook_find(context, url);
    expect(found).toEqual({ webhook: { id: 2 } });
    expect(get.mock.calls.map(([request]: any) => request.path)).toEqual(['/v1/webhooks']);
    await trigger.webhook_deregister(context, url, found);
    expect(deleteReq.mock.calls.map(([request]: any) => request.path)).toEqual(['/v1/webhooks/2']);

    get.mockResolvedValue({ data: { success: true, data: null } } as never);
    expect(await trigger.webhook_find(context, url)).toBeUndefined();
  });
});

it.each([
  ['Help Scout', helpScout],
  ['PayPal', payPal],
  ['Pipedrive', pipedrive],
])('%s gives the module the search with each of its webhook triggers', (_name, app: any) => {
  const webhookTriggers = app('en').actions.filter((action: any) => action.webhook_register);
  expect(webhookTriggers.length).toBeGreaterThan(0);
  webhookTriggers.forEach((action: any) => {
    expect([action.action, typeof action.webhook_find]).toEqual([action.action, 'function']);
  });
});
