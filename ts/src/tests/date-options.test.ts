// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { Client } from '@microsoft/microsoft-graph-client';
import * as adminApiClient from '@shopify/admin-api-client';
import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import outlook from '../apps/outlook';
import createDraftOrder from '../apps/shopify/actions/create-draft-order';
import createGiftCard from '../apps/shopify/actions/create-gift-card';
import { ListWebflowItems } from '../apps/webflow/actions';

jest.mock('@shopify/admin-api-client', () => ({ createAdminApiClient: jest.fn() }));

const TIME = '2026-12-28T10:00:00.000Z';

// a gift card's notification must be in the future: the clock stands before TIME, whenever the test runs
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-01T00:00:00.000Z'),
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval',
      'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

// lists the items of a Webflow collection: the limits by time of each request, and the error if the action fails
const listItems = async (options: object): Promise<{ calls: object[]; result: unknown }> => {
  const send = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async () => new Response('{"items": []}', { headers: { 'Content-Type': 'application/json' } })
    );
  try {
    const result = await (ListWebflowItems as unknown as IQoreAppActionWithFunction)
      .api_function({ collection: '1', ...options }, undefined, { conn_opts: { token: 'fixture' } } as any)
      .then(() => undefined, (error: unknown) => error);
    const calls = send.mock.calls.map(([url]) =>
      Object.fromEntries([...new URL(String(url)).searchParams].filter(([name]) => name.startsWith('lastPublished')))
    );
    return { calls, result };
  } finally {
    send.mockRestore();
  }
};

// an action gets the value of a date option as a text from Qore; a script can give a Date object
describe.each([
  ['a text', (time: string): unknown => time],
  ['a text with a time zone', (time: string): unknown => time.replace('10:00:00.000Z', '11:00:00+01:00')],
  ['a Date object', (time: string): unknown => new Date(time)],
])('a date option given as %s', (_name, make) => {
  describe('Shopify', () => {
    const context = { conn_opts: { token: 'fixture', shop: 'store' } } as any;
    let input: any;

    beforeEach(() => {
      jest.mocked(adminApiClient.createAdminApiClient).mockReturnValue({
        request: async (_query: string, { variables }: any) => {
          input = variables.input;
          return { data: { draftOrderCreate: { draftOrder: {} }, giftCardCreate: { giftCard: {} } } };
        },
      } as any);
    });

    it('is sent with a draft order', async () => {
      await (createDraftOrder as unknown as IQoreAppActionWithFunction).api_function(
        { lineItems: [{ title: 'x', quantity: 1 }], reserveInventoryUntil: make(TIME) },
        undefined,
        context
      );
      expect(input.reserveInventoryUntil).toBe(TIME);
    });

    it('is sent with a gift card', async () => {
      await (createGiftCard as unknown as IQoreAppActionWithFunction).api_function(
        { initialValue: 5, expiresOn: make(TIME), recipientAttributes: { id: '1', sendNotificationAt: make(TIME) } },
        undefined,
        context
      );
      expect(input.recipientAttributes.sendNotificationAt).toBe(TIME);
      expect(input.expiresOn).toBe('2026-12-28');
    });
  });

  describe('Outlook', () => {
    const list = outlook('en').actions.find(
      (action) => action.action === 'list-events'
    ) as IQoreAppActionWithFunction;

    it.each([
      [{ startDateTime: TIME }, `start/dateTime ge '${TIME}'`],
      [{ endDateTime: TIME }, `end/dateTime le '${TIME}'`],
      [{ startDateTime: TIME, endDateTime: TIME }, `start/dateTime ge '${TIME}' and end/dateTime le '${TIME}'`],
    ])('limits the list of events: %j', async (times, expected) => {
      const filter = jest.fn();
      const request: any = {
        select: () => request,
        top: () => request,
        orderby: () => request,
        filter: (text: string) => {
          filter(text);
          return request;
        },
        get: async () => ({ value: [] }),
      };
      const init = jest.spyOn(Client, 'initWithMiddleware').mockReturnValue({ api: () => request } as any);
      try {
        await list.api_function(
          { calendarId: 'c', ...Object.fromEntries(Object.entries(times).map(([key, time]) => [key, make(time)])) },
          undefined,
          { conn_opts: { token: 'fixture' } } as any
        );
      } finally {
        init.mockRestore();
      }
      expect(filter.mock.calls).toEqual([[expected]]);
    });
  });

  describe('Webflow', () => {
    it.each([
      [{ gte: TIME }, { 'lastPublished[gte]': TIME }],
      [{ lte: TIME }, { 'lastPublished[lte]': TIME }],
      [{ gte: TIME, lte: TIME }, { 'lastPublished[gte]': TIME, 'lastPublished[lte]': TIME }],
    ])('limits the list of items: %j', async (times, expected) => {
      const { calls, result } = await listItems({
        lastPublished: Object.fromEntries(Object.entries(times).map(([key, time]) => [key, make(time)])),
      });
      expect(result).toBeUndefined();
      expect(calls).toEqual([expected]);
    });
  });
});

describe('Webflow', () => {
  it('lists all items without a date', async () => {
    expect(await listItems({})).toEqual({ calls: [{}], result: undefined });
    expect(await listItems({ lastPublished: {} })).toEqual({ calls: [{}], result: undefined });
  });

  it('sends nothing with a text that is not a date', async () => {
    const { calls, result } = await listItems({ lastPublished: { gte: 'x' } });
    expect(calls).toEqual([]);
    expect(String(result)).toContain('Invalid time value');
  });
});
