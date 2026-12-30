// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Unit tests for Odoo incremental sync capabilities (qore#8609):
 * - comparison & set filter operators with field-type validation/coercion across list actions
 * - include_archived (active_test: false + active field) on archivable list actions
 * - updated_partner trigger and update_partner action
 * - default page size 50 + fetch_all automatic pagination
 * - res.partner.bank read access (list_partner_bank_accounts and get_partner include_bank_accounts)
 * - role description documenting Odoo's supplier_rank / customer_rank rule
 */

import { execFileSync } from 'node:child_process';
import {
  CreateOdooPartner,
  GetOdooPartner,
  ListOdooCompanies,
  ListOdooLeads,
  ListOdooPartnerBankAccounts,
  ListOdooPartners,
  ListOdooProducts,
  UpdateOdooPartner,
} from '../apps/odoo/actions';
import { createOdooClient } from '../apps/odoo/client';
import { fetchLatestOdooLeadsForTriggers } from '../apps/odoo/helpers/fetch-latest-leads';
import { ODOO_PARTNER_BANK_ACCOUNT_TYPE } from '../apps/odoo/helpers/partner-banks';
import {
  getOdooDateTime,
  getOdooIsoDateTime,
  ODOO_FETCH_ALL_MAX_RECORDS,
  ODOO_TRIGGER_OVERLAP_MS,
  searchOdooRawPaged,
} from '../apps/odoo/helpers/records';
import { fetchLatestOdooRecords } from '../apps/odoo/helpers/supply-chain-triggers';
import {
  UpdatedOdooLead,
  UpdatedOdooPartner,
  UpdatedOdooPurchaseOrder,
  UpdatedOdooSaleOrder,
  UpdatedOdooTransfer,
} from '../apps/odoo/triggers';
import { fetchLatestUpdatedPartners } from '../apps/odoo/triggers/updated-partner.trigger';
import * as eventTriggers from '../global/helpers/event-triggers';
import { runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';
import OdooAppEn from '../i18n/en/apps/Odoo';

type TRequest = { model: string; method: string; body: any };
type THandler = (body: any) => unknown;

let handlers: Map<string, THandler>;
let requests: TRequest[];
let fetchMock: jest.SpyInstance;

const on = (model: string, method: string, handler: THandler) =>
  handlers.set(`${model}/${method}`, handler);

const fields = (model: string, types: Record<string, string>) =>
  on(model, 'fields_get', () =>
    Object.fromEntries(Object.entries(types).map(([name, type]) => [name, { type, string: name }]))
  );

const calls = (model: string, method: string) =>
  requests.filter((request) => request.model === model && request.method === method);

beforeEach(() => {
  handlers = new Map();
  requests = [];
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const match = /\/json\/2\/([^/]+)\/([^/]+)$/.exec(String(input));
    if (!match) {
      throw new Error(`unexpected request: ${input}`);
    }
    const [, model, method] = match;
    const body = JSON.parse((init as RequestInit).body as string);
    requests.push({ model, method, body });
    const handler = handlers.get(`${model}/${method}`);
    if (!handler) {
      throw new Error(`unexpected request: ${model}.${method}`);
    }
    return new Response(JSON.stringify(handler(body)), { status: 200 });
  });
});

afterEach(() => {
  fetchMock.mockRestore();
});

const context = {
  conn_opts: { base_url: 'http://127.0.0.1:8169', database: 'kestrel', api_key: 'secret' },
} as any;

const run = (action: any, opts: Record<string, any>): Promise<any> => {
  if (!('api_function' in action)) {
    throw new Error('api_function not found in action');
  }
  return action.api_function(opts, undefined, context);
};

const PARTNER_FIELDS = {
  id: 'integer',
  name: 'char',
  display_name: 'char',
  email: 'char',
  phone: 'char',
  website: 'char',
  vat: 'char',
  ref: 'char',
  active: 'boolean',
  is_company: 'boolean',
  employee: 'boolean',
  supplier_rank: 'integer',
  customer_rank: 'integer',
  credit_limit: 'float',
  title: 'many2one',
  parent_id: 'many2one',
  user_id: 'many2one',
  industry_id: 'many2one',
  state_id: 'many2one',
  country_id: 'many2one',
  category_id: 'many2many',
  purchase_line_ids: 'one2many',
  sale_order_ids: 'one2many',
  image_1920: 'binary',
  date: 'date',
  create_date: 'datetime',
  write_date: 'datetime',
};

const LEAD_FIELDS = {
  id: 'integer',
  name: 'char',
  email_from: 'char',
  contact_name: 'char',
  partner_name: 'char',
  active: 'boolean',
  probability: 'float',
  date_deadline: 'date',
  write_date: 'datetime',
};

const COMPANY_FIELDS = {
  id: 'integer',
  display_name: 'char',
  email: 'char',
  phone: 'char',
  website: 'char',
  active: 'boolean',
  write_date: 'datetime',
};

const BANK_ACCOUNT_FIELDS = {
  id: 'integer',
  acc_number: 'char',
  sanitized_acc_number: 'char',
  acc_holder_name: 'char',
  partner_id: 'many2one',
  bank_id: 'many2one',
  bank_bic: 'char',
  currency_id: 'many2one',
  company_id: 'many2one',
  allow_out_payment: 'boolean',
  active: 'boolean',
  sequence: 'integer',
  create_date: 'datetime',
  write_date: 'datetime',
};

const BANK_FIELDS = {
  id: 'integer',
  name: 'char',
  bic: 'char',
  country: 'many2one',
};

