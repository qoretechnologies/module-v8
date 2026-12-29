// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// services leave out the fields without a value: a block has the columns of all its records
import { ActionsCatalogue, CATALOGUE_PROTOCOL_VERSION } from '../ActionsCatalogue';
import { addGivenValues, mapObjectToColumnFormat } from '../global/helpers';
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { activeCampaignClient } from '../apps/active-campaign/helpers/constants';
import { searchActiveCampaignRecords } from '../apps/active-campaign/helpers/record-based/search-records';
import { createAirtableRecords } from '../apps/airtable/helpers/record-based/create-records';
import { searchAirtableRecords } from '../apps/airtable/helpers/record-based/search-records';
import * as shopify from '../apps/shopify/helpers/constants';
import { searchShopifyRecords } from '../apps/shopify/helpers/record-based/search-records';
import { trelloClient } from '../apps/trello/client';
import { clearMappingsCache } from '../apps/trello/helpers/record-based/constants';
import { searchTrelloRecords } from '../apps/trello/helpers/record-based/search-records';

afterEach(() => jest.restoreAllMocks());

it('a column that the first record does not have is kept', () => {
  const block = mapObjectToColumnFormat<Record<string, any>>([{ id: 1 }, { id: 2, note: 'x' }, { id: 3, flag: true }]);
  expect(Object.keys(block)).toEqual(['id', 'note', 'flag']);
  expect(block).toEqual({ id: [1, 2, 3], note: [undefined, 'x', undefined], flag: [undefined, undefined, true] });
  // every column has one value for each record
  expect(Object.values(block).map((column) => column.length)).toEqual([3, 3, 3]);
});

it('a field that only the last record of a full block has is kept', () => {
  const records: Record<string, any>[] = Array.from({ length: 1000 }, (_, id) => ({ id }));
  records[999].note = 'last';
  const { id, note } = mapObjectToColumnFormat(records);
  expect(id).toEqual(records.map((record) => record.id));
  expect(note).toHaveLength(1000);
  expect(note[999]).toBe('last');
  expect(note.slice(0, 999).every((value) => value === undefined)).toBe(true);
});

it('records with their fields in another order keep their own values', () => {
  const block = mapObjectToColumnFormat<Record<string, any>>([
    { id: 1, name: 'a', note: 'x' },
    { note: 'y', id: 2, name: 'b' },
    { name: 'c', id: 3 },
  ]);
  expect(Object.keys(block)).toEqual(['id', 'name', 'note']);
  expect(block).toEqual({ id: [1, 2, 3], name: ['a', 'b', 'c'], note: ['x', 'y', undefined] });
});

it('a first record without any field loses nothing of the others', () => {
  const block = mapObjectToColumnFormat<Record<string, any>>([{}, { id: 2, name: 'b' }, {}]);
  expect(block).toEqual({ id: [undefined, 2, undefined], name: [undefined, 'b', undefined] });
  // the number of the records is the length of every column
  expect(Object.values(block).map((column) => column.length)).toEqual([3, 3]);
});

it('each record keeps the type of its own value', () => {
  const values = [1, 'x', true, null, [1, 2], { a: 1 }, 0, ''];
  const block = mapObjectToColumnFormat<Record<string, any>>([{ id: 0 }, ...values.map((note, i) => ({ id: i + 1, note }))]);
  expect(block.note).toStrictEqual([undefined, ...values]);
});

it('no records give no columns', () => {
  expect(mapObjectToColumnFormat([])).toEqual({});
});

