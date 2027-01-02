// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// IDs and texts that stand in an address, a filter or a query, beside the fields of typed-ids.test.ts
import { getAirtableBaseIdByName } from '../apps/airtable/helpers/record-based/constants';
import { fetchBusinessCentralRecords } from '../apps/business-central/helpers/constants';
import { inventedConnection, inventedOptions } from './helpers/invented-values';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const ID = 'typed/1?x#y';
const SENT = 'typed%2F1%3Fx%23y';
const WRONG = ['..', 'a/../b', '%2e%2e'];

const itemOf = (app: string, name: string) =>
  require(`../apps/${app}`)
    .default('en')
    .actions.find(({ action }: any) => action === name);
const run = async (code: () => unknown, answer: unknown = {}) => {
  const { reads, writes, error, result } = await service.run({ answer: () => answer }, code);

  return { requests: [...reads, ...writes], error, result };
};

describe('The ID of an action', () => {
  it.each([
    ['google-forms', 'get_form_response', 'response_id'],
    ['google-tasks', 'get_task', 'task'],
    ['notion', 'get_data_source', 'data_source_id'],
    ['notion', 'get_database', 'database_id'],
    ['notion', 'get_user', 'user_id'],
    ['notion', 'list_datasource_items', 'data_source_id'],
  ])('in %s/%s/%s is one name in the address, and is checked before', async (app, name, option) => {
    const item = itemOf(app, name);
    const call = (id: string) =>
      run(() => {
        const opts = { ...inventedOptions(item.options, true), [option]: id };
        return item.api_function(opts, {}, { conn_opts: inventedConnection, opts });
      });
    const { requests } = await call(ID);
    expect(requests.filter((request) => request.split(' ')[1].includes(SENT))).not.toEqual([]);
    expect(requests.filter((request) => request.includes('typed/1'))).toEqual([]);
    for (const id of WRONG) {
      const { requests: sent, error } = await call(id);
      expect([id, sent]).toEqual([id, []]);
      expect(error?.message).toContain(option);
    }
  });

  it.each(['new_database_item', 'updated_database_item'])(
    'in the trigger notion/%s is one name in the address, and is checked before',
    async (name) => {
      const item = itemOf('notion', name);
      const call = (data_source_id: string) =>
        run(
          () =>
            item.get_example_event_data({
              conn_opts: inventedConnection,
              opts: { data_source_id },
            }),
          { properties: {}, results: [] }
        );
      const { requests, error } = await call(ID);
      expect(error).toBeUndefined();
      expect(requests).toHaveLength(2);
      expect(requests.every((request) => request.split(' ')[1].includes(SENT))).toBe(true);
      for (const id of WRONG) {
        expect([id, (await call(id)).requests]).toEqual([id, []]);
      }
    }
  );
});

it("sends the data source of Notion as one name in the address when a field's choices are read", async () => {
  const { options } = itemOf('notion', 'list_datasource_items');
  const lookups: ((context: any) => unknown)[] = [];
  const walk = (value: any) =>
    Object.entries<any>(value ?? {}).forEach(([name, part]) => {
      if (typeof part === 'function' && name === 'get_allowed_values') {
        lookups.push(part);
      } else if (part && typeof part === 'object') {
        walk(part);
      }
    });
  walk(options);
  const sent = [];
  for (const lookup of lookups) {
    const { requests } = await run(
      () => lookup({ conn_opts: inventedConnection, opts: { data_source_id: ID } }),
      { properties: {}, results: [] }
    );
    sent.push(...requests.filter((request) => /typed/.test(request)));
  }
  expect(sent).not.toEqual([]);
  expect(sent.filter((request) => !request.split(' ')[1].includes(SENT))).toEqual([]);
});

describe('The tags of Help Scout', () => {
  const call = (name: string, more: Record<string, unknown>) => {
    const item = itemOf('helpscout', name);
    const opts = { ...inventedOptions(item.options, true), ...more };

    return run(() => item.api_function(opts, {}, { conn_opts: inventedConnection, opts }));
  };

  it('can be typed as names, which are one value of the query', async () => {
    const { tag } = itemOf('helpscout', 'list_conversations').options;
    expect(tag.allowed_values_creatable).toBe(true);
    expect(tag.desc).toContain('at most the first 500 tags; for another one, type its name');
    const { requests } = await call('list_conversations', { tag: 'a&b,c d' });
    expect(requests).toHaveLength(1);
    expect(new URL(requests[0].split(' ')[1], 'http://x').searchParams.get('tag')).toBe('a&b,c d');
  });

  it.each(['get_company_report', 'get_email_report'])(
    'are not sent by %s without a value',
    async (name) => {
      for (const tags of [undefined, null, '']) {
        const { requests, error } = await call(name, { tags });
        expect([tags, error, requests.length]).toEqual([tags, undefined, 1]);
        expect(requests[0]).not.toContain('tags=');
      }
    }
  );
});