describe('Odoo comparison and set filter operators', () => {
  it('supports all comparison, pattern, and set operators on list_partners', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner', 'search_read', () => []);

    await run(ListOdooPartners, {
      filter: [
        { field: 'write_date', searchType: '>', value: '2026-12-01T10:30:00Z' },
        { field: 'write_date', searchType: '<=', value: '2026-12-05 09:00:00' },
        { field: 'id', searchType: '>=', value: '10' },
        { field: 'id', searchType: '<', value: 1000 },
        { field: 'credit_limit', searchType: '!=', value: '0' },
        { field: 'name', searchType: 'ilike', value: 'acme' },
        { field: 'ref', searchType: 'like', value: 'SUP-' },
        { field: 'is_company', searchType: '=', value: 'true' },
        { field: 'id', searchType: 'in', value: [10, '20', 30] },
        { field: 'vat', searchType: 'not in', value: ['DE000', 'FR000'] },
        { field: 'date', searchType: '>=', value: '2026-01-15' },
        { field: 'country_id', searchType: '=', value: '233' },
        { field: 'email', searchType: '!=', value: null },
        { field: 'email', searchType: 'in', value: ['a@b.com', null] },
        { field: 'id', searchType: 'in', value: [] },
        { field: 'id', searchType: 'not in', value: [] },
        { field: 'country_id.code', searchType: '=', value: 'DE' },
        { field: 'category_id', searchType: '=', value: 'Vendor' },
        { field: 'category_id', searchType: 'in', value: ['Vendor', 'VIP'] },
        { field: 'category_id', searchType: 'like', value: 'Vend' },
      ],
    });

    expect(calls('res.partner', 'search_read')[0].body.domain).toEqual([
      ['write_date', '>', '2026-12-01 10:30:00'],
      ['write_date', '<=', '2026-12-05 09:00:00'],
      ['id', '>=', 10],
      ['id', '<', 1000],
      ['credit_limit', '!=', 0],
      ['name', 'ilike', 'acme'],
      ['ref', 'like', 'SUP-'],
      ['is_company', '=', true],
      ['id', 'in', [10, 20, 30]],
      ['vat', 'not in', ['DE000', 'FR000']],
      ['date', '>=', '2026-01-15'],
      ['country_id', '=', 233],
      ['email', '!=', false],
      ['email', 'in', ['a@b.com', false]],
      ['id', 'in', []],
      ['id', 'not in', []],
      ['country_id.code', '=', 'DE'],
      ['category_id', '=', 'Vendor'],
      ['category_id', 'in', ['Vendor', 'VIP']],
      ['category_id', 'like', 'Vend'],
    ]);
  });

  it('parses zoneless space and T datetimes as UTC even in a non-UTC child process (TZ=Asia/Tokyo)', () => {
    // Pure string normalization check (fails on TZ=UTC if zoneless T support is reverted)
    expect(getOdooIsoDateTime('2026-12-05 09:00:00')).toBe('2026-12-05T09:00:00Z');
    expect(getOdooIsoDateTime('2026-12-05T09:00:00')).toBe('2026-12-05T09:00:00Z');
    expect(getOdooDateTime('2026-12-05 09:00:00', 'test')).toBe('2026-12-05 09:00:00');
    expect(getOdooDateTime('2026-12-05T09:00:00', 'test')).toBe('2026-12-05 09:00:00');
    expect(getOdooDateTime('2026-12-05T18:00:00+09:00', 'test')).toBe('2026-12-05 09:00:00');

    // Child process with TZ=Asia/Tokyo confirms raw Date('2026-12-05T09:00:00') shifts by -9h while normalized stays UTC
    const normalizedSpace = getOdooIsoDateTime('2026-12-05 09:00:00');
    const normalizedT = getOdooIsoDateTime('2026-12-05T09:00:00');
    const out = execFileSync(
      process.execPath,
      [
        '-e',
        `console.log(JSON.stringify({
          rawT: new Date('2026-12-05T09:00:00').toISOString(),
          normSpace: new Date(${JSON.stringify(normalizedSpace)}).toISOString(),
          normT: new Date(${JSON.stringify(normalizedT)}).toISOString(),
        }))`,
      ],
      { env: { ...process.env, TZ: 'Asia/Tokyo' }, encoding: 'utf8' }
    );
    const parsed = JSON.parse(out.trim());
    expect(parsed.rawT).toBe('2026-12-05T00:00:00.000Z');
    expect(parsed.normSpace).toBe('2026-12-05T09:00:00.000Z');
    expect(parsed.normT).toBe('2026-12-05T09:00:00.000Z');
  });

  it('supports comparison and set operators on list_leads and list_companies', async () => {
    fields('crm.lead', LEAD_FIELDS);
    on('crm.lead', 'search_read', () => []);
    fields('res.company', COMPANY_FIELDS);
    on('res.company', 'search_read', () => []);

    await run(ListOdooLeads, {
      filter: [
        { field: 'write_date', searchType: '>', value: new Date('2026-12-01T00:00:00Z') },
        { field: 'probability', searchType: '>=', value: 50.5 },
        { field: 'id', searchType: 'not in', value: [1, 2] },
      ],
    });
    await run(ListOdooCompanies, {
      filter: [
        { field: 'write_date', searchType: '>=', value: '2026-12-01T00:00:00Z' },
        { field: 'display_name', searchType: 'ilike', value: 'corp' },
      ],
    });

    expect(calls('crm.lead', 'search_read')[0].body.domain).toEqual([
      ['write_date', '>', '2026-12-01 00:00:00'],
      ['probability', '>=', 50.5],
      ['id', 'not in', [1, 2]],
    ]);
    expect(calls('res.company', 'search_read')[0].body.domain).toEqual([
      ['write_date', '>=', '2026-12-01 00:00:00'],
      ['display_name', 'ilike', 'corp'],
    ]);
  });

  it.each([
    [
      'unknown field',
      [{ field: 'does_not_exist', searchType: '=', value: 'x' }],
      /field "does_not_exist" does not exist on Odoo model "res\.partner"/,
    ],
    [
      'Object prototype field name constructor',
      [{ field: 'constructor', searchType: '=', value: 'x' }],
      /field "constructor" does not exist on Odoo model "res\.partner"/,
    ],
    [
      'dotted path with unknown root field',
      [{ field: 'nope.code', searchType: '=', value: 'DE' }],
      /field "nope\.code" does not exist on Odoo model "res\.partner"/,
    ],
    [
      'invalid operator',
      [{ field: 'name', searchType: '~=', value: 'x' }],
      /invalid filter operator "~="/,
    ],
    [
      'ordering operator on boolean',
      [{ field: 'active', searchType: '>', value: true }],
      /filter operator ">" is not supported for field "active" of type "boolean"/,
    ],
    [
      'ordering operator on many2one',
      [{ field: 'country_id', searchType: '<=', value: 10 }],
      /filter operator "<=" is not supported for field "country_id" of type "many2one"/,
    ],
    [
      'pattern operator on integer',
      [{ field: 'id', searchType: 'ilike', value: '10' }],
      /filter operator "ilike" is not supported for field "id" of type "integer"/,
    ],
    [
      'pattern operator on datetime',
      [{ field: 'write_date', searchType: 'like', value: '2026' }],
      /filter operator "like" is not supported for field "write_date" of type "datetime"/,
    ],
    [
      'set operator on binary',
      [{ field: 'image_1920', searchType: 'in', value: ['abc'] }],
      /filter operator "in" is not supported for field "image_1920" of type "binary"/,
    ],
    [
      'non-array value for in',
      [{ field: 'id', searchType: 'in', value: '1,2' }],
      /requires a list of values/,
    ],
    [
      'bad element type in list for not in',
      [{ field: 'id', searchType: 'not in', value: [1, 'not-an-int'] }],
      /integer field "id" must be an integer/,
    ],
    [
      'float for integer field',
      [{ field: 'id', searchType: '=', value: 3.14 }],
      /integer field "id" must be an integer/,
    ],
    [
      'invalid datetime string',
      [{ field: 'write_date', searchType: '>', value: 'not-a-date' }],
      /not a date and time/,
    ],
    [
      'invalid calendar date',
      [{ field: 'date', searchType: '=', value: '2026-02-30' }],
      /not a valid calendar date/,
    ],
    [
      'invalid boolean string',
      [{ field: 'active', searchType: '=', value: 'yes' }],
      /boolean field "active" must be a boolean/,
    ],
    [
      'non-string for char field',
      [{ field: 'name', searchType: '=', value: 42 }],
      /char field "name" must be a string/,
    ],
  ])('rejects %s', async (_label, filter, pattern) => {
    fields('res.partner', PARTNER_FIELDS);
    await expect(run(ListOdooPartners, { filter })).rejects.toThrow(pattern);
    expect(calls('res.partner', 'search_read')).toHaveLength(0);
  });
});

