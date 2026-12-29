// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * What the actions of QuickBooks send. The library runs as it is; only its HTTP function is replaced.
 */

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import fetch from 'node-fetch';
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
    jest.mocked(fetch as unknown as jest.Mock).mockReset();
    (fetch as unknown as jest.Mock).mockImplementation(async (_url, { method, body }) => {
      const answer = method === 'get' ? stored : { [Object.keys(stored)[0]]: JSON.parse(body) };
      return { ok: true, headers: new Headers(), json: async () => answer };
    });
  });

  // runs an action and returns its one request that changes something
  const send = async (name: string, values: TValues) => {
    const action = app.actions.find(({ action }) => action === name) as IQoreAppActionWithFunction;
    await action.api_function(values as never, undefined, context as never);
    const posts = (fetch as unknown as jest.Mock).mock.calls.filter(
      ([, { method }]) => method === 'post'
    );
    expect(posts).toHaveLength(1);
    const url = new URL(posts[0][0]);
    return {
      path: url.pathname,
      operation: url.searchParams.get('operation'),
      body: JSON.parse(posts[0][1].body),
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
});
