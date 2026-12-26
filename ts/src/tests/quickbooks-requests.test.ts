// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * What the actions of QuickBooks send. The library runs as it is; only the HTTP functions are replaced: its own for
 * requests that read, and fetch() for those that write.
 */

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import libraryFetch from 'node-fetch';
import quickbooks from '../apps/quickbooks';

jest.mock('node-fetch', () => jest.fn());

type TValues = Record<string, unknown>;

const context = {
  conn_opts: { token: 'fixture', realm_id: 'company', instance_type: 'sandbox-quickbooks' },
};
const app = quickbooks('en');

describe('QuickBooks requests', () => {
  // the record in QuickBooks, which a read answers
  let stored: { [entity: string]: TValues };

  beforeEach(() => {
    (libraryFetch as unknown as jest.Mock)
      .mockReset()
      .mockImplementation(async (_url, { method }) => {
        expect(method).toBe('get');
        return { ok: true, headers: new Headers(), json: async () => stored };
      });
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(
        async (_url, init) =>
          new Response(JSON.stringify({ [Object.keys(stored)[0]]: JSON.parse(String(init?.body)) }))
      );
  });
  afterEach(() => jest.restoreAllMocks());

  // runs an action and returns its one request that changes something
  const send = async (name: string, values: TValues) => {
    const action = app.actions.find(({ action }) => action === name) as IQoreAppActionWithFunction;
    await action.api_function(values as never, undefined, context as never);
    const writes = jest.mocked(global.fetch).mock.calls;
    expect(writes).toHaveLength(1);
    const [address, init] = writes[0];
    expect(init?.method).toBe('POST');
    const url = new URL(String(address));
    return {
      path: url.pathname,
      operation: url.searchParams.get('operation'),
      body: JSON.parse(String(init?.body)),
    };
  };

  describe('updates keep what is not filled in', () => {
    it.each([
      [
        'update_customer',
        'Customer',
        { customer_id: '5', email: 'new@example.com' },
        { PrimaryEmailAddr: { Address: 'new@example.com' } },
      ],
    ])('%s sends the new value as a partial update', async (name, entity, values, changed) => {
      // some values are masked in answers, so nothing that was read may be sent
      stored = {
        [entity]: { Id: '5', SyncToken: '3', Notes: 'old', PrimaryTaxIdentifier: 'XXXXXXX6789' },
      };
      await expect(send(name, values)).resolves.toEqual({
        path: `/v3/company/company/${entity.toLowerCase()}`,
        operation: 'update',
        body: { Id: '5', SyncToken: '3', sparse: true, ...changed },
      });
    });
  });

  describe('create_item', () => {
    const values = {
      name: 'Bolt',
      type: 'Inventory',
      income_account_id: '1',
      expense_account_id: '2',
      account_id: '3',
      quantity_on_hand: 10,
      track_quantity_on_hand: true,
      inventory_start_date: '2026-01-31',
    };

    beforeEach(() => {
      stored = { Item: {} };
    });

    it('sends the start date of an inventory item', async () => {
      const { body } = await send('create_item', values);
      expect(body).toEqual({
        Name: 'Bolt',
        Type: 'Inventory',
        IncomeAccountRef: { value: '1' },
        ExpenseAccountRef: { value: '2' },
        AssetAccountRef: { value: '3' },
        TrackQtyOnHand: true,
        QtyOnHand: 10,
        InvStartDate: '2026-01-31',
      });
    });

    it('requires the start date for an inventory item only', async () => {
      const { options } = app.actions.find(({ action }) => action === 'create_item') as unknown as {
        options: { type: { get_dependent_options: (context: TValues) => Promise<TValues> } };
      };
      const getOptions = (type: string) => options.type.get_dependent_options({ opts: { type } });
      await expect(getOptions('Inventory')).resolves.toMatchObject({
        inventory_start_date: { type: 'string', required: true },
      });
      await expect(getOptions('Service')).resolves.toEqual({});

      const { inventory_start_date, ...others } = values;
      await expect(send('create_item', others)).rejects.toThrow(
        'Inventory start date is required for Inventory items.'
      );
      expect(global.fetch).not.toHaveBeenCalled();
      await expect(send('create_item', { ...others, type: 'Service' })).resolves.toMatchObject({
        body: { Name: 'Bolt', Type: 'Service' },
      });
    });

    // a date of another step comes with its time, and with its time zone or without one
    it.each([
      '2026-01-31',
      '2026-01-31T00:00:00+01:00',
      '2026-01-31T00:00:00-05:00',
      '20260131000000',
    ])('takes the day that %s shows', async (inventory_start_date) => {
      const { body } = await send('create_item', { ...values, inventory_start_date });
      expect(body.InvStartDate).toBe('2026-01-31');
    });

    it('refuses a text that is no day', async () => {
      await expect(
        send('create_item', { ...values, inventory_start_date: '31.1.2026' })
      ).rejects.toThrow('Inventory start date must be a date, for example 2026-12-31');
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