describe('Odoo include_archived option on archivable list actions', () => {
  it('hides archived records by default and includes them with active field when requested on list_partners', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner', 'search_read', (body) =>
      body.context?.active_test === false
        ? [
            { id: 1, display_name: 'Active Co', email: 'a@example.com', active: true },
            { id: 2, display_name: 'Archived Co', email: 'b@example.com', active: false },
          ]
        : [{ id: 1, display_name: 'Active Co', email: 'a@example.com' }]
    );

    const activeOnly = await run(ListOdooPartners, {});
    expect(activeOnly).toHaveLength(1);
    expect(calls('res.partner', 'search_read')[0].body.context).toBeUndefined();
    expect(calls('res.partner', 'search_read')[0].body.fields).toEqual([
      'id',
      'display_name',
      'email',
    ]);

    const withArchived = await run(ListOdooPartners, { include_archived: true });
    expect(withArchived).toEqual([
      { id: 1, display_name: 'Active Co', email: 'a@example.com', active: true },
      { id: 2, display_name: 'Archived Co', email: 'b@example.com', active: false },
    ]);
    expect(calls('res.partner', 'search_read')[1].body.context).toEqual({ active_test: false });
    expect(calls('res.partner', 'search_read')[1].body.fields).toEqual([
      'id',
      'display_name',
      'email',
      'active',
    ]);
  });

  it('passes active_test: false and includes active on list_leads, list_companies, and list_products', async () => {
    fields('crm.lead', LEAD_FIELDS);
    on('crm.lead', 'search_read', () => [{ id: 5, name: 'Old Lead', active: false }]);
    fields('res.company', COMPANY_FIELDS);
    on('res.company', 'search_read', () => [{ id: 2, display_name: 'Old Co', active: false }]);
    fields('product.product', { id: 'integer', name: 'char', active: 'boolean' });
    on('product.product', 'search_read', () => [{ id: 9, name: 'Old SKU', active: false }]);

    await run(ListOdooLeads, { include_archived: true });
    await run(ListOdooCompanies, { include_archived: true });
    await run(ListOdooProducts, { include_archived: true });

    expect(calls('crm.lead', 'search_read')[0].body.context).toEqual({ active_test: false });
    expect(calls('crm.lead', 'search_read')[0].body.fields).toContain('active');
    expect(calls('res.company', 'search_read')[0].body.context).toEqual({ active_test: false });
    expect(calls('res.company', 'search_read')[0].body.fields).toContain('active');
    expect(calls('product.product', 'search_read')[0].body.context).toEqual({
      active_test: false,
    });
  });
});

describe('Odoo pagination defaults and fetch_all', () => {
  it('defaults limit to 50, treats limit 0 as default 50, accepts up to 10000, and validates sort/paging', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner', 'search_read', () => []);

    await run(ListOdooPartners, {});
    expect(calls('res.partner', 'search_read')[0].body.limit).toBe(50);

    await run(ListOdooPartners, { limit: 0 });
    expect(calls('res.partner', 'search_read')[1].body.limit).toBe(50);

    await run(ListOdooPartners, { limit: 2000 });
    expect(calls('res.partner', 'search_read')[2].body.limit).toBe(2000);

    await expect(run(ListOdooPartners, { limit: -1 })).rejects.toThrow(/limit.*1 to 10000/);
    await expect(run(ListOdooPartners, { limit: 10001 })).rejects.toThrow(/limit.*1 to 10000/);
    await expect(run(ListOdooPartners, { offset: -1 })).rejects.toThrow(/offset.*negative/);

    await expect(
      run(ListOdooPartners, { sort: { field: 'constructor', direction: 'asc' } })
    ).rejects.toThrow(/sort field "constructor" does not exist/);
    await expect(
      run(ListOdooPartners, { sort: { field: 'name', direction: 'sideways' } })
    ).rejects.toThrow(/sort\.direction.*asc.*desc/);

    let guardCalls = 0;
    on('res.partner', 'search_read', () => {
      if (++guardCalls > 5) {
        throw new Error('mock call bound exceeded (infinite loop without limit<=0 guard)');
      }
      return [{ id: 1 }];
    });
    const client = await createOdooClient(context.conn_opts);
    await expect(
      searchOdooRawPaged(client, 'res.partner', [], ['id'], { limit: 0, fetchAll: true })
    ).rejects.toThrow(/limit.*positive integer/);
    expect(guardCalls).toBe(0);
  });

  it('handles exact-multiple-of-limit boundary and enforces maxRecords cap on fetch_all', async () => {
    fields('res.partner', PARTNER_FIELDS);
    const fourPartners = [
      { id: 1, display_name: 'P1', email: '1@example.com' },
      { id: 2, display_name: 'P2', email: '2@example.com' },
      { id: 3, display_name: 'P3', email: '3@example.com' },
      { id: 4, display_name: 'P4', email: '4@example.com' },
    ];
    let pageCalls = 0;
    on('res.partner', 'search_read', (body) => {
      if (++pageCalls > 10) {
        throw new Error('mock call bound exceeded');
      }
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return fourPartners.slice(start, start + count);
    });

    const exact = await run(ListOdooPartners, { limit: 2, fetch_all: true });
    expect(exact).toEqual(fourPartners);
    expect(calls('res.partner', 'search_read').map((c) => c.body.offset ?? 0)).toEqual([0, 2, 4]);

    const client = await createOdooClient(context.conn_opts);
    await expect(
      searchOdooRawPaged(client, 'res.partner', [], ['id'], {
        limit: 2,
        fetchAll: true,
        maxRecords: 3,
      })
    ).rejects.toThrow(/fetch_all exceeded the maximum of 3 records/);
  });

  it('pages through all matching records when fetch_all is true', async () => {
    fields('res.partner', PARTNER_FIELDS);
    const allPartners = [
      { id: 1, display_name: 'P1', email: '1@example.com' },
      { id: 2, display_name: 'P2', email: '2@example.com' },
      { id: 3, display_name: 'P3', email: '3@example.com' },
      { id: 4, display_name: 'P4', email: '4@example.com' },
      { id: 5, display_name: 'P5', email: '5@example.com' },
    ];
    on('res.partner', 'search_read', (body) => {
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return allPartners.slice(start, start + count);
    });

    const result = await run(ListOdooPartners, {
      limit: 2,
      fetch_all: true,
      sort: { field: 'write_date', direction: 'desc' },
    });

    expect(result).toEqual(allPartners);
    const searchCalls = calls('res.partner', 'search_read');
    expect(searchCalls).toHaveLength(3);
    expect(searchCalls.map((c) => c.body.offset ?? 0)).toEqual([0, 2, 4]);
    expect(searchCalls[0].body.order).toBe('write_date desc, id asc');
  });
});