it('Airtable: a field that is empty in the first record of a page is in the block', async () => {
  // Airtable's records have no fields with the values "", [] and false
  const records = [
    { id: 'rec1', createdTime: 't', fields: { Name: 'a' } },
    { id: 'rec2', createdTime: 't', fields: { Name: 'b', Amount: 5, Paid: true } },
  ];
  jest.spyOn(QorusRequest, 'get').mockImplementation(async (request: any) => {
    if (request.path === '/v0/meta/bases') {
      return { data: { bases: [{ id: 'app1', name: 'Base' }] } } as any;
    }
    return { data: request.path.startsWith('/v0/meta/') ? { tables: [{ id: 'tbl1', name: 'Table' }] } : { records } } as any;
  });
  const read = (await searchAirtableRecords({ conn_opts: { token: 't' } } as any, undefined as any, {
    table: 'Base/Table',
    limit: 10,
  } as any)) as any;
  const block = await read({}, 1000);
  expect(block).toEqual({
    id: ['rec1', 'rec2'],
    createdTime: ['t', 't'],
    Name: ['a', 'b'],
    Amount: [undefined, 5],
    Paid: [undefined, true],
  });
});

it('Airtable: records are created with all their fields, and the result has the fields of all of them', async () => {
  jest.spyOn(QorusRequest, 'get').mockImplementation(async (request: any) => {
    if (request.path === '/v0/meta/bases') {
      return { data: { bases: [{ id: 'app1', name: 'Base' }] } } as any;
    }
    return { data: { tables: [{ id: 'tbl1', name: 'Table' }] } } as any;
  });
  const sent: any[] = [];
  jest.spyOn(QorusRequest, 'post').mockImplementation(async (request: any) => {
    const { records } = JSON.parse(JSON.stringify(request.data));
    const first = sent.length;
    sent.push(...records);
    return { data: { records: records.map(({ fields }: any, i: number) => ({ id: `rec${first + i + 1}`, createdTime: 't', fields })) } } as any;
  });
  const created = (await createAirtableRecords(
    { conn_opts: { token: 't' } } as any,
    { Name: ['a', 'b'], Amount: [undefined, 5] } as any,
    { table: 'Base/Table' } as any
  )) as any;
  expect(sent).toEqual([{ fields: { Name: 'a' } }, { fields: { Name: 'b', Amount: 5 } }]);
  expect(created).toEqual({
    id: ['rec1', 'rec2'],
    createdTime: ['t', 't'],
    Name: ['a', 'b'],
    Amount: [undefined, 5],
  });
});

it('Airtable: a created record keeps a given value that the answer leaves out', async () => {
  jest.spyOn(QorusRequest, 'get').mockImplementation(async (request: any) => {
    if (request.path === '/v0/meta/bases') {
      return { data: { bases: [{ id: 'app1', name: 'Base' }] } } as any;
    }
    return { data: { tables: [{ id: 'tbl1', name: 'Table' }] } } as any;
  });
  // Airtable gives no field with the value false
  jest.spyOn(QorusRequest, 'post').mockImplementation(async ({ data }: any) => ({
    data: {
      records: data.records.map(({ fields }: any) => ({
        id: `rec-${fields.Name}`,
        createdTime: 't',
        fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== false)),
      })),
    },
  }) as any);
  // as the module gets the app
  let app: any;
  new ActionsCatalogue().loadAppFromPath(
    {
      getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
      registerDiscoveryInventory: () => {},
      registerApp: (registered: any) => {
        app = registered;
      },
      registerExistingApp: () => {},
      registerAction: () => {},
    },
    require.resolve('../apps/airtable')
  );
  for (const Paid of [[false, true], [true, false]]) {
    const created = await app.create_records({ conn_opts: { token: 't' } }, { Name: ['a', 'b'], Paid }, { table: 'Base/Table' });
    expect(created).toEqual({ id: ['rec-a', 'rec-b'], createdTime: ['t', 't'], Name: ['a', 'b'], Paid });
  }
});

