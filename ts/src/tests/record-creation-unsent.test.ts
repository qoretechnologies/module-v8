// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

jest.mock('../global/helpers', () => ({
  ...jest.requireActual('../global/helpers'),
  delay: jest.fn().mockResolvedValue(undefined),
}));

import { createActiveCampaignRecords } from '../apps/active-campaign/helpers/record-based/create-records';
import { createAirtableRecords } from '../apps/airtable/helpers/record-based/create-records';
import { createAsanaRecords } from '../apps/asana/helpers/record-based/create-records';
import { createAttioRecords } from '../apps/attio/helpers/record-based/create-records';
import { createNetsuiteRecords } from '../apps/netsuite/helpers/record-based/create-records';
import { createNotionRecords } from '../apps/notion/helpers/record-based/create-records';
import { createPipedriveRecords } from '../apps/pipedrive/helpers/record-based/create-records';
import { createQuickbooksRecords } from '../apps/quickbooks/helpers/record-based/create-records';
import { createShopifyRecords } from '../apps/shopify/helpers/record-based/create-records';
import { createTrelloRecords } from '../apps/trello/helpers/record-based/create-records';
import { createZohoCrmRecords } from '../apps/zohocrm/helpers/record-based/create-records';
import { upsertZohoCrmRecords } from '../apps/zohocrm/helpers/record-based/upsert-records';
import { StoredRecords } from './helpers/record-writes';
import { StandInService } from './helpers/stand-in-service';

/**
 * A request that cannot be made, as a value of a record has no form in its body or address, is not sent: its records
 * do not exist, and the error of the app says so.  The stand-in gives each app the answer of its service to a request
 * with records that it accepts.
 */

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

interface ICase {
  app: string;
  create: (context: any, records: any, options: any) => unknown;
  table: string;
  /** the column with the names of the records */
  column: string;
  /** the number of records in one request */
  batch: number;
  connection?: object;
  /** the value that cannot be sent, and its column, if it is not the one of the names */
  unsendable?: { column: string; value: unknown };
  /** the records of a request and the answer that creates them */
  getNames: (body: any, url: URL) => string[];
  getAnswer: (ids: string[], names: string[]) => unknown;
  answer?: (url: string) => unknown;
  status?: number;
  headers?: Record<string, string>;
}

const date = '2026-01-02T10:00:00.000Z';
const CASES: ICase[] = [
  {
    app: 'ActiveCampaign',
    create: createActiveCampaignRecords,
    table: 'Deals',
    column: 'title',
    batch: 1,
    connection: { instance_url: 'https://example.invalid' },
    getNames: (body) => [body.deal.title],
    getAnswer: ([id], [title]) => ({ deal: { id, title } }),
  },
  {
    app: 'Airtable',
    create: createAirtableRecords,
    table: 'Base/Tasks',
    column: 'Name',
    batch: 10,
    getNames: (body) => body.records.map(({ fields }: any) => fields.Name),
    getAnswer: (ids, names) => ({
      records: ids.map((id, i) => ({ id, createdTime: date, fields: { Name: names[i] } })),
    }),
    answer: (url) =>
      url.includes('/tables')
        ? { tables: [{ id: 'tbl1', name: 'Tasks', primaryFieldId: 'fld1', fields: [] }] }
        : { bases: [{ id: 'app1', name: 'Base', permissionLevel: 'create' }] },
  },
  {
    app: 'Asana',
    create: createAsanaRecords,
    table: 'Acme|Roadmap',
    column: 'name',
    batch: 1,
    getNames: (body) => [body.data.name],
    getAnswer: ([gid], [name]) => ({ data: { gid, name, projects: [] } }),
    answer: (url) => {
      if (url.includes('/projects')) return { data: [{ gid: 'proj1', name: 'Roadmap' }] };
      if (url.includes('/custom_fields')) return { data: [] };
      return { data: [{ gid: 'ws1', name: 'Acme' }] };
    },
  },
  {
    app: 'Attio',
    create: createAttioRecords,
    table: 'people',
    column: 'name',
    batch: 1,
    getNames: (body) => [body.data.values.name],
    getAnswer: ([id], [value]) => ({
      data: { id: { record_id: id }, created_at: date, values: { name: [{ value }] } },
    }),
  },
  {
    app: 'NetSuite',
    create: createNetsuiteRecords,
    table: 'customer',
    column: 'companyName',
    batch: 1,
    connection: { account_id: 'acct123' },
    getNames: (body) => [body.companyName],
    getAnswer: () => '',
    status: 204,
    headers: {
      location: 'https://acct123.suitetalk.api.netsuite.com/services/rest/record/v1/customer/1',
    },
  },
  {
    app: 'Notion',
    create: createNotionRecords,
    table: 'Tasks',
    column: 'Name',
    batch: 3,
    unsendable: { column: 'Number', value: BigInt(1) },
    getNames: (body) => [body.properties.Name.title[0].text.content],
    getAnswer: ([id], [name]) => ({
      object: 'page',
      id,
      created_time: date,
      last_edited_time: date,
      properties: { Name: { id: 'title', type: 'title', title: [{ plain_text: name }] } },
    }),
    answer: () => ({
      object: 'list',
      results: [
        {
          object: 'data_source',
          id: 'ds-1',
          title: [{ type: 'text', plain_text: 'Tasks', text: { content: 'Tasks' } }],
          properties: {
            Name: { id: 'title', name: 'Name', type: 'title', title: {} },
            Number: { id: 'n', name: 'Number', type: 'number', number: {} },
          },
        },
      ],
      has_more: false,
      next_cursor: null,
    }),
  },
  {
    app: 'Pipedrive',
    create: createPipedriveRecords,
    table: 'persons',
    column: 'name',
    batch: 1,
    getNames: (body) => [body.name],
    getAnswer: ([id], [name]) => ({ success: true, data: { id: Number(id), name } }),
  },
  {
    app: 'QuickBooks',
    create: createQuickbooksRecords,
    table: 'Customer',
    column: 'DisplayName',
    batch: 25,
    connection: { realm_id: 'realm-1', instance_type: 'sandbox-quickbooks' },
    getNames: (body) => body.BatchItemRequest.map(({ Customer }: any) => Customer.DisplayName),
    getAnswer: (ids) => ({
      BatchItemResponse: ids.map((Id, i) => ({ bId: `create_${i}`, Customer: { Id } })),
    }),
  },
  {
    app: 'Shopify',
    create: createShopifyRecords,
    table: 'Products',
    column: 'title',
    batch: 1,
    connection: { shop: 'stand-in.myshopify.com' },
    getNames: (body) => [body.variables.input.title],
    getAnswer: ([id], [title]) => ({
      data: {
        productCreate: { product: { id: `gid://shopify/Product/${id}`, title }, userErrors: [] },
      },
    }),
  },
  {
    app: 'Trello',
    create: createTrelloRecords,
    table: 'Board|List',
    column: 'name',
    batch: 1,
    connection: { key: 'invented' },
    // the card is sent in the address, where a number of any size has a form
    unsendable: { column: 'name', value: { toString: null, valueOf: null } },
    getNames: (_body, url) => [url.searchParams.get('name')!],
    getAnswer: ([id], [name]) => ({ id, name }),
    answer: (url) => {
      if (url.includes('/members/me/boards')) return [{ id: 'b', name: 'Board' }];
      if (url.includes('/boards/b/lists')) return [{ id: 'l', name: 'List' }];
      if (url.includes('/customFields')) return [];
      return { id: '1', name: 'n1' };
    },
  },
  {
    app: 'Zoho CRM',
    create: createZohoCrmRecords,
    table: 'Leads',
    column: 'Last_Name',
    batch: 100,
    connection: { url: 'https://www.zohoapis.eu' },
    getNames: (body) => body.data.map(({ Last_Name }: any) => Last_Name),
    getAnswer: (ids) => ({
      data: ids.map((id) => ({ code: 'SUCCESS', status: 'success', details: { id } })),
    }),
  },
];