describe('A text in a query of Google Drive', () => {
  it.each([
    ['google-docs', 'search_documents'],
    ['google-sheets', 'search_spreadsheets'],
  ])('ends only at its own quote in %s/%s', async (app, name) => {
    const item = itemOf(app, name);
    const call = async (opts: Record<string, unknown>) => {
      const { requests } = await run(() =>
        item.api_function(opts, {}, { conn_opts: inventedConnection, opts })
      );
      expect(requests).toHaveLength(1);
      return new URL(requests[0].split(' ')[1], 'https://example.com').searchParams.get('q');
    };
    const query = await call({ filename: "Anna's \\ list", search_type: 'exact', folder: "f'1" });
    expect(query).toContain("name = 'Anna\\'s \\\\ list' and 'f\\'1' in parents");
    expect(await call({ filename: 'list' })).toContain("name contains 'list'");
  });
});

it('sends the fulfillment order of Shopify as a variable', async () => {
  const { fulfillmentOrderLineItems } = itemOf('shopify', 'create-fulfillment').options;
  const { get_allowed_values } = fulfillmentOrderLineItems.type.element_type.fields.id;
  const call = (fulfillmentOrderId: string) =>
    run(
      () =>
        get_allowed_values({
          conn_opts: { ...inventedConnection, shop: 'example' },
          opts: { fulfillmentOrderId },
        }),
      { data: { fulfillmentOrder: { lineItems: { edges: [] } } } }
    );
  for (const [given, id] of [
    ['12"', 'gid://shopify/FulfillmentOrder/12"'],
    ['gid://shopify/FulfillmentOrder/12', 'gid://shopify/FulfillmentOrder/12'],
  ]) {
    const { requests, error } = await call(given);
    expect(error).toBeUndefined();
    expect(requests).toHaveLength(1);
    const body = JSON.parse(requests[0].split(' ').slice(2).join(' '));
    expect(body.variables).toEqual({ id });
    expect(body.query).not.toContain('12');
  }
});

it('writes a quote twice in a filter of Business Central', async () => {
  const { requests } = await run(
    () =>
      fetchBusinessCentralRecords({
        token: 't',
        dynamics_env: 'production',
        object: 'customers',
        filter: { field: 'displayName', operator: 'eq', value: "Anna's" },
      }),
    { value: [] }
  );
  expect(requests).toHaveLength(1);
  const url = new URL(requests[0].split(' ')[1], 'https://example.com');
  expect(url.searchParams.get('$filter')).toBe("displayName eq 'Anna''s'");
});

describe('A request of Airtable', () => {
  const call = (name: string, opts: Record<string, unknown>, answer: unknown) =>
    run(
      () =>
        itemOf('airtable', name).api_function(opts, {}, { conn_opts: inventedConnection, opts }),
      answer
    );
  const queryOf = (request: string) =>
    new URL(request.split(' ')[1], 'https://example.com').searchParams;

  it.each([
    ['equals', "{Name} = 'Anna\\'s \\\\'"],
    ['contains', "FIND('Anna\\'s \\\\', {Name})"],
  ])('has a filter of type "%s" whose text ends only at its own quote', async (type, formula) => {
    const filter = { field: 'Name', value: "Anna's \\", type };
    const opts = { base_id: 'app1', table_id: 'tbl1', filter };
    const { requests, error } = await call('list_records', opts, { records: [] });
    expect(error).toBeUndefined();
    expect(requests).toHaveLength(1);
    expect(queryOf(requests[0]).get('filterByFormula')).toBe(formula);
  });

  it('for the bases starts at the given offset', async () => {
    const given = await call('list_bases', { offset: 'itr1/app1' }, { bases: [] });
    expect(given.requests.map((request) => queryOf(request).get('offset'))).toEqual(['itr1/app1']);
    const none = await call('list_bases', {}, { bases: [] });
    expect(none.requests.map((request) => queryOf(request).has('offset'))).toEqual([false]);
  });

  it('finds a base by its name also on a later page', async () => {
    const pages = [
      {
        bases: Array.from({ length: 1000 }, (_, i) => ({ id: `app${i}`, name: `b${i}` })),
        offset: 'o1',
      },
      { bases: [{ id: 'appLast', name: 'last' }] },
    ];
    const { result, error } = await service.run({ answer: () => pages.shift() }, () =>
      getAirtableBaseIdByName({ token: 't', baseName: 'last' })
    );
    expect(error).toBeUndefined();
    expect(result).toBe('appLast');
  });
});

it.each(['get_member/memberId', 'get_post/postId'])(
  'checks the campaign of Patreon before the choices of %s are read',
  async (name) => {
    const [action, option] = name.split('/');
    const { get_allowed_values } = itemOf('patreon', action).options[option];
    const call = (campaignId: string) =>
      run(() => get_allowed_values({ conn_opts: inventedConnection, opts: { campaignId } }), {
        data: [],
        meta: { pagination: { total: 0, cursors: { next: null } } },
      });
    const { requests, error } = await call(ID);
    expect(error).toBeUndefined();
    expect(requests).toHaveLength(1);
    expect(requests[0].split(' ')[1]).toContain(`/campaigns/${SENT}/`);
    for (const id of WRONG) {
      const { requests: sent, error: refused } = await call(id);
      expect([id, sent]).toEqual([id, []]);
      expect(refused?.message).toContain('campaignId');
    }
  }
);