describe('Odoo update_partner action and updated_partner trigger', () => {
  it('updates only explicitly provided fields on update_partner without clobbering active or is_company', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner', 'write', () => true);

    const res1 = await run(UpdateOdooPartner, {
      partner_id: 42,
      contact_info: { email: 'new@example.com', phone: '+1-555-0100' },
      business_info: { vat: 'DE123456789' },
      category_ids: [3, 5],
    });
    expect(res1).toEqual({ success: true, partner_id: 42 });
    expect(calls('res.partner', 'write')[0].body).toEqual({
      ids: [42],
      vals: {
        email: 'new@example.com',
        phone: '+1-555-0100',
        vat: 'DE123456789',
        category_id: [[6, 0, [3, 5]]],
      },
    });

    // Archiving a partner sends only active: false
    const res2 = await run(UpdateOdooPartner, { partner_id: 42, active: false });
    expect(res2).toEqual({ success: true, partner_id: 42 });
    expect(calls('res.partner', 'write')[1].body).toEqual({
      ids: [42],
      vals: { active: false },
    });
  });

  it('rejects empty update, invalid partner_id, and unavailable Odoo 20 fields on update_partner', async () => {
    fields('res.partner', PARTNER_FIELDS);

    await expect(run(UpdateOdooPartner, { partner_id: 42 })).rejects.toThrow(
      /at least one field to update must be provided/
    );
    await expect(run(UpdateOdooPartner, { partner_id: 0, name: 'X' })).rejects.toThrow(
      /positive integer/
    );
    // title is not in PARTNER_FIELDS when Odoo 19/20 omits it
    const fieldsWithoutTitle: Record<string, string> = { ...PARTNER_FIELDS };
    delete fieldsWithoutTitle.title;
    fields('res.partner', fieldsWithoutTitle);
    await expect(
      run(UpdateOdooPartner, { partner_id: 42, contact_info: { title: 'dr' } })
    ).rejects.toThrow(/contact_info\.title/);
    expect(calls('res.partner', 'write')).toHaveLength(0);
  });

  it('resolves contact_info.title to res.partner.title ID in update_partner and create_partner, and clears relational fields', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner.title', 'search_read', () => [{ id: 3 }]);
    on('res.partner', 'write', () => true);
    on('res.partner', 'create', () => [99]);
    on('res.partner', 'read', () => [{ id: 99, name: 'Dr. Alice' }]);

    await run(UpdateOdooPartner, {
      partner_id: 42,
      contact_info: { title: 'mr' },
      address_info: { country_id: null, state_id: false },
      relationship_info: { parent_id: null },
      category_ids: [],
    });
    expect(calls('res.partner', 'write')[0].body.vals).toEqual({
      title: 3,
      country_id: false,
      state_id: false,
      parent_id: false,
      category_id: [[6, 0, []]],
    });

    await run(CreateOdooPartner, {
      name: 'Dr. Alice',
      contact_info: { title: 'mr' },
    });
    expect(calls('res.partner', 'create')[0].body.vals_list[0]).toMatchObject({
      name: 'Dr. Alice',
      title: 3,
    });
  });

  it('polls updated partners by write_date with archived records included by default', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner', 'search_read', () => [
      {
        id: 10,
        name: 'Deactivated Supplier',
        display_name: 'Deactivated Supplier',
        email: false,
        country_id: [57, 'Germany'],
        active: false,
        write_date: '2026-12-05 08:15:00',
        create_date: '2026-11-01 10:00:00',
      },
    ]);

    const items = await fetchLatestUpdatedPartners(context.conn_opts);
    expect(items).toEqual([
      {
        id: 10,
        name: 'Deactivated Supplier',
        display_name: 'Deactivated Supplier',
        email: null,
        country_id: { id: 57, name: 'Germany' },
        active: false,
        write_date: '2026-12-05T08:15:00Z',
        create_date: '2026-11-01T10:00:00Z',
      },
    ]);
    expect(calls('res.partner', 'search_read')[0].body).toMatchObject({
      order: 'write_date desc, id desc',
      context: { active_test: false },
    });

    // Example event data
    const example = await UpdatedOdooPartner.get_example_event_data!(context);
    expect(example).toMatchObject({ id: 10, active: false, write_date: '2026-12-05T08:15:00Z' });
  });

  it('supports include_archived: false and role filtering on updated_partner trigger', async () => {
    fields('res.partner', PARTNER_FIELDS);
    on('res.partner', 'search_read', () => []);

    await fetchLatestUpdatedPartners(context.conn_opts, {
      include_archived: false,
      role: 'supplier',
    });

    const call = calls('res.partner', 'search_read')[0].body;
    expect(call.context).toBeUndefined();
    expect(call.domain).toEqual([
      '|',
      ['supplier_rank', '>', 0],
      ['purchase_line_ids', '!=', false],
    ]);

    await expect(
      fetchLatestUpdatedPartners(context.conn_opts, { role: 'invalid' })
    ).rejects.toThrow(/must be "customer" or "supplier"/);
  });

  it('emits an event from UpdatedOdooPartner.event_function when a partner is updated or archived', async () => {
    fields('res.partner', PARTNER_FIELDS);
    let poll = 0;
    on('res.partner', 'search_read', () => {
      poll += 1;
      if (poll <= 2) {
        return [
          {
            id: 10,
            name: 'Supplier A',
            display_name: 'Supplier A',
            active: true,
            write_date: '2026-12-05 08:00:00',
          },
        ];
      }
      return [
        {
          id: 10,
          name: 'Supplier A',
          display_name: 'Supplier A',
          active: false,
          write_date: '2026-12-05 09:30:00',
        },
      ];
    });

    const events: any[] = [];
    let stop = false;
    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          events.push(event);
          stop = true;
        },
        () => stop
      );
      await jest.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 4 && !stop; ++i) {
        await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
      }
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }

    expect(events).toEqual([
      expect.objectContaining({
        id: 10,
        active: false,
        write_date: '2026-12-05T09:30:00Z',
      }),
    ]);
  });

  it('does not stall on a 600-partner same-second burst and delivers a subsequent edit plus late-committing transactions', async () => {
    fields('res.partner', PARTNER_FIELDS);

    // Mini Odoo domain evaluator for write_date / id cursor and overlap queries
    type Row = {
      id: number;
      name: string;
      display_name: string;
      active: boolean;
      write_date: string;
    };
    let table: Row[] = [
      {
        id: 1,
        name: 'Seed',
        display_name: 'Seed',
        active: true,
        write_date: '2026-12-05 09:00:00',
      },
    ];

    const evalLeaf = (row: Row, [field, op, val]: [string, string, any]): boolean => {
      const rv = (row as any)[field];
      switch (op) {
        case '=':
          return rv === val;
        case '>':
          return rv > val;
        case '>=':
          return rv >= val;
        case '<':
          return rv < val;
        case '<=':
          return rv <= val;
        default:
          return true;
      }
    };

    const evalDomain = (row: Row, domain: any[]): boolean => {
      if (!domain.length) return true;
      // Handle ['|', A, '&', B, C] (keyset cursor) and plain AND lists
      if (domain[0] === '|' && domain[2] === '&') {
        return evalLeaf(row, domain[1]) || (evalLeaf(row, domain[3]) && evalLeaf(row, domain[4]));
      }
      return domain.every((cond) => (Array.isArray(cond) ? evalLeaf(row, cond as any) : true));
    };

    let pollCount = 0;
    on('res.partner', 'search_read', (body) => {
      const matched = table.filter((r) => evalDomain(r, body.domain ?? []));
      const desc = String(body.order ?? '').includes('desc');
      matched.sort((a, b) => {
        const cmp =
          a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
        return desc ? -cmp : cmp;
      });
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return matched.slice(start, start + count);
    });

    const delivered: Array<{ id: number; write_date: string; name: string }> = [];
    let stop = false;

    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          delivered.push({ id: event.id, write_date: event.write_date, name: event.name });
        },
        () => stop
      );

      // Baseline completes on tick 0
      await jest.advanceTimersByTimeAsync(0);

      // Bulk write: 600 partners in one transaction (all sharing 2026-12-05 10:00:00)
      table = Array.from({ length: 600 }, (_, i) => ({
        id: i + 1,
        name: `Burst ${i + 1}`,
        display_name: `Burst ${i + 1}`,
        active: true,
        write_date: '2026-12-05 10:00:00',
      }));

      // Poll 1 (10-min interval): delivers first 500 (ids 1..500)
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toHaveLength(500);
      expect(delivered[0].id).toBe(1);
      expect(delivered[499].id).toBe(500);

      // Poll 2: cursor advances past (10:00:00, 500) -> delivers remaining 100 (ids 501..600)
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toHaveLength(600);
      expect(delivered[599].id).toBe(600);

      // Later edit of id 7 at 10:00:10 PLUS a late-committing transaction for id 999 started at 09:59:30
      table[6] = {
        id: 7,
        name: 'Edited 7',
        display_name: 'Edited 7',
        active: true,
        write_date: '2026-12-05 10:00:10',
      };
      table.push({
        id: 999,
        name: 'Late Commit',
        display_name: 'Late Commit',
        active: true,
        write_date: '2026-12-05 09:59:30',
      });

      // Poll 3: delivers both late commit (999) and later edit (7)
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      const afterBurst = delivered.slice(600);
      expect(afterBurst).toEqual(
        expect.arrayContaining([
          { id: 999, write_date: '2026-12-05T09:59:30Z', name: 'Late Commit' },
          { id: 7, write_date: '2026-12-05T10:00:10Z', name: 'Edited 7' },
        ])
      );

      // Poll 4: no duplicate deliveries
      pollCount = delivered.length;
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toHaveLength(pollCount);
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }
  });

  it('uses (write_date, id) cursor paging for updated_lead and supply-chain updated_* triggers', async () => {
    fields('crm.lead', LEAD_FIELDS);
    const leadBurst = Array.from({ length: 120 }, (_, i) => ({
      id: i + 10,
      name: `Lead ${i + 10}`,
      write_date: '2026-12-05 10:00:00',
    }));
    on('crm.lead', 'search_read', (body) => {
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return leadBurst.slice(start, start + count);
    });

    const leads = await fetchLatestOdooLeadsForTriggers({
      ...context.conn_opts,
      type: 'updated_lead',
      sinceMs: Date.parse('2026-12-05T10:00:00Z'),
      lastId: 9,
      pageSize: 50,
      maxPerPoll: 500,
      overlapMs: 0,
    });
    expect(leads).toHaveLength(120);
    expect(calls('crm.lead', 'search_read')).toHaveLength(3);
    expect(calls('crm.lead', 'search_read')[0].body.domain).toEqual([
      ['active', '=', true],
      '|',
      ['write_date', '>', '2026-12-05 10:00:00'],
      '&',
      ['write_date', '=', '2026-12-05 10:00:00'],
      ['id', '>', 9],
    ]);

    fields('sale.order', { id: 'integer', name: 'char', write_date: 'datetime' });
    const orderBurst = Array.from({ length: 120 }, (_, i) => ({
      id: i + 100,
      name: `SO${i + 100}`,
      write_date: '2026-12-05 10:00:00',
    }));
    on('sale.order', 'search_read', (body) => {
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return orderBurst.slice(start, start + count);
    });

    const orders = await fetchLatestOdooRecords({
      connection: context.conn_opts,
      model: 'sale.order',
      fields: ['id', 'name', 'write_date'],
      domain: [],
      kind: 'updated',
      sinceMs: Date.parse('2026-12-05T10:00:00Z'),
      lastId: 99,
      pageSize: 50,
      maxPerPoll: 500,
      overlapMs: 0,
    });
    expect(orders).toHaveLength(120);
    expect(calls('sale.order', 'search_read')).toHaveLength(3);
    expect(calls('sale.order', 'search_read')[0].body.domain).toEqual([
      '|',
      ['write_date', '>', '2026-12-05 10:00:00'],
      '&',
      ['write_date', '=', '2026-12-05 10:00:00'],
      ['id', '>', 99],
    ]);
  });

  it('does not redeliver duplicates from the overlap sweep after 300 edits followed 10s later by a 1000-row transaction', async () => {
    fields('res.partner', PARTNER_FIELDS);

    type Row = {
      id: number;
      name: string;
      display_name: string;
      active: boolean;
      write_date: string;
    };
    const table: Row[] = [
      {
        id: 1,
        name: 'Seed',
        display_name: 'Seed',
        active: true,
        write_date: '2026-12-05 09:00:00',
      },
    ];

    const evalLeaf = (row: Row, [field, op, val]: [string, string, any]): boolean => {
      const rv = (row as any)[field];
      switch (op) {
        case '=':
          return rv === val;
        case '>':
          return rv > val;
        case '>=':
          return rv >= val;
        case '<':
          return rv < val;
        case '<=':
          return rv <= val;
        default:
          return true;
      }
    };

    const evalDomain = (row: Row, domain: any[]): boolean => {
      if (!domain.length) return true;
      if (domain[0] === '|' && domain[2] === '&') {
        return evalLeaf(row, domain[1]) || (evalLeaf(row, domain[3]) && evalLeaf(row, domain[4]));
      }
      return domain.every((cond) => (Array.isArray(cond) ? evalLeaf(row, cond as any) : true));
    };

    on('res.partner', 'search_read', (body) => {
      const matched = table.filter((r) => evalDomain(r, body.domain ?? []));
      const desc = String(body.order ?? '').includes('desc');
      matched.sort((a, b) => {
        const cmp =
          a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
        return desc ? -cmp : cmp;
      });
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return matched.slice(start, start + count);
    });

    const delivered: number[] = [];
    let stop = false;

    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          delivered.push(event.id);
        },
        () => stop
      );

      // Baseline completes on tick 0
      await jest.advanceTimersByTimeAsync(0);

      // First batch: 300 partners change at T = 10:00:00
      for (let i = 0; i < 300; i++) {
        table.push({
          id: 1001 + i,
          name: `First ${1001 + i}`,
          display_name: `First ${1001 + i}`,
          active: true,
          write_date: '2026-12-05 10:00:00',
        });
      }
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toHaveLength(300);

      // 10s later (10:00:10): a 1000-row transaction changes 1000 other partners
      for (let i = 0; i < 1000; i++) {
        table.push({
          id: 2001 + i,
          name: `Second ${2001 + i}`,
          display_name: `Second ${2001 + i}`,
          active: true,
          write_date: '2026-12-05 10:00:10',
        });
      }

      // 2 polls drain the 1000-row transaction (500 + 500), followed by 5 quiet polls
      // where the overlap sweep [W-60s, W] runs on every poll
      for (let p = 0; p < 7; p++) {
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      }

      expect(delivered).toHaveLength(1300);
      expect(new Set(delivered).size).toBe(1300);
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }
  });

  it('delivers a late lower-id commit at the watermark second W on the next poll on a quiet model', async () => {
    fields('res.partner', PARTNER_FIELDS);

    type Row = {
      id: number;
      name: string;
      display_name: string;
      active: boolean;
      write_date: string;
    };
    const table: Row[] = [
      {
        id: 1,
        name: 'Seed',
        display_name: 'Seed',
        active: true,
        write_date: '2026-12-05 09:00:00',
      },
    ];

    const evalLeaf = (row: Row, [field, op, val]: [string, string, any]): boolean => {
      const rv = (row as any)[field];
      switch (op) {
        case '=':
          return rv === val;
        case '>':
          return rv > val;
        case '>=':
          return rv >= val;
        case '<':
          return rv < val;
        case '<=':
          return rv <= val;
        default:
          return true;
      }
    };

    const evalDomain = (row: Row, domain: any[]): boolean => {
      if (!domain.length) return true;
      if (domain[0] === '|' && domain[2] === '&') {
        return evalLeaf(row, domain[1]) || (evalLeaf(row, domain[3]) && evalLeaf(row, domain[4]));
      }
      return domain.every((cond) => (Array.isArray(cond) ? evalLeaf(row, cond as any) : true));
    };

    on('res.partner', 'search_read', (body) => {
      const matched = table.filter((r) => evalDomain(r, body.domain ?? []));
      const desc = String(body.order ?? '').includes('desc');
      matched.sort((a, b) => {
        const cmp =
          a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
        return desc ? -cmp : cmp;
      });
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return matched.slice(start, start + count);
    });

    const delivered: Array<{ id: number; write_date: string }> = [];
    let stop = false;

    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          delivered.push({ id: event.id, write_date: event.write_date });
        },
        () => stop
      );

      // Baseline completes on tick 0
      await jest.advanceTimersByTimeAsync(0);

      // Higher-ID record commits at W = 10:00:05
      table.push({
        id: 500,
        name: 'Higher ID',
        display_name: 'Higher ID',
        active: true,
        write_date: '2026-12-05 10:00:05',
      });
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([{ id: 500, write_date: '2026-12-05T10:00:05Z' }]);

      // Late lower-ID commit arrives at the exact same watermark second W = 10:00:05; model is otherwise quiet
      table.push({
        id: 100,
        name: 'Late Lower ID',
        display_name: 'Late Lower ID',
        active: true,
        write_date: '2026-12-05 10:00:05',
      });

      // Next poll catches id 100 via overlap sweep (write_date <= W) without redelivering id 500
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([
        { id: 500, write_date: '2026-12-05T10:00:05Z' },
        { id: 100, write_date: '2026-12-05T10:00:05Z' },
      ]);

      // Subsequent quiet poll delivers nothing
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toHaveLength(2);
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }
  });

  it('uses write_date <= watermark in the updated_lead overlap sweep', async () => {
    fields('crm.lead', LEAD_FIELDS);
    on('crm.lead', 'search_read', () => []);

    await fetchLatestOdooLeadsForTriggers({
      ...context.conn_opts,
      type: 'updated_lead',
      sinceMs: Date.parse('2026-12-05T10:00:05Z'),
      lastId: 500,
      pageSize: 50,
      maxPerPoll: 500,
    });

    const leadCalls = calls('crm.lead', 'search_read');
    expect(leadCalls).toHaveLength(2);
    expect(leadCalls[1].body.domain).toEqual([
      ['active', '=', true],
      ['write_date', '>=', '2026-12-05 09:59:05'],
      ['write_date', '<=', '2026-12-05 10:00:05'],
    ]);
  });

  // Proper Polish-notation Odoo domain evaluator supporting &, |, =, >, >=, <, <=, in, not in
  const evalOdooDomain = (row: Record<string, any>, domain: any[]): boolean => {
    const evalLeaf = ([field, op, val]: [string, string, any]): boolean => {
      const rv = row[field];
      switch (op) {
        case '=':
          return rv === val;
        case '>':
          return rv > val;
        case '>=':
          return rv >= val;
        case '<':
          return rv < val;
        case '<=':
          return rv <= val;
        case 'in':
          return Array.isArray(val) && val.includes(rv);
        case 'not in':
          return Array.isArray(val) && !val.includes(rv);
        default:
          return true;
      }
    };
    const parseAt = (idx: number): [boolean, number] => {
      const token = domain[idx];
      if (token === '|') {
        const [left, next] = parseAt(idx + 1);
        const [right, end] = parseAt(next);
        return [left || right, end];
      }
      if (token === '&') {
        const [left, next] = parseAt(idx + 1);
        const [right, end] = parseAt(next);
        return [left && right, end];
      }
      return [evalLeaf(token), idx + 1];
    };
    let i = 0;
    while (i < domain.length) {
      const [ok, next] = parseAt(i);
      if (!ok) return false;
      i = next;
    }
    return true;
  };

  it('caps retained state at 10,000, saves once per poll, and delivers 20,000 same-second edits once with 2 quiet-poll RPCs', async () => {
    fields('res.partner', PARTNER_FIELDS);

    type Row = {
      id: number;
      name: string;
      display_name: string;
      active: boolean;
      write_date: string;
    };
    const table: Row[] = [
      {
        id: 1,
        name: 'Seed',
        display_name: 'Seed',
        active: true,
        write_date: '2026-12-05 09:00:00',
      },
    ];

    let searchReadCount = 0;
    on('res.partner', 'search_read', (body) => {
      searchReadCount += 1;
      const matched = table.filter((r) => evalOdooDomain(r, body.domain ?? []));
      const desc = String(body.order ?? '').includes('desc');
      matched.sort((a, b) => {
        const cmp =
          a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
        return desc ? -cmp : cmp;
      });
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return matched.slice(start, start + count);
    });

    let saveCount = 0;
    let maxSavedSize = 0;
    let maxSavedLength = 0;
    let stop = false;
    const checkpoint = {
      get: () => undefined as any,
      set: (state: any) => {
        saveCount += 1;
        maxSavedSize = Math.max(maxSavedSize, state.seen.length);
        maxSavedLength = Math.max(maxSavedLength, JSON.stringify(state).length);
        if (saveCount > 50) {
          stop = true;
        }
      },
    };

    const delivered: number[] = [];

    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = runWithTriggerCheckpoint(checkpoint, () =>
        (UpdatedOdooPartner as any).event_function(
          { ...context, opts: {} },
          (event: any) => {
            delivered.push(event.id);
          },
          () => stop
        )
      );

      // Baseline completes on tick 0
      await jest.advanceTimersByTimeAsync(0);

      // 20,000-row single-transaction write at 10:00:00
      for (let i = 0; i < 20_000; i++) {
        table.push({
          id: 100 + i,
          name: `Bulk ${100 + i}`,
          display_name: `Bulk ${100 + i}`,
          active: true,
          write_date: '2026-12-05 10:00:00',
        });
      }

      // 40 polls drain 20,000 rows (500 per poll)
      for (let p = 0; p < 40 && !stop; p++) {
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      }

      // Checkpoint size is capped at <= 10,000 and saved once per poll (41 total: 1 baseline + 40 burst polls), not 20,001
      expect(saveCount).toBeLessThanOrEqual(42);
      expect(maxSavedSize).toBeLessThanOrEqual(ODOO_FETCH_ALL_MAX_RECORDS);
      // The host stores up to 64 KB
      expect(maxSavedSize).toBeGreaterThan(2000);
      expect(maxSavedLength).toBeLessThan(64 * 1024);
      expect(delivered).toHaveLength(20_000);
      expect(new Set(delivered).size).toBe(20_000);

      // Quiet poll after the 20,000-row write: 0 duplicates and exactly 2 search_read requests (forward + overlap)
      const beforeQuiet = searchReadCount;
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(searchReadCount - beforeQuiet).toBe(2);
      expect(delivered).toHaveLength(20_000);

      // Another quiet poll: still 2 requests and 0 duplicates
      const beforeQuiet2 = searchReadCount;
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(searchReadCount - beforeQuiet2).toBe(2);
      expect(delivered).toHaveLength(20_000);
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }
  });

  it('emits 0 false events on a fresh start with 1,000 recent changes before start, then 1 event for a subsequent edit', async () => {
    fields('res.partner', PARTNER_FIELDS);

    type Row = {
      id: number;
      name: string;
      display_name: string;
      active: boolean;
      write_date: string;
    };
    const table: Row[] = Array.from({ length: 1000 }, (_, i) => ({
      id: i + 1,
      name: `Existing ${i + 1}`,
      display_name: `Existing ${i + 1}`,
      active: true,
      write_date: '2026-12-05 10:00:00',
    }));

    let searchReadCount = 0;
    on('res.partner', 'search_read', (body) => {
      searchReadCount += 1;
      const matched = table.filter((r) => evalOdooDomain(r, body.domain ?? []));
      const desc = String(body.order ?? '').includes('desc');
      matched.sort((a, b) => {
        const cmp =
          a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
        return desc ? -cmp : cmp;
      });
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return matched.slice(start, start + count);
    });

    const delivered: number[] = [];
    let stop = false;

    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          delivered.push(event.id);
        },
        () => stop
      );

      // Fresh baseline (no checkpoint) seeds all 1,000 recent rows without emitting
      await jest.advanceTimersByTimeAsync(0);
      expect(delivered).toEqual([]);

      // Quiet poll on fresh start: 0 false events, and only 2 search_read requests
      const beforeQuiet = searchReadCount;
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([]);
      expect(searchReadCount - beforeQuiet).toBe(2);

      // One real edit after start -> exactly 1 event
      table[0] = { ...table[0], name: 'Updated After Start', write_date: '2026-12-05 10:00:05' };
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([1]);
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }
  });

  it('catches a re-edit of a previously-seen record at t1 < t2 <= W without dropping it via seenEditsInWindow', async () => {
    fields('res.partner', PARTNER_FIELDS);

    type Row = {
      id: number;
      name: string;
      display_name: string;
      active: boolean;
      write_date: string;
    };
    const table: Row[] = [
      {
        id: 1,
        name: 'Seed',
        display_name: 'Seed',
        active: true,
        write_date: '2026-12-05 09:00:00',
      },
    ];

    on('res.partner', 'search_read', (body) => {
      const matched = table.filter((r) => evalOdooDomain(r, body.domain ?? []));
      const desc = String(body.order ?? '').includes('desc');
      matched.sort((a, b) => {
        const cmp =
          a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
        return desc ? -cmp : cmp;
      });
      const start = body.offset ?? 0;
      const count = body.limit ?? 50;
      return matched.slice(start, start + count);
    });

    const delivered: Array<{ id: number; write_date: string }> = [];
    let stop = false;

    jest.useFakeTimers();
    let done: Promise<void> | undefined;
    try {
      done = (UpdatedOdooPartner as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          delivered.push({ id: event.id, write_date: event.write_date });
        },
        () => stop
      );

      await jest.advanceTimersByTimeAsync(0);

      // Record 5 edited at 10:00:00 and delivered
      table.push({
        id: 5,
        name: 'Five v1',
        display_name: 'Five v1',
        active: true,
        write_date: '2026-12-05 10:00:00',
      });
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([{ id: 5, write_date: '2026-12-05T10:00:00Z' }]);

      // Record 100 edited at 10:00:10 -> W = 10:00:10, lastId = 100
      table.push({
        id: 100,
        name: 'Hundred',
        display_name: 'Hundred',
        active: true,
        write_date: '2026-12-05 10:00:10',
      });
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([
        { id: 5, write_date: '2026-12-05T10:00:00Z' },
        { id: 100, write_date: '2026-12-05T10:00:10Z' },
      ]);

      // Record 5 re-edited at 10:00:10 (t1 < t2 <= W, lower ID than lastId = 100)
      table[1] = {
        ...table[1],
        name: 'Five v2',
        write_date: '2026-12-05 10:00:10',
      };
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(delivered).toEqual([
        { id: 5, write_date: '2026-12-05T10:00:00Z' },
        { id: 100, write_date: '2026-12-05T10:00:10Z' },
        { id: 5, write_date: '2026-12-05T10:00:10Z' },
      ]);
    } finally {
      try {
        stop = true;
        if (done) {
          await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
          await done;
        }
      } finally {
        jest.useRealTimers();
      }
    }
  });

  it.each([
    ['updated_partner', UpdatedOdooPartner],
    ['updated_lead', UpdatedOdooLead],
    ['updated_purchase_order', UpdatedOdooPurchaseOrder],
    ['updated_sale_order', UpdatedOdooSaleOrder],
    ['updated_transfer', UpdatedOdooTransfer],
  ])('wires retainWindowMs and maxRetainedItems on %s trigger', async (_name, trigger: any) => {
    const spy = jest
      .spyOn(eventTriggers, 'pollUpdatedItemsForTrigger')
      .mockResolvedValue(undefined);
    try {
      await trigger.event_function(
        { ...context, opts: {} },
        () => {},
        () => true
      );
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toMatchObject({
        retainWindowMs: ODOO_TRIGGER_OVERLAP_MS,
        maxRetainedItems: ODOO_FETCH_ALL_MAX_RECORDS,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    ['updated_lead', 'crm.lead', LEAD_FIELDS, UpdatedOdooLead],
    [
      'updated_purchase_order',
      'purchase.order',
      { id: 'integer', name: 'char', write_date: 'datetime' },
      UpdatedOdooPurchaseOrder,
    ],
    [
      'updated_sale_order',
      'sale.order',
      { id: 'integer', name: 'char', write_date: 'datetime' },
      UpdatedOdooSaleOrder,
    ],
    [
      'updated_transfer',
      'stock.picking',
      { id: 'integer', name: 'char', write_date: 'datetime' },
      UpdatedOdooTransfer,
    ],
  ])(
    'seeds the overlap window on a fresh start for %s (0 false events over 100 recent records, then 1 event on edit)',
    async (_name, model, modelFields, trigger: any) => {
      fields(model, modelFields);
      const table = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `Rec ${i + 1}`,
        active: true,
        write_date: '2026-12-05 10:00:00',
      }));

      on(model, 'search_read', (body) => {
        const matched = table.filter((r) => evalOdooDomain(r, body.domain ?? []));
        const desc = String(body.order ?? '').includes('desc');
        matched.sort((a, b) => {
          const cmp =
            a.write_date < b.write_date ? -1 : a.write_date > b.write_date ? 1 : a.id - b.id;
          return desc ? -cmp : cmp;
        });
        const start = body.offset ?? 0;
        const count = body.limit ?? 50;
        return matched.slice(start, start + count);
      });

      const delivered: number[] = [];
      let stop = false;

      jest.useFakeTimers();
      let done: Promise<void> | undefined;
      try {
        done = trigger.event_function(
          { ...context, opts: {} },
          (event: any) => {
            delivered.push(event.id);
          },
          () => stop
        );

        await jest.advanceTimersByTimeAsync(0);
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
        expect(delivered).toEqual([]);

        table[0] = { ...table[0], name: 'Updated', write_date: '2026-12-05 10:00:05' };
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
        expect(delivered).toEqual([1]);
      } finally {
        try {
          stop = true;
          if (done) {
            await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
            await done;
          }
        } finally {
          jest.useRealTimers();
        }
      }
    }
  );
});