it('a given value stands in only for a value that the answer lacks', () => {
  const given = { a: [1, 2, 3], b: ['x', 'y', 'z'], other: [7, 8, 9] };
  // the service cleared a value, changed one, and gave nothing for the last record
  const answer = { id: ['r1', 'r2', undefined], a: [undefined, null, undefined], b: ['X', undefined, undefined] };
  expect(addGivenValues(answer, given)).toStrictEqual({
    id: ['r1', 'r2', undefined],
    a: [1, null, undefined],
    b: ['X', 'y', undefined],
  });
  // no answer, a value for all records and a column of another length are left as they are
  expect(addGivenValues(undefined as any, given)).toBeUndefined();
  expect(addGivenValues({ a: 5 as any, b: [undefined, 'y'] }, given)).toStrictEqual({ a: 5, b: [undefined, 'y'] });
});

it('Trello: a custom field that only a later card has is in the block', async () => {
  clearMappingsCache();
  // a card has only the custom fields with a value
  const cards = [
    { id: 'c1', name: 'a', customFieldItems: [] },
    { id: 'c2', name: 'b', customFieldItems: [{ idCustomField: 'f1', value: { number: '5' } }] },
  ];
  jest.spyOn(trelloClient, 'get').mockImplementation(async (path: string) => {
    if (/customFields$/.test(path)) {
      return [{ id: 'f1', name: 'Amount', type: 'number' }] as any;
    }
    return (/cards$/.test(path) ? cards : /lists$/.test(path) ? [{ id: 'l1', name: 'List', idBoard: 'b1' }]
      : [{ id: 'b1', name: 'Board' }]) as any;
  });
  const context = { conn_opts: { token: 't', key: 'k' } } as any;
  const read = (await searchTrelloRecords(context, undefined as any, { table: 'Board|List' } as any)) as any;
  const block = await read({}, 1000);
  expect(block.id).toEqual(['c1', 'c2']);
  expect(block.cf_Amount).toEqual([undefined, 5]);
});

it('Shopify: a metafield that only a later product has is in the block', async () => {
  const metafield = { namespace: 'custom', key: 'size', value: '5', type: 'number_integer' };
  const products = [
    { id: 'gid://shopify/Product/1', title: 'a', metafields: { edges: [] } },
    { id: 'gid://shopify/Product/2', title: 'b', metafields: { edges: [{ node: metafield }] } },
  ];
  jest.spyOn(shopify, 'executeShopifyGraphQL').mockResolvedValue({
    data: {
      products: { edges: products.map((node) => ({ node })), pageInfo: { hasNextPage: false, endCursor: null } },
    },
  } as any);
  const context = { conn_opts: { token: 't', shop: 's' } } as any;
  const read = (await searchShopifyRecords(context, undefined as any, { table: 'Products' } as any)) as any;
  const block = await read({}, 1000);
  expect(block.id).toEqual(['1', '2']);
  expect(block.mf_custom_size).toEqual([undefined, 5]);
});

it('ActiveCampaign: a custom field that only a later account has is in the block', async () => {
  const accounts = [
    { id: '1', name: 'a', fields: [] },
    { id: '2', name: 'b', fields: [{ customFieldId: 7, fieldValue: 'x' }] },
  ];
  jest.spyOn(activeCampaignClient, 'get').mockResolvedValue({ accounts, meta: { total: '2' } } as any);
  const context = { conn_opts: { token: 't', instance_url: 'https://ac.example.com' } } as any;
  const read = (await searchActiveCampaignRecords(context, undefined as any, { table: 'Accounts' } as any)) as any;
  const block = await read({}, 1000);
  expect(block.id).toEqual(['1', '2']);
  expect(block.cf_7).toEqual([undefined, 'x']);
});

it('the columns have the order of a complete first record', () => {
  const block = mapObjectToColumnFormat<Record<string, any>>([{ z: 1, a: 2, m: 3 }, { m: 1, a: 1, z: 1 }]);
  expect(Object.keys(block)).toEqual(['z', 'a', 'm']);
});

it('columns of later records follow those of the first one', () => {
  const block = mapObjectToColumnFormat<Record<string, any>>([{ z: 1, m: 3 }, { b: 1, z: 1 }]);
  expect(Object.keys(block)).toEqual(['z', 'm', 'b']);
});