const run = async (test: ICase, total: number, place: number) => {
  const stored = new StoredRecords();
  const names: unknown[] = Array.from({ length: total }, (_, i) => `n${i + 1}`);
  const { column, value } = test.unsendable ?? { column: test.column, value: BigInt(1) };
  const records: Record<string, unknown[]> = { [test.column]: names };
  if (column !== test.column) {
    records[column] = names.map(() => 1);
  }
  records[column][place - 1] = value;
  const outcome = await service.run(
    {
      answer: (_method, url) => test.answer?.(url) ?? {},
      reply: (_method, url, body) => {
        const sent = test.getNames(body && JSON.parse(body), new URL(url, 'http://localhost'));
        const ids = sent.map((name) => stored.add(name));
        return { status: test.status ?? 200, body: test.getAnswer(ids, sent) };
      },
      headers: test.headers,
    },
    () =>
      test.create({ conn_opts: { token: 'invented', ...test.connection } }, records, {
        table: test.table,
      })
  );
  return { ...outcome, error: outcome.error as any, stored: [...stored.names.values()] };
};

describe('a request that cannot be made is not sent', () => {
  it.each(CASES.map((test) => [test.app, test] as const))(
    '%s: its records are not created, and the earlier ones keep their IDs',
    async (app, test) => {
      // a later request has the value; only Notion has a request for each record of a group
      const place = test.batch + 1;
      const total = place + 1;
      const { error, stored, writes } = await run(test, total, place);
      const others = app === 'Notion' ? [total] : [];
      const created = [...Array.from({ length: test.batch }, (_, i) => i + 1), ...others];

      expect(stored).toEqual(created.map((record) => `n${record}`));
      expect(writes).toHaveLength(app === 'Notion' ? created.length : 1);
      expect(error).toBeInstanceOf(Error);
      expect(error.created.map(({ record }: any) => record)).toEqual(created);
      expect(error.not_created).toEqual(others.length ? [place] : [place, total]);
      expect(error.message).toContain(`the first failure: record ${place}: `);
      expect(error.message).not.toContain('may have been created');
    }
  );

  it.each(CASES.map((test) => [test.app, test] as const))(
    '%s: nothing is sent if the first request cannot be made',
    async (_app, test) => {
      const { error, writes } = await run(test, 1, 1);
      expect(writes).toEqual([]);
      expect(error.created).toEqual([]);
      expect(error.not_created).toEqual([1]);
      expect(error.message).not.toContain('may have been created');
    }
  );

  it('Zoho CRM: an upsert says which records were written and which were not sent', async () => {
    const zoho = CASES.find(({ app }) => app === 'Zoho CRM')!;
    const { error, stored } = await run({ ...zoho, create: upsertZohoCrmRecords }, 250, 101);
    expect(stored).toHaveLength(100);
    expect(error.message).toContain('written before: 1-100; not sent: 101-250');
    expect(error.message).not.toContain('confirmed');
  });
});