describe('Odoo partner bank accounts (res.partner.bank)', () => {
  it('lists partner bank accounts and resolves bank_country_id and bank_bic from res.bank', async () => {
    fields('res.partner.bank', BANK_ACCOUNT_FIELDS);
    fields('res.bank', BANK_FIELDS);
    on('res.partner.bank', 'search_read', () => [
      {
        id: 101,
        acc_number: 'DE89 3704 0044 0532 0130 00',
        sanitized_acc_number: 'DE89370400440532013000',
        acc_holder_name: 'Acme GmbH',
        partner_id: [7, 'Acme GmbH'],
        bank_id: [3, 'Commerzbank'],
        bank_bic: false,
        currency_id: [1, 'EUR'],
        active: true,
        sequence: 10,
        write_date: '2026-12-04 12:00:00',
      },
      {
        id: 102,
        acc_number: 'CZ65 0800 0000 1920 0014 5399',
        partner_id: [7, 'Acme GmbH'],
        bank_id: false,
        bank_bic: false,
        active: true,
        sequence: 20,
      },
    ]);
    on('res.bank', 'read', () => [
      { id: 3, name: 'Commerzbank', bic: 'COBADEFFXXX', country: [57, 'Germany'] },
    ]);

    const accounts = await run(ListOdooPartnerBankAccounts, {
      partner_id: 7,
      include_archived: true,
    });

    expect(calls('res.partner.bank', 'search_read')[0].body).toMatchObject({
      domain: [['partner_id', '=', 7]],
      context: { active_test: false },
    });
    expect(calls('res.bank', 'read')).toHaveLength(1);
    expect(calls('res.bank', 'read')[0].body.ids).toEqual([3]);
    expect(accounts).toEqual([
      {
        id: 101,
        acc_number: 'DE89 3704 0044 0532 0130 00',
        sanitized_acc_number: 'DE89370400440532013000',
        acc_holder_name: 'Acme GmbH',
        partner_id: { id: 7, name: 'Acme GmbH' },
        bank_id: { id: 3, name: 'Commerzbank' },
        bank_bic: 'COBADEFFXXX',
        bank_country_id: { id: 57, name: 'Germany' },
        currency_id: { id: 1, name: 'EUR' },
        active: true,
        sequence: 10,
        write_date: '2026-12-04T12:00:00Z',
      },
      {
        id: 102,
        acc_number: 'CZ65 0800 0000 1920 0014 5399',
        partner_id: { id: 7, name: 'Acme GmbH' },
        bank_id: null,
        bank_bic: null,
        bank_country_id: null,
        active: true,
        sequence: 20,
      },
    ]);
  });

  it('supports partner_ids batch filter and rejects invalid partner IDs', async () => {
    fields('res.partner.bank', BANK_ACCOUNT_FIELDS);
    on('res.partner.bank', 'search_read', () => []);

    await run(ListOdooPartnerBankAccounts, { partner_ids: [7, 8] });
    expect(calls('res.partner.bank', 'search_read')[0].body.domain).toEqual([
      ['partner_id', 'in', [7, 8]],
    ]);

    await expect(run(ListOdooPartnerBankAccounts, { partner_id: -5 })).rejects.toThrow(
      /positive integer/
    );
  });

  it('includes bank_accounts on get_partner only when include_bank_accounts is true', async () => {
    on('res.partner', 'read', () => [
      { id: 7, name: 'Acme GmbH', display_name: 'Acme GmbH', email: 'a@acme.de', is_company: true },
    ]);
    fields('res.partner.bank', BANK_ACCOUNT_FIELDS);
    fields('res.bank', BANK_FIELDS);
    on('res.partner.bank', 'search_read', () => [
      {
        id: 101,
        acc_number: 'DE89370400440532013000',
        partner_id: [7, 'Acme GmbH'],
        bank_id: [3, 'Commerzbank'],
        bank_bic: 'COBADEFFXXX',
      },
    ]);
    on('res.bank', 'read', () => [
      { id: 3, name: 'Commerzbank', bic: 'COBADEFFXXX', country: [57, 'Germany'] },
    ]);

    const withoutBanks = await run(GetOdooPartner, { partner_id: 7 });
    expect(withoutBanks).not.toHaveProperty('bank_accounts');
    expect(calls('res.partner.bank', 'search_read')).toHaveLength(0);

    const withBanks = await run(GetOdooPartner, { partner_id: 7, include_bank_accounts: true });
    expect(withBanks.bank_accounts).toEqual([
      {
        id: 101,
        acc_number: 'DE89370400440532013000',
        partner_id: { id: 7, name: 'Acme GmbH' },
        bank_id: { id: 3, name: 'Commerzbank' },
        bank_bic: 'COBADEFFXXX',
        bank_country_id: { id: 57, name: 'Germany' },
      },
    ]);
  });
});

describe('Odoo role option documentation', () => {
  it('documents Odoo supplier_rank and customer_rank rules in list_partners role longDesc', () => {
    const desc = OdooAppEn.actions.list_partners.options.role.longDesc;
    expect(desc).toContain('supplier_rank > 0');
    expect(desc).toContain('purchase_line_ids != false');
    expect(desc).toContain('customer_rank > 0');
    expect(desc).toContain('sale_order_ids != false');
  });

  it('wraps reference fields in ODOO_PARTNER_BANK_ACCOUNT_TYPE as valid TQoreAppActionOption hashes', () => {
    for (const field of [
      'partner_id',
      'bank_id',
      'bank_country_id',
      'currency_id',
      'company_id',
    ] as const) {
      expect(ODOO_PARTNER_BANK_ACCOUNT_TYPE.fields[field]).toEqual({
        type: {
          type: 'hash',
          fields: {
            id: { type: 'integer' },
            name: { type: 'string' },
          },
        },
      });
    }
  });
});
