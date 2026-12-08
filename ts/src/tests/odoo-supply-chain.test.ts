// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The inventory, purchase, sales and product actions, lookups and triggers of the Odoo app, against a fake Odoo
 * server that answers the JSON-2 API by model and method; odoo-supply-chain.test.skip.ts runs them against a real
 * server
 */

import {
  ConfirmOdooPurchaseOrder,
  ConfirmOdooSaleOrder,
  CreateOdooLead,
  CreateOdooProduct,
  CreateOdooPurchaseOrder,
  CreateOdooSaleOrder,
  GetOdooProduct,
  GetOdooPurchaseOrder,
  GetOdooStockOnHand,
  GetOdooTransfer,
  ListOdooPartners,
  ListOdooProducts,
  ListOdooPurchaseOrders,
  ListOdooSaleOrders,
  ListOdooTransfers,
  UpdateOdooLead,
  ValidateOdooTransfer,
} from '../apps/odoo/actions';
import { createOdooClient } from '../apps/odoo/client';
import { OdooError, OdooOptionError } from '../apps/odoo/constants';
import { fetchLatestOdooLeadsForTriggers } from '../apps/odoo/helpers/fetch-latest-leads';
import { getOdooPartnerAllowedValues } from '../apps/odoo/helpers/get-partner-allowed-values';
import { getOdooUserIdAllowedValues } from '../apps/odoo/helpers/get-user-allowed-values';
import {
  getOdooLocationAllowedValues,
  getOdooProductAllowedValues,
  getOdooPurchaseOrderAllowedValues,
  getOdooPurchaseWarehouseAllowedValues,
  getOdooReceiptPickingTypeAllowedValues,
  getOdooTransferAllowedValues,
  getOdooWarehouseAllowedValues,
} from '../apps/odoo/helpers/get-supply-chain-allowed-values';
import { escapeOdooLikeValue } from '../apps/odoo/helpers/supply-chain';
import {
  getOdooActionError,
  getOdooDateTime,
  getOdooFieldDefinitions,
  getOdooIsoDateTime,
  getOdooRecord,
  normalizeOdooRecord,
  searchOdooRecords,
} from '../apps/odoo/helpers/records';
import {
  getOdooDateRangeDomain,
  getOdooId,
  getOdooPaging,
  getOdooProductTypeValues,
  getOdooQuantity,
  withOdooUom,
} from '../apps/odoo/helpers/supply-chain';
import { fetchLatestOdooRecords } from '../apps/odoo/helpers/supply-chain-triggers';
import {
  NewOdooPurchaseOrder,
  NewOdooSaleOrder,
  NewOdooTransfer,
  UpdatedOdooLead,
  UpdatedOdooPurchaseOrder,
  UpdatedOdooSaleOrder,
  UpdatedOdooTransfer,
} from '../apps/odoo/triggers';

// --- a fake Odoo server ---

type TRequest = { model: string; method: string; body: any };
type THandler = (body: any) => unknown;

/** An error response of the fake server */
class FakeOdooError {
  constructor(
    readonly status: number,
    readonly message: string,
    readonly name = 'odoo.exceptions.UserError'
  ) {}
}

let handlers: Map<string, THandler>;
let requests: TRequest[];
let fetchMock: jest.SpyInstance;

const on = (model: string, method: string, handler: THandler) =>
  handlers.set(`${model}/${method}`, handler);

/** Answers fields_get() of a model with fields of the given types */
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
    try {
      return new Response(JSON.stringify(handler(body)), { status: 200 });
    } catch (error) {
      if (error instanceof FakeOdooError) {
        return new Response(JSON.stringify({ name: error.name, message: error.message }), {
          status: error.status,
        });
      }
      throw error;
    }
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

// the fields of the models, as Odoo 20 has them
const TRANSFER_FIELDS = {
  id: 'integer',
  name: 'char',
  state: 'selection',
  picking_type_code: 'selection',
  partner_id: 'many2one',
  origin: 'char',
  scheduled_date: 'datetime',
  date_done: 'datetime',
  backorder_id: 'many2one',
  purchase_id: 'many2one',
  write_date: 'datetime',
};
const MOVE_FIELDS = {
  id: 'integer',
  product_id: 'many2one',
  product_uom_qty: 'float',
  quantity: 'float',
  picked: 'boolean',
  uom_id: 'many2one',
  state: 'selection',
};
const ORDER_FIELDS = {
  id: 'integer',
  name: 'char',
  state: 'selection',
  partner_id: 'many2one',
  partner_ref: 'char',
  date_order: 'datetime',
  amount_total: 'monetary',
  receipt_status: 'selection',
  picking_ids: 'many2many',
  write_date: 'datetime',
};
const ORDER_LINE_FIELDS = {
  id: 'integer',
  product_id: 'many2one',
  name: 'text',
  product_qty: 'float',
  qty_received: 'float',
  uom_id: 'many2one',
  price_unit: 'float',
};

const transfer = (values: Record<string, unknown> = {}) => ({
  id: 3,
  name: 'WH/IN/00003',
  state: 'assigned',
  picking_type_code: 'incoming',
  partner_id: [8, 'Acme'],
  origin: 'P00001',
  scheduled_date: '2026-12-04 17:41:22',
  date_done: false,
  backorder_id: false,
  purchase_id: [1, 'P00001'],
  ...values,
});

type TFakeMove = Record<string, any> & { id: number };

/**
 * A fake transfer 3 (with backorder 4) whose state and moves change as Odoo changes them: validating it makes it
 * done, writing a move changes the move; by default with two moves, 10 of product 1 and 5 of product 2
 */
const fakeTransfer = (
  initial: { state?: string; moves?: TFakeMove[] } = {}
): { state: string; moves: TFakeMove[] } => {
  const world = {
    state: initial.state ?? 'assigned',
    moves: initial.moves ?? [
      {
        id: 11,
        product_id: [1, 'Widget'],
        product_uom_qty: 10,
        quantity: 10,
        picked: false,
        uom_id: [1, 'Units'],
        state: 'assigned',
      },
      {
        id: 12,
        product_id: [2, 'Gadget'],
        product_uom_qty: 5,
        quantity: 5,
        picked: false,
        uom_id: [1, 'Units'],
        state: 'assigned',
      },
    ],
  };
  const picking = (id: number) =>
    id === 3
      ? transfer({ state: world.state })
      : transfer({ id, name: `WH/IN/0000${id}`, backorder_id: [3, 'WH/IN/00003'] });
  fields('stock.picking', TRANSFER_FIELDS);
  fields('stock.move', MOVE_FIELDS);
  on('stock.picking', 'search_read', (body) => {
    if (JSON.stringify(body.domain) === JSON.stringify([['backorder_id', '=', 3]])) {
      return world.state === 'done' ? [{ id: 4 }] : [];
    }
    return [picking(body.domain[0][2])];
  });
  on('stock.picking', 'read', (body) => body.ids.map(picking));
  on('stock.move', 'search_read', () => world.moves.map((move) => ({ ...move })));
  on('stock.move', 'write', (body) => {
    for (const move of world.moves.filter((item) => body.ids.includes(item.id))) {
      Object.assign(move, body.vals);
    }
    return true;
  });
  on('stock.picking', 'action_confirm', () => {
    world.state = 'assigned';
    return true;
  });
  on('stock.picking', 'button_validate', () => {
    world.state = 'done';
    return true;
  });
  return world;
};

// --- records ---

describe('normalizeOdooRecord', () => {
  const definitions = {
    name: { type: 'char' },
    active: { type: 'boolean' },
    partner_id: { type: 'many2one' },
    write_date: { type: 'datetime' },
    date_deadline: { type: 'date' },
    move_ids: { type: 'one2many' },
  };

  it('returns references as { id, name }, dates and times in ISO 8601, and empty values as null', () => {
    expect(
      normalizeOdooRecord(
        {
          id: 1,
          name: false,
          active: false,
          partner_id: [8, 'Acme'],
          write_date: '2026-12-04 17:41:22',
          date_deadline: '2026-12-31',
          move_ids: [1, 2],
          unknown: false,
        },
        definitions
      )
    ).toEqual({
      id: 1,
      name: null,
      active: false,
      partner_id: { id: 8, name: 'Acme' },
      write_date: '2026-12-04T17:41:22Z',
      date_deadline: '2026-12-31',
      move_ids: [1, 2],
      unknown: null,
    });
  });

  it('returns an empty reference as null', () => {
    expect(normalizeOdooRecord({ partner_id: false }, definitions)).toEqual({ partner_id: null });
  });
});

describe('the dates and times of Odoo', () => {
  it.each([
    ['2026-12-04 17:41:22', '2026-12-04T17:41:22Z'],
    ['2026-12-04 17:41:22.123', '2026-12-04T17:41:22.123Z'],
    ['2026-12-04', '2026-12-04'],
    ['2026-12-04T17:41:22Z', '2026-12-04T17:41:22Z'],
  ])('returns %j as %j', (value, iso) => {
    expect(getOdooIsoDateTime(value)).toBe(iso);
  });

  it('converts a date and time to Odoo format in UTC', () => {
    expect(getOdooDateTime('2026-12-04T18:41:22+01:00', 'date_planned')).toBe(
      '2026-12-04 17:41:22'
    );
    expect(getOdooDateTime(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), 'date_planned')).toBe(
      '2026-01-02 03:04:05'
    );
  });

  it('refuses a value that is not a date and time, naming the option', () => {
    expect(() => getOdooDateTime('next week', 'commitment_date')).toThrow(
      new OdooError('the "commitment_date" option is not a date and time: "next week"')
    );
  });
});

describe('the fields that the server has', () => {
  it('reads the fields of a model once for each client', async () => {
    fields('crm.lead', { id: 'integer', name: 'char' });
    on('crm.lead', 'search_read', () => [{ id: 1, name: 'Lead' }]);
    const client = await createOdooClient(context.conn_opts);

    await searchOdooRecords(client, 'crm.lead', [], ['id', 'name', 'email_cc']);
    await searchOdooRecords(client, 'crm.lead', [], ['id', 'name', 'email_cc']);

    expect(calls('crm.lead', 'fields_get')).toHaveLength(1);
    expect(calls('crm.lead', 'fields_get')[0].body).toEqual({
      attributes: ['type', 'string', 'relation'],
    });
    // "email_cc", which Odoo 20 removed, is not requested
    expect(calls('crm.lead', 'search_read').map((call) => call.body.fields)).toEqual([
      ['id', 'name'],
      ['id', 'name'],
    ]);

    // another client asks again
    await getOdooFieldDefinitions(await createOdooClient(context.conn_opts), 'crm.lead');
    expect(calls('crm.lead', 'fields_get')).toHaveLength(2);
  });

  it('asks again after a request for the fields fails', async () => {
    let failures = 1;
    on('crm.lead', 'fields_get', () => {
      if (failures-- > 0) {
        throw new FakeOdooError(503, 'Service unavailable');
      }
      return { id: { type: 'integer' } };
    });
    const client = await createOdooClient(context.conn_opts);

    await expect(getOdooFieldDefinitions(client, 'crm.lead')).rejects.toThrow(/HTTP 503/);
    await expect(getOdooFieldDefinitions(client, 'crm.lead')).resolves.toEqual({
      id: { type: 'integer' },
    });
  });

  it('finds a record by ID, archived or not, and names a record that does not exist', async () => {
    fields('product.product', { id: 'integer', name: 'char' });
    on('product.product', 'search_read', (body) =>
      body.domain[0][2] === 1 ? [{ id: 1, name: 'Widget' }] : []
    );
    const client = await createOdooClient(context.conn_opts);

    await expect(
      getOdooRecord(client, 'product.product', 1, ['id', 'name'], 'product')
    ).resolves.toEqual({
      id: 1,
      name: 'Widget',
    });
    expect(calls('product.product', 'search_read')[0].body).toMatchObject({
      domain: [['id', '=', 1]],
      limit: 1,
      context: { active_test: false },
    });
    await expect(getOdooRecord(client, 'product.product', 2, ['id'], 'product')).rejects.toThrow(
      new OdooError('there is no product with ID 2 in Odoo, or the user cannot see it')
    );
  });
});

describe('getOdooActionError', () => {
  it('keeps an option error, with its code', () => {
    const error = new OdooOptionError('the "base_url" option is not a URL', 'base_url');
    expect(getOdooActionError('list transfers', error)).toBe(error);
    expect((getOdooActionError('list transfers', error) as OdooOptionError).err).toBe(
      'CONNECTION-OPTION-ERROR'
    );
  });

  it('reports any other error with what the action was doing', () => {
    expect(getOdooActionError('confirm the sales order', new OdooError('no access'))).toEqual(
      new OdooError('Failed to confirm the sales order: no access')
    );
    expect(getOdooActionError('list products', 'refused').message).toBe(
      'Failed to list products: refused'
    );
  });
});

// --- helpers of the supply-chain actions ---

describe('withOdooUom', () => {
  it.each(['uom_id', 'product_uom_id', 'product_uom'])(
    'returns the unit of measure of the field %s as "uom"',
    (field) => {
      expect(withOdooUom({ id: 1, [field]: { id: 1, name: 'Units' } })).toEqual({
        id: 1,
        uom: { id: 1, name: 'Units' },
      });
    }
  );

  it('returns null without a unit of measure', () => {
    expect(withOdooUom({ id: 1 })).toEqual({ id: 1, uom: null });
  });
});

describe('getOdooProductTypeValues', () => {
  it('stores goods with the "is_storable" flag in Odoo 18 and later', () => {
    const definitions = { type: { type: 'selection' }, is_storable: { type: 'boolean' } };
    expect(getOdooProductTypeValues(definitions, 'goods', true)).toEqual({
      type: 'consu',
      is_storable: true,
    });
    expect(getOdooProductTypeValues(definitions, 'goods', false)).toEqual({
      type: 'consu',
      is_storable: false,
    });
  });

  it('stores goods that track their inventory with the "product" type in Odoo 17', () => {
    const definitions = { type: { type: 'selection' } };
    expect(getOdooProductTypeValues(definitions, 'goods', true)).toEqual({ type: 'product' });
    expect(getOdooProductTypeValues(definitions, 'goods', false)).toEqual({ type: 'consu' });
  });

  it('stores a service, which cannot track its inventory', () => {
    expect(getOdooProductTypeValues({}, 'service', false)).toEqual({ type: 'service' });
    expect(() => getOdooProductTypeValues({}, 'service', true)).toThrow(
      /a service cannot track its inventory/
    );
  });
});

describe('the options of the actions', () => {
  it('takes a limit from 1 to 1000 and an offset of zero or more', () => {
    expect(getOdooPaging(undefined)).toEqual({ limit: 50, offset: 0 });
    expect(getOdooPaging({ limit: 1000, offset: 20 })).toEqual({ limit: 1000, offset: 20 });
    expect(() => getOdooPaging({ limit: 0 })).toThrow(
      'the "limit" option must be from 1 to 1000; got 0'
    );
    expect(() => getOdooPaging({ limit: 1001 })).toThrow(/"limit" option/);
    expect(() => getOdooPaging({ limit: 1.5 })).toThrow(/"limit" option/);
    expect(() => getOdooPaging({ offset: -1 })).toThrow(
      'the "offset" option cannot be negative; got -1'
    );
  });

  it('takes the ID of a record as a positive integer', () => {
    expect(getOdooId(5, 'partner_id')).toBe(5);
    for (const value of [0, -1, 1.5, '5', null, undefined]) {
      expect(() => getOdooId(value, 'partner_id')).toThrow(
        /the "partner_id" option must be the ID of an Odoo record \(a positive integer\)/
      );
    }
  });

  it('takes a quantity greater than zero, or zero when it is allowed', () => {
    expect(getOdooQuantity(2.5, 'quantity')).toBe(2.5);
    expect(getOdooQuantity(0, 'quantity', true)).toBe(0);
    expect(() => getOdooQuantity(0, 'lines[0].quantity')).toThrow(
      'the "lines[0].quantity" option must be a number greater than zero; got 0'
    );
    expect(() => getOdooQuantity(-1, 'quantity', true)).toThrow(/a number of zero or more; got -1/);
    expect(() => getOdooQuantity(Number.NaN, 'quantity')).toThrow(/"quantity" option/);
    expect(() => getOdooQuantity('3', 'quantity')).toThrow(/"quantity" option/);
  });

  it('limits a date and time field to a range', () => {
    expect(getOdooDateRangeDomain('date_order', undefined, undefined, 'from', 'to')).toEqual([]);
    expect(
      getOdooDateRangeDomain(
        'date_order',
        '2026-12-01T00:00:00Z',
        '2026-12-31T23:59:59Z',
        'from',
        'to'
      )
    ).toEqual([
      ['date_order', '>=', '2026-12-01 00:00:00'],
      ['date_order', '<=', '2026-12-31 23:59:59'],
    ]);
  });
});

// --- transfers ---

describe('the transfer actions', () => {
  it('get a transfer with its moves', async () => {
    fakeTransfer();

    const result = await run(GetOdooTransfer, { transfer_id: 3 });

    expect(result).toMatchObject({
      id: 3,
      name: 'WH/IN/00003',
      partner_id: { id: 8, name: 'Acme' },
      scheduled_date: '2026-12-04T17:41:22Z',
      date_done: null,
      backorder_id: null,
    });
    expect(result.moves).toEqual([
      {
        id: 11,
        product_id: { id: 1, name: 'Widget' },
        product_uom_qty: 10,
        quantity: 10,
        picked: false,
        state: 'assigned',
        uom: { id: 1, name: 'Units' },
      },
      expect.objectContaining({ id: 12, uom: { id: 1, name: 'Units' } }),
    ]);
    expect(calls('stock.move', 'search_read')[0].body).toMatchObject({
      domain: [['picking_id', '=', 3]],
      order: 'id',
    });
  });

  it('list transfers with the conditions of their options', async () => {
    fields('stock.picking', TRANSFER_FIELDS);
    on('stock.picking', 'search_read', () => [transfer()]);

    await run(ListOdooTransfers, {
      transfer_type: 'incoming',
      state: 'assigned',
      partner_id: 8,
      origin: 'P0',
      scheduled_from: '2026-12-01T00:00:00Z',
      limit: 10,
      offset: 5,
    });

    expect(calls('stock.picking', 'search_read')[0].body).toMatchObject({
      domain: [
        ['picking_type_code', '=', 'incoming'],
        ['state', '=', 'assigned'],
        ['partner_id', '=', 8],
        ['origin', 'ilike', 'P0'],
        ['scheduled_date', '>=', '2026-12-01 00:00:00'],
      ],
      limit: 10,
      offset: 5,
      order: 'scheduled_date desc, id desc',
    });
  });

  it('validate a transfer with the quantities that it has, and report its backorder', async () => {
    fakeTransfer();

    const result = await run(ValidateOdooTransfer, { transfer_id: 3 });

    expect(calls('stock.move', 'write')).toEqual([]);
    expect(calls('stock.picking', 'button_validate')[0].body).toEqual({
      ids: [3],
      context: { skip_backorder: true },
    });
    expect(result.moves).toHaveLength(2);
    expect(result.backorders).toEqual([
      expect.objectContaining({ id: 4, backorder_id: { id: 3, name: 'WH/IN/00003' } }),
    ]);
  });

  it('validate a transfer without a backorder', async () => {
    fakeTransfer();

    await run(ValidateOdooTransfer, { transfer_id: 3, backorder: 'none' });

    expect(calls('stock.picking', 'button_validate')[0].body).toEqual({
      ids: [3],
      context: { skip_backorder: true, picking_ids_not_to_backorder: [3] },
    });
  });

  it('validate the listed quantities: the moves are picked with them before the transfer is validated', async () => {
    fakeTransfer();

    await run(ValidateOdooTransfer, {
      transfer_id: 3,
      quantities: [{ product_id: 2, quantity: 3 }],
    });

    expect(calls('stock.move', 'write').map((call) => call.body)).toEqual([
      { ids: [12], vals: { quantity: 3, picked: true } },
    ]);
    const order = requests.map((request) => `${request.model}.${request.method}`);
    expect(order.indexOf('stock.move.write')).toBeLessThan(
      order.indexOf('stock.picking.button_validate')
    );
  });

  it.each([
    [[{ product_id: 7, quantity: 1 }], 'product 7 is not in transfer WH/IN/00003'],
    [
      [
        { product_id: 1, quantity: 1 },
        { product_id: 1, quantity: 2 },
      ],
      'product 1 is listed more than once in the "quantities" option',
    ],
    [
      [{ product_id: 1, quantity: -1 }],
      'the "quantities[0].quantity" option must be a number of zero or more',
    ],
    [
      [{ product_id: 0, quantity: 1 }],
      'the "quantities[0].product_id" option must be the ID of an Odoo record',
    ],
  ])('refuse the quantities %j without changing the transfer', async (quantities, message) => {
    fakeTransfer();

    await expect(run(ValidateOdooTransfer, { transfer_id: 3, quantities })).rejects.toThrow(
      `Failed to validate the transfer: ${message}`
    );
    expect(calls('stock.move', 'write')).toEqual([]);
    expect(calls('stock.picking', 'button_validate')).toEqual([]);
  });

  it('refuse the quantity of a product that is in more than one move', async () => {
    fakeTransfer();
    on('stock.move', 'search_read', () => [
      { id: 11, product_id: [1, 'Widget'], product_uom_qty: 1 },
      { id: 13, product_id: [1, 'Widget'], product_uom_qty: 2 },
    ]);

    await expect(
      run(ValidateOdooTransfer, { transfer_id: 3, quantities: [{ product_id: 1, quantity: 1 }] })
    ).rejects.toThrow(
      'product 1 is in 2 stock moves of transfer WH/IN/00003; set its quantities in Odoo'
    );
  });

  it('refuse quantities before Odoo 17, which does not pick moves', async () => {
    fakeTransfer();
    fields('stock.move', { id: 'integer', product_id: 'many2one', quantity_done: 'float' });

    await expect(
      run(ValidateOdooTransfer, { transfer_id: 3, quantities: [{ product_id: 1, quantity: 1 }] })
    ).rejects.toThrow(/the "quantities" option needs Odoo 17 or later/);
    expect(calls('stock.move', 'write')).toEqual([]);
  });

  it.each([
    ['done', 'transfer WH/IN/00003 is already done'],
    ['cancel', 'transfer WH/IN/00003 is cancelled'],
  ])('refuse a transfer in state %s', async (state, message) => {
    fakeTransfer({ state });

    await expect(run(ValidateOdooTransfer, { transfer_id: 3 })).rejects.toThrow(message);
    expect(calls('stock.picking', 'button_validate')).toEqual([]);
  });

  it('report a form that Odoo opens rather than validating the transfer', async () => {
    fakeTransfer();
    on('stock.picking', 'button_validate', () => ({
      type: 'ir.actions.act_window',
      name: 'Confirmation',
      res_model: 'expiry.picking.confirmation',
    }));

    await expect(run(ValidateOdooTransfer, { transfer_id: 3 })).rejects.toThrow(
      'Odoo did not validate transfer WH/IN/00003: it asks for a decision in its "Confirmation" form ' +
        '(expiry.picking.confirmation); validate the transfer in Odoo'
    );
  });

  it('unpick a move that is not listed, so that only the listed products are moved', async () => {
    const world = fakeTransfer();
    world.moves[0].picked = true;

    await run(ValidateOdooTransfer, {
      transfer_id: 3,
      quantities: [{ product_id: 2, quantity: 3 }],
    });

    expect(calls('stock.move', 'write').map((call) => call.body)).toEqual([
      { ids: [12], vals: { quantity: 3, picked: true } },
      { ids: [11], vals: { picked: false } },
    ]);
  });

  it('ignore the cancelled and done moves of a product', async () => {
    const world = fakeTransfer();
    world.moves.push({
      id: 13,
      product_id: [2, 'Gadget'],
      product_uom_qty: 1,
      quantity: 0,
      state: 'cancel',
    });

    await run(ValidateOdooTransfer, {
      transfer_id: 3,
      quantities: [{ product_id: 2, quantity: 3 }],
    });

    expect(calls('stock.move', 'write').map((call) => call.body.ids)).toEqual([[12]]);
  });

  it('confirm a draft transfer before writing its quantities, which validating it would replace', async () => {
    const world = fakeTransfer({ state: 'draft' });

    await run(ValidateOdooTransfer, {
      transfer_id: 3,
      quantities: [{ product_id: 1, quantity: 0 }],
    });

    const order = requests.map((request) => `${request.model}.${request.method}`);
    expect(order.indexOf('stock.picking.action_confirm')).toBeGreaterThan(-1);
    expect(order.indexOf('stock.picking.action_confirm')).toBeLessThan(
      order.indexOf('stock.move.write')
    );
    expect(world.moves[0]).toMatchObject({ quantity: 0, picked: true });
    expect(world.state).toBe('done');
  });

  it('validate a draft transfer without quantities directly, as Odoo does', async () => {
    fakeTransfer({ state: 'draft' });

    await run(ValidateOdooTransfer, { transfer_id: 3 });

    expect(calls('stock.picking', 'action_confirm')).toEqual([]);
  });

  it('restore the quantities that it wrote when Odoo refuses to validate the transfer', async () => {
    const world = fakeTransfer();
    world.moves[0].picked = true;
    on('stock.picking', 'button_validate', () => {
      throw new FakeOdooError(422, 'You need to supply a lot number for Widget.');
    });

    await expect(
      run(ValidateOdooTransfer, { transfer_id: 3, quantities: [{ product_id: 2, quantity: 3 }] })
    ).rejects.toThrow(
      /^Failed to validate the transfer: .*You need to supply a lot number for Widget\.$/
    );

    expect(world.moves.map(({ id, quantity, picked }) => ({ id, quantity, picked }))).toEqual([
      { id: 11, quantity: 10, picked: true },
      { id: 12, quantity: 5, picked: false },
    ]);
  });

  it('report the moves that it could not restore', async () => {
    fakeTransfer();
    on('stock.picking', 'button_validate', () => {
      throw new FakeOdooError(422, 'Refused.');
    });
    let writes = 0;
    on('stock.move', 'write', () => {
      if (++writes > 1) {
        throw new FakeOdooError(503, 'Unavailable');
      }
      return true;
    });

    await expect(
      run(ValidateOdooTransfer, { transfer_id: 3, quantities: [{ product_id: 2, quantity: 3 }] })
    ).rejects.toThrow(
      /Refused\.; the quantities of stock moves 12 could not be restored, check them in Odoo$/
    );
  });

  it('accept a report that Odoo returns after validating the transfer', async () => {
    const world = fakeTransfer();
    on('stock.picking', 'button_validate', () => {
      world.state = 'done';
      return {
        type: 'ir.actions.client',
        tag: 'reception_report',
        res_model: 'report.stock.report_reception',
      };
    });

    await expect(run(ValidateOdooTransfer, { transfer_id: 3 })).resolves.toMatchObject({
      state: 'done',
      backorders: [expect.objectContaining({ id: 4 })],
    });
  });

  it('refuse another backorder choice', async () => {
    await expect(run(ValidateOdooTransfer, { transfer_id: 3, backorder: 'later' })).rejects.toThrow(
      'the "backorder" option must be "create" or "none"; got "later"'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('report the error of Odoo with what the action was doing', async () => {
    fakeTransfer();
    on('stock.picking', 'button_validate', () => {
      throw new FakeOdooError(422, 'You cannot validate a transfer if no quantities are reserved.');
    });

    await expect(run(ValidateOdooTransfer, { transfer_id: 3 })).rejects.toThrow(
      /^Failed to validate the transfer: Odoo returned HTTP 422 for .*: UserError: You cannot validate a transfer/
    );
  });
});

// --- purchase and sales orders ---

/** A fake purchase order 1, in the given state, with a line and a receipt when it is confirmed */
const fakePurchaseOrder = (state: { value: string }) => {
  fields('purchase.order', ORDER_FIELDS);
  fields('purchase.order.line', ORDER_LINE_FIELDS);
  fields('stock.picking', TRANSFER_FIELDS);
  on('purchase.order', 'search_read', () => [
    {
      id: 1,
      name: 'P00001',
      state: state.value,
      partner_id: [8, 'Acme'],
      partner_ref: false,
      date_order: '2026-12-04 17:41:22',
      amount_total: 75,
      receipt_status: state.value === 'purchase' ? 'pending' : false,
      picking_ids: state.value === 'purchase' ? [3] : [],
    },
  ]);
  on('purchase.order.line', 'search_read', () => [
    {
      id: 1,
      product_id: [1, 'Widget'],
      name: 'Widget',
      product_qty: 10,
      qty_received: 0,
      uom_id: [1, 'Units'],
      price_unit: 7.5,
    },
  ]);
  on('stock.picking', 'read', (body) => body.ids.map((id: number) => transfer({ id })));
  on('purchase.order', 'button_confirm', () => {
    state.value = 'purchase';
    return true;
  });
  on('purchase.order', 'create', () => [1]);
};

describe('the purchase order actions', () => {
  it('get a purchase order with its lines and receipts', async () => {
    fakePurchaseOrder({ value: 'purchase' });

    const order = await run(GetOdooPurchaseOrder, { purchase_order_id: 1 });

    expect(order).toMatchObject({
      id: 1,
      name: 'P00001',
      partner_id: { id: 8, name: 'Acme' },
      partner_ref: null,
      date_order: '2026-12-04T17:41:22Z',
    });
    expect(order).not.toHaveProperty('picking_ids');
    expect(order.lines).toEqual([
      expect.objectContaining({ product_qty: 10, uom: { id: 1, name: 'Units' } }),
    ]);
    expect(order.receipts).toEqual([
      expect.objectContaining({ id: 3, partner_id: { id: 8, name: 'Acme' } }),
    ]);
    expect(calls('purchase.order.line', 'search_read')[0].body).toMatchObject({
      domain: [
        ['order_id', '=', 1],
        ['display_type', '=', false],
      ],
      order: 'sequence, id',
    });
  });

  it('create a request for quotation with its lines, sending only the values given', async () => {
    fakePurchaseOrder({ value: 'draft' });

    const order = await run(CreateOdooPurchaseOrder, {
      partner_id: 8,
      partner_ref: 'VQ-1',
      lines: [
        { product_id: 1, quantity: 10, price_unit: 7.5, date_planned: '2026-12-10T08:00:00Z' },
        { product_id: 2, quantity: 1, description: 'Gadget, blue' },
      ],
    });

    expect(order.state).toBe('draft');
    expect(calls('purchase.order', 'create')[0].body).toEqual({
      vals_list: [
        {
          partner_id: 8,
          partner_ref: 'VQ-1',
          order_line: [
            [
              0,
              0,
              {
                product_id: 1,
                product_qty: 10,
                price_unit: 7.5,
                date_planned: '2026-12-10 08:00:00',
              },
            ],
            [0, 0, { product_id: 2, product_qty: 1, name: 'Gadget, blue' }],
          ],
        },
      ],
    });
    expect(calls('purchase.order', 'button_confirm')).toEqual([]);
  });

  it('create and confirm a purchase order', async () => {
    fakePurchaseOrder({ value: 'draft' });

    const order = await run(CreateOdooPurchaseOrder, {
      partner_id: 8,
      lines: [{ product_id: 1, quantity: 10 }],
      confirm: true,
    });

    expect(order.state).toBe('purchase');
    expect(order.receipts).toHaveLength(1);
    expect(calls('purchase.order', 'button_confirm')[0].body).toEqual({ ids: [1] });
  });

  it('give the ID of the request for quotation that was created when it cannot be confirmed', async () => {
    fakePurchaseOrder({ value: 'draft' });
    on('purchase.order', 'button_confirm', () => {
      throw new FakeOdooError(422, 'The vendor is blocked.');
    });

    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        confirm: true,
      })
    ).rejects.toThrow(
      /^Failed to create the purchase order: the request for quotation was created with ID 1, but could not be confirmed: .*The vendor is blocked\.$/
    );
  });

  it.each([
    [{ partner_id: 8, lines: [] }, 'the "lines" option must list at least one product to buy'],
    [{ partner_id: 8 }, 'the "lines" option must list at least one product to buy'],
    [
      { partner_id: 8, lines: [{ product_id: 1, quantity: 0 }] },
      'the "lines[0].quantity" option must be a number greater than zero',
    ],
    [
      { partner_id: 8, lines: [{ product_id: 1, quantity: 1, price_unit: -2 }] },
      'the "lines[0].price_unit" option must be a number of zero or more',
    ],
    [
      { lines: [{ product_id: 1, quantity: 1 }] },
      'the "partner_id" option must be the ID of an Odoo record',
    ],
  ])('refuse the options %j without a request', async (opts, message) => {
    await expect(run(CreateOdooPurchaseOrder, opts)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('confirm a request for quotation, and refuse an order that is not one', async () => {
    const state = { value: 'sent' };
    fakePurchaseOrder(state);

    await expect(run(ConfirmOdooPurchaseOrder, { purchase_order_id: 1 })).resolves.toMatchObject({
      state: 'purchase',
    });
    await expect(run(ConfirmOdooPurchaseOrder, { purchase_order_id: 1 })).rejects.toThrow(
      'Failed to confirm the purchase order: purchase order P00001 cannot be confirmed: it is in state ' +
        '"purchase", not a request for quotation'
    );
    expect(calls('purchase.order', 'button_confirm')).toHaveLength(1);
  });

  it('list purchase orders with the conditions of their options, without their receipts', async () => {
    fakePurchaseOrder({ value: 'purchase' });

    const orders = await run(ListOdooPurchaseOrders, {
      state: 'purchase',
      partner_id: 8,
      receipt_status: 'pending',
      reference: 'VQ',
      ordered_to: '2026-12-31T00:00:00Z',
    });

    expect(orders).toEqual([expect.not.objectContaining({ picking_ids: expect.anything() })]);
    expect(calls('purchase.order', 'search_read')[0].body).toMatchObject({
      domain: [
        ['state', '=', 'purchase'],
        ['partner_id', '=', 8],
        ['receipt_status', '=', 'pending'],
        '|',
        '|',
        ['name', 'ilike', 'VQ'],
        ['partner_ref', 'ilike', 'VQ'],
        ['origin', 'ilike', 'VQ'],
        ['date_order', '<=', '2026-12-31 00:00:00'],
      ],
      limit: 50,
      order: 'date_order desc, id desc',
    });
  });
});

describe('the sales order actions', () => {
  const fakeSaleOrder = (state: { value: string }) => {
    fields('sale.order', {
      ...ORDER_FIELDS,
      client_order_ref: 'char',
      commitment_date: 'datetime',
    });
    fields('sale.order.line', {
      id: 'integer',
      product_uom_qty: 'float',
      product_uom_id: 'many2one',
    });
    fields('stock.picking', TRANSFER_FIELDS);
    on('sale.order', 'search_read', () => [
      { id: 2, name: 'S00002', state: state.value, picking_ids: state.value === 'sale' ? [5] : [] },
    ]);
    on('sale.order.line', 'search_read', () => [
      { id: 1, product_uom_qty: 3, product_uom_id: [1, 'Units'] },
    ]);
    on('stock.picking', 'read', (body) =>
      body.ids.map((id: number) => transfer({ id, picking_type_code: 'outgoing' }))
    );
    on('sale.order', 'create', () => [2]);
    on('sale.order', 'action_confirm', () => {
      state.value = 'sale';
      return true;
    });
  };

  it('create and confirm a sales order with its deliveries', async () => {
    fakeSaleOrder({ value: 'draft' });

    const order = await run(CreateOdooSaleOrder, {
      partner_id: 9,
      client_order_ref: 'CPO-1',
      commitment_date: '2026-12-20T12:00:00Z',
      lines: [{ product_id: 1, quantity: 3, price_unit: 25, discount: 10 }],
      confirm: true,
    });

    expect(calls('sale.order', 'create')[0].body).toEqual({
      vals_list: [
        {
          partner_id: 9,
          client_order_ref: 'CPO-1',
          commitment_date: '2026-12-20 12:00:00',
          order_line: [[0, 0, { product_id: 1, product_uom_qty: 3, price_unit: 25, discount: 10 }]],
        },
      ],
    });
    expect(order.state).toBe('sale');
    expect(order.lines).toEqual([{ id: 1, product_uom_qty: 3, uom: { id: 1, name: 'Units' } }]);
    expect(order.deliveries).toEqual([
      expect.objectContaining({ id: 5, picking_type_code: 'outgoing' }),
    ]);
  });

  it.each([-1, 101, '10'])('refuse the discount %j', async (discount) => {
    await expect(
      run(CreateOdooSaleOrder, { partner_id: 9, lines: [{ product_id: 1, quantity: 1, discount }] })
    ).rejects.toThrow(/the "lines\[0\].discount" option must be a percentage from 0 to 100/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuse to confirm an order that is not a quotation', async () => {
    fakeSaleOrder({ value: 'cancel' });

    await expect(run(ConfirmOdooSaleOrder, { sale_order_id: 2 })).rejects.toThrow(
      'sales order S00002 cannot be confirmed: it is in state "cancel", not a quotation'
    );
    expect(calls('sale.order', 'action_confirm')).toEqual([]);
  });

  it('list sales orders by delivery status and reference', async () => {
    fakeSaleOrder({ value: 'sale' });

    await run(ListOdooSaleOrders, { delivery_status: 'partial', reference: 'CPO' });

    expect(calls('sale.order', 'search_read')[0].body.domain).toEqual([
      ['delivery_status', '=', 'partial'],
      '|',
      '|',
      ['name', 'ilike', 'CPO'],
      ['client_order_ref', 'ilike', 'CPO'],
      ['origin', 'ilike', 'CPO'],
    ]);
  });
});

// --- warehouse, picking type, and company routing on order creation (qore#8617) ---

describe('warehouse and company routing on sales and purchase orders', () => {
  const WAREHOUSE_FIELDS = {
    id: 'integer',
    name: 'char',
    code: 'char',
    company_id: 'many2one',
    in_type_id: 'many2one',
  };
  const PICKING_TYPE_FIELDS = {
    id: 'integer',
    name: 'char',
    code: 'selection',
    sequence_code: 'char',
    warehouse_id: 'many2one',
    company_id: 'many2one',
  };
  const COMPANY_FIELDS = {
    id: 'integer',
    name: 'char',
  };

  const setupRoutingWorld = () => {
    const warehouses = [
      {
        id: 11,
        name: 'Chicago DC',
        code: 'CHI',
        company_id: [3, 'Qorus E2E - Order Routing'],
        in_type_id: [101, 'Chicago DC: Receipts'],
      },
      {
        id: 12,
        name: 'Reno DC',
        code: 'RNO',
        company_id: [3, 'Qorus E2E - Order Routing'],
        in_type_id: [102, 'Reno DC: Receipts'],
      },
      {
        id: 21,
        name: 'Other Co Warehouse',
        code: 'OTH',
        company_id: [1, 'Other Company'],
        in_type_id: [201, 'Other Co: Receipts'],
      },
    ];
    const pickingTypes = [
      {
        id: 101,
        name: 'Receipts',
        code: 'incoming',
        sequence_code: 'IN',
        warehouse_id: [11, 'Chicago DC'],
        company_id: [3, 'Qorus E2E - Order Routing'],
      },
      {
        id: 102,
        name: 'Receipts',
        code: 'incoming',
        sequence_code: 'IN',
        warehouse_id: [12, 'Reno DC'],
        company_id: [3, 'Qorus E2E - Order Routing'],
      },
      {
        id: 103,
        name: 'Delivery Orders',
        code: 'outgoing',
        sequence_code: 'OUT',
        warehouse_id: [11, 'Chicago DC'],
        company_id: [3, 'Qorus E2E - Order Routing'],
      },
      {
        id: 201,
        name: 'Receipts',
        code: 'incoming',
        sequence_code: 'IN',
        warehouse_id: [21, 'Other Co Warehouse'],
        company_id: [1, 'Other Company'],
      },
    ];
    const companies = [
      { id: 1, name: 'Other Company' },
      { id: 3, name: 'Qorus E2E - Order Routing' },
    ];

    fields('stock.warehouse', WAREHOUSE_FIELDS);
    fields('stock.picking.type', PICKING_TYPE_FIELDS);
    fields('res.company', COMPANY_FIELDS);
    fields('sale.order', { ...ORDER_FIELDS, warehouse_id: 'many2one', company_id: 'many2one' });
    fields('sale.order.line', ORDER_LINE_FIELDS);
    fields('purchase.order', {
      ...ORDER_FIELDS,
      picking_type_id: 'many2one',
      company_id: 'many2one',
    });
    fields('purchase.order.line', ORDER_LINE_FIELDS);
    fields('stock.picking', TRANSFER_FIELDS);

    // SQL LIKE semantics for `=ilike` (%, _, with \ escape) so wildcard tests exercise real server matching
    const matchIlike = (value: unknown, pattern: unknown): boolean => {
      if (typeof value !== 'string') return false;
      const p = String(pattern);
      let re = '^';
      for (let i = 0; i < p.length; i++) {
        const ch = p[i];
        if (ch === '\\' && i + 1 < p.length) {
          re += p[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        } else if (ch === '%') {
          re += '.*';
        } else if (ch === '_') {
          re += '.';
        } else {
          re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
      }
      re += '$';
      return new RegExp(re, 'i').test(value);
    };

    const matchSimpleDomain = (rows: any[], domain: any[]): any[] =>
      rows.filter((row) => {
        const evalLeaf = ([f, op, v]: [string, string, any]) => {
          const rv = Array.isArray(row[f]) ? row[f][0] : row[f];
          if (op === '=') return rv === v;
          if (op === '!=') return rv !== v;
          if (op === '=ilike') return matchIlike(rv, v);
          return true;
        };
        for (let i = 0; i < domain.length; i++) {
          const item = domain[i];
          if (item === '|') {
            const left = domain[i + 1];
            const right = domain[i + 2];
            i += 2;
            if (!evalLeaf(left) && !evalLeaf(right)) return false;
          } else if (Array.isArray(item)) {
            if (!evalLeaf(item as [string, string, any])) return false;
          }
        }
        return true;
      });

    on('stock.warehouse', 'search_read', (body) => matchSimpleDomain(warehouses, body.domain ?? []));
    on('stock.picking.type', 'search_read', (body) =>
      matchSimpleDomain(pickingTypes, body.domain ?? [])
    );
    on('res.company', 'search_read', (body) => matchSimpleDomain(companies, body.domain ?? []));
    const strictDefaultGet = (body: any) => {
      if ('fields_list' in body || !Array.isArray(body.fields)) {
        throw new FakeOdooError(
          422,
          "BaseModel.default_get() got an unexpected keyword argument 'fields_list'",
          'builtins.TypeError'
        );
      }
      return { company_id: 3 };
    };
    on('sale.order', 'default_get', strictDefaultGet);
    on('purchase.order', 'default_get', strictDefaultGet);

    let createdSaleValues: any;
    on('sale.order', 'create', (body) => {
      createdSaleValues = body.vals_list[0];
      return [50];
    });
    on('sale.order', 'search_read', () => {
      const wh = warehouses.find((w) => w.id === (createdSaleValues?.warehouse_id ?? 11))!;
      const co = companies.find((c) => c.id === (createdSaleValues?.company_id ?? 3))!;
      return [
        {
          id: 50,
          name: 'S00050',
          state: 'draft',
          partner_id: [9, 'Buyer'],
          warehouse_id: [wh.id, wh.name],
          company_id: [co.id, co.name],
          picking_ids: [],
        },
      ];
    });
    on('sale.order.line', 'search_read', () => []);

    let createdPurchaseValues: any;
    on('purchase.order', 'create', (body) => {
      createdPurchaseValues = body.vals_list[0];
      return [60];
    });
    on('purchase.order', 'search_read', () => {
      const pt = pickingTypes.find((p) => p.id === (createdPurchaseValues?.picking_type_id ?? 101))!;
      const co = companies.find((c) => c.id === (createdPurchaseValues?.company_id ?? 3))!;
      return [
        {
          id: 60,
          name: 'P00060',
          state: 'draft',
          partner_id: [8, 'Acme'],
          picking_type_id: [pt.id, `${pt.warehouse_id[1]}: ${pt.name}`],
          company_id: [co.id, co.name],
          picking_ids: [],
        },
      ];
    });
    on('purchase.order.line', 'search_read', () => []);

    return { warehouses, pickingTypes, companies };
  };

  it('discovers accessible warehouses and receipt picking types, filtered by company_id when selected', async () => {
    setupRoutingWorld();

    const allWh = await getOdooWarehouseAllowedValues(context);
    expect(allWh).toEqual([
      { value: 11, display_name: 'Chicago DC (CHI)', desc: 'Code: CHI\nCompany: Qorus E2E - Order Routing' },
      { value: 12, display_name: 'Reno DC (RNO)', desc: 'Code: RNO\nCompany: Qorus E2E - Order Routing' },
      { value: 21, display_name: 'Other Co Warehouse (OTH)', desc: 'Code: OTH\nCompany: Other Company' },
    ]);

    const co3Wh = await getOdooWarehouseAllowedValues({ ...context, opts: { company_id: 3 } });
    expect(co3Wh.map((w) => w.value)).toEqual([11, 12]);

    const co3Receipts = await getOdooReceiptPickingTypeAllowedValues({
      ...context,
      opts: { company_id: 3 },
    });
    expect(co3Receipts).toEqual([
      {
        value: 101,
        display_name: 'Chicago DC: Receipts',
        desc: 'Code: IN\nWarehouse: Chicago DC\nCompany: Qorus E2E - Order Routing',
      },
      {
        value: 102,
        display_name: 'Reno DC: Receipts',
        desc: 'Code: IN\nWarehouse: Reno DC\nCompany: Qorus E2E - Order Routing',
      },
    ]);
  });

  it('selects either warehouse by ID, code, or name and optional company_id on create_sale_order', async () => {
    setupRoutingWorld();

    const byId = await run(CreateOdooSaleOrder, {
      partner_id: 9,
      lines: [{ product_id: 1, quantity: 2 }],
      warehouse_id: 11,
      company_id: 3,
    });
    expect(calls('sale.order', 'create')[0].body.vals_list[0]).toMatchObject({
      warehouse_id: 11,
      company_id: 3,
    });
    expect(byId.warehouse_id).toEqual({ id: 11, name: 'Chicago DC' });
    expect(byId.company_id).toEqual({ id: 3, name: 'Qorus E2E - Order Routing' });

    const byCode = await run(CreateOdooSaleOrder, {
      partner_id: 9,
      lines: [{ product_id: 1, quantity: 2 }],
      warehouse_id: 'rno',
    });
    expect(calls('sale.order', 'create')[1].body.vals_list[0]).toMatchObject({
      warehouse_id: 12,
    });
    expect(calls('sale.order', 'create')[1].body.vals_list[0]).not.toHaveProperty('company_id');
    expect(byCode.warehouse_id).toEqual({ id: 12, name: 'Reno DC' });

    const byName = await run(CreateOdooSaleOrder, {
      partner_id: 9,
      lines: [{ product_id: 1, quantity: 2 }],
      warehouse_id: 'Reno DC',
    });
    expect(byName.warehouse_id).toEqual({ id: 12, name: 'Reno DC' });
  });

  it('rejects invalid, missing, ambiguous, or cross-company warehouse_id and company_id on create_sale_order', async () => {
    const { warehouses } = setupRoutingWorld();

    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 999,
      })
    ).rejects.toThrow(/the "warehouse_id" option refers to warehouse ID 999.*does not exist/);

    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 'NOPE',
      })
    ).rejects.toThrow(/the "warehouse_id" option did not match any accessible Odoo warehouse/);

    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 21,
      })
    ).rejects.toThrow(/the "warehouse_id" option refers to warehouse "Other Co Warehouse".*Other Company/);

    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 999,
      })
    ).rejects.toThrow(/the "company_id" option refers to company ID 999.*does not exist/);

    // Ambiguous name within the same company
    warehouses.push({
      id: 22,
      name: 'Reno DC',
      code: 'RNO2',
      company_id: [3, 'Qorus E2E - Order Routing'],
      in_type_id: [202, 'Reno DC: Receipts'],
    });
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 'Reno DC',
      })
    ).rejects.toThrow(/the "warehouse_id" option \("Reno DC"\) matched multiple Odoo warehouses/);

    // Disambiguated when short code is provided
    const disambiguated = await run(CreateOdooSaleOrder, {
      partner_id: 9,
      lines: [{ product_id: 1, quantity: 1 }],
      company_id: 3,
      warehouse_id: 'RNO',
    });
    expect(disambiguated.warehouse_id).toEqual({ id: 12, name: 'Reno DC' });

    // Server-side Odoo incompatible-companies error mapped to warehouse_id
    on('sale.order', 'create', () => {
      throw new FakeOdooError(
        422,
        'Incompatible companies on records: sale.order belongs to company 3 and warehouse_id belongs to company 1.',
        'odoo.exceptions.ValidationError'
      );
    });
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 11,
      })
    ).rejects.toThrow(/invalid "warehouse_id" option:.*Incompatible companies on records/);
  });

  it('selects receiving warehouse or picking_type_id and company_id on create_purchase_order and rejects mismatches', async () => {
    setupRoutingWorld();

    // By warehouse code -> maps to in_type_id 102
    const poByWh = await run(CreateOdooPurchaseOrder, {
      partner_id: 8,
      lines: [{ product_id: 1, quantity: 5 }],
      warehouse_id: 'RNO',
      company_id: 3,
    });
    expect(calls('purchase.order', 'create')[0].body.vals_list[0]).toMatchObject({
      picking_type_id: 102,
      company_id: 3,
    });
    expect(poByWh.picking_type_id).toEqual({ id: 102, name: 'Reno DC: Receipts' });
    expect(poByWh.company_id).toEqual({ id: 3, name: 'Qorus E2E - Order Routing' });

    // By explicit picking_type_id
    const poByPt = await run(CreateOdooPurchaseOrder, {
      partner_id: 8,
      lines: [{ product_id: 1, quantity: 5 }],
      picking_type_id: 101,
    });
    expect(calls('purchase.order', 'create')[1].body.vals_list[0]).toMatchObject({
      picking_type_id: 101,
    });
    expect(poByPt.picking_type_id).toEqual({ id: 101, name: 'Chicago DC: Receipts' });

    // Non-incoming picking_type_id rejected
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 5 }],
        picking_type_id: 103,
      })
    ).rejects.toThrow(/the "picking_type_id" option.*of type "outgoing"; purchase orders require an incoming/);

    // Conflicting warehouse_id + picking_type_id rejected
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 5 }],
        warehouse_id: 11,
        picking_type_id: 102,
      })
    ).rejects.toThrow(/the "picking_type_id" option \(ID 102\) belongs to a different warehouse than "warehouse_id"/);

    // Cross-company picking_type_id rejected
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 5 }],
        company_id: 3,
        picking_type_id: 201,
      })
    ).rejects.toThrow(/the "picking_type_id" option.*Other Company.*selected company \(ID 3\)/);

    // Matching warehouse_id + picking_type_id succeeds and passes context: { company_id: 3 }
    const poMatched = await run(CreateOdooPurchaseOrder, {
      partner_id: 8,
      lines: [{ product_id: 1, quantity: 5 }],
      company_id: 3,
      warehouse_id: 11,
      picking_type_id: 101,
    });
    expect(poMatched.picking_type_id).toEqual({ id: 101, name: 'Chicago DC: Receipts' });
    expect(calls('purchase.order', 'create').at(-1)?.body.context).toEqual({ company_id: 3 });

    // company_id alone passes context: { company_id: 3 } so Odoo _default_picking_type uses that company
    await run(CreateOdooPurchaseOrder, {
      partner_id: 8,
      lines: [{ product_id: 1, quantity: 5 }],
      company_id: 3,
    });
    expect(calls('purchase.order', 'create').at(-1)?.body).toMatchObject({
      vals_list: [expect.objectContaining({ company_id: 3 })],
      context: { company_id: 3 },
    });
  });

  it('handles edge cases: numeric string IDs, invalid values, SQL wildcards, unbound picking_type_id, missing in_type_id, and error mapping', async () => {
    const { warehouses, pickingTypes } = setupRoutingWorld();

    // Numeric string warehouse_id
    const byNumStr = await run(CreateOdooSaleOrder, {
      partner_id: 9,
      lines: [{ product_id: 1, quantity: 1 }],
      warehouse_id: '12',
    });
    expect(byNumStr.warehouse_id).toEqual({ id: 12, name: 'Reno DC' });

    // Invalid types/values rejected without calling sale.order create
    for (const bad of [0, -1, '', '   ', true]) {
      await expect(
        run(CreateOdooSaleOrder, {
          partner_id: 9,
          lines: [{ product_id: 1, quantity: 1 }],
          warehouse_id: bad,
        })
      ).rejects.toThrow(/the "warehouse_id" option must be a warehouse ID/);
    }

    // SQL wildcard characters (% or _) do not match arbitrary warehouses
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: '%',
      })
    ).rejects.toThrow(/the "warehouse_id" option did not match any accessible Odoo warehouse/);

    // Cross-company warehouse by code
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 'OTH',
      })
    ).rejects.toThrow(/the "warehouse_id" option \("OTH"\).*Other Company.*selected company \(ID 3\)/);

    // Unbound picking_type_id (warehouse_id: false) conflicts with warehouse_id
    pickingTypes.push({
      id: 109,
      name: 'Dropship',
      code: 'incoming',
      sequence_code: 'DS',
      warehouse_id: false as any,
      company_id: [3, 'Qorus E2E - Order Routing'],
    });
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 11,
        picking_type_id: 109,
      })
    ).rejects.toThrow(/the "picking_type_id" option \(ID 109\) is not bound to any warehouse and conflicts with "warehouse_id"/);

    // Warehouse missing in_type_id rejected on purchase order
    warehouses.push({
      id: 15,
      name: 'No Receipt WH',
      code: 'NRW',
      company_id: [3, 'Qorus E2E - Order Routing'],
      in_type_id: false as any,
    });
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 'NRW',
      })
    ).rejects.toThrow(/the "warehouse_id" option.*no incoming receipt operation type \(in_type_id\)/);

    // Error mapping: real Odoo 19 _check_company partner mismatch is NOT misattributed (m2)
    on('sale.order', 'create', () => {
      throw new FakeOdooError(
        422,
        "Incompatible companies on records:\n- 'SO001' belongs to company 'Qorus E2E - Order Routing' and 'Customer' (partner_id: 'Acme Corp') belongs to another company.",
        'odoo.exceptions.ValidationError'
      );
    });
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 11,
      })
    ).rejects.toThrow(/Incompatible companies on records:[\s\S]*\(partner_id: 'Acme Corp'\)/);
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 11,
      })
    ).rejects.not.toThrow(/invalid "(company_id|warehouse_id)" option/);

    // Error mapping: real Odoo 19 _check_company warehouse mismatch `(warehouse_id: '...')`
    on('sale.order', 'create', () => {
      throw new FakeOdooError(
        422,
        "Incompatible companies on records:\n- 'SO001' belongs to company 'Qorus E2E - Order Routing' and 'Warehouse' (warehouse_id: 'Other Warehouse') belongs to another company.",
        'odoo.exceptions.ValidationError'
      );
    });
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 11,
      })
    ).rejects.toThrow(/invalid "warehouse_id" option:[\s\S]*\(warehouse_id: 'Other Warehouse'\)/);

    // Error mapping: real Odoo 19 company_id access / validation errors map to company_id
    on('sale.order', 'create', () => {
      throw new FakeOdooError(
        422,
        "Incompatible companies on records:\n- 'SO001' belongs to company 'Other Company' and 'Company' (company_id: 'Qorus E2E - Order Routing') belongs to another company.",
        'odoo.exceptions.ValidationError'
      );
    });
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 11,
      })
    ).rejects.toThrow(/invalid "company_id" option:[\s\S]*\(company_id: 'Qorus E2E - Order Routing'\)/);

    on('sale.order', 'create', () => {
      throw new FakeOdooError(
        403,
        'Access to unauthorized or invalid companies.',
        'odoo.exceptions.AccessError'
      );
    });
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        company_id: 3,
        warehouse_id: 11,
      })
    ).rejects.toThrow(/invalid "company_id" option:.*Access to unauthorized or invalid companies/);

    // Error mapping: real Odoo 19 _check_company picking_type_id mismatch `(picking_type_id: '...')`
    on('purchase.order', 'create', () => {
      throw new FakeOdooError(
        422,
        "Incompatible companies on records:\n- 'PO001' belongs to company 'Qorus E2E - Order Routing' and 'Deliver To' (picking_type_id: 'Other WH: Receipts') belongs to another company.",
        'odoo.exceptions.ValidationError'
      );
    });
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        picking_type_id: 101,
      })
    ).rejects.toThrow(/invalid "picking_type_id" option:[\s\S]*\(picking_type_id: 'Other WH: Receipts'\)/);

    // Nonexistent or inaccessible picking_type_id rejected cleanly (m5)
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        picking_type_id: 999999,
      })
    ).rejects.toThrow(/the "picking_type_id" option refers to operation type ID 999999, which does not exist/);
  });

  it('rejects cross-company warehouse and picking_type_id against default company when company_id is omitted (M1)', async () => {
    setupRoutingWorld();

    // Sale order: non-default company warehouse by ID and by code rejected without calling sale.order create
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 21,
      })
    ).rejects.toThrow(/the "warehouse_id" option.*Other Company.*default company \(ID 3\).*specify "company_id"/);

    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 'OTH',
      })
    ).rejects.toThrow(/the "warehouse_id" option \("OTH"\).*Other Company.*default company \(ID 3\).*specify "company_id"/);

    // Purchase order: non-default company warehouse (by ID and code) and picking_type_id rejected without calling purchase.order create
    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 21,
      })
    ).rejects.toThrow(/the "warehouse_id" option.*Other Company.*default company \(ID 3\).*specify "company_id"/);

    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 'OTH',
      })
    ).rejects.toThrow(/the "warehouse_id" option \("OTH"\).*Other Company.*default company \(ID 3\).*specify "company_id"/);

    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        picking_type_id: 201,
      })
    ).rejects.toThrow(/the "picking_type_id" option.*Other Company.*default company \(ID 3\).*specify "company_id"/);

    expect(calls('sale.order', 'create')).toHaveLength(0);
    expect(calls('purchase.order', 'create')).toHaveLength(0);
  });

  it('fails closed when default_get returns no company_id and company_id option is omitted', async () => {
    setupRoutingWorld();
    on('sale.order', 'default_get', () => ({}));
    on('purchase.order', 'default_get', () => ({ company_id: false }));

    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: 21,
      })
    ).rejects.toThrow(/could not determine the default company for "sale\.order".*specify the "company_id" option/);

    await expect(
      run(CreateOdooPurchaseOrder, {
        partner_id: 8,
        lines: [{ product_id: 1, quantity: 1 }],
        picking_type_id: 201,
      })
    ).rejects.toThrow(/could not determine the default company for "purchase\.order".*specify the "company_id" option/);

    expect(calls('sale.order', 'create')).toHaveLength(0);
    expect(calls('purchase.order', 'create')).toHaveLength(0);
  });

  it('escapes SQL LIKE wildcards in =ilike domain and enforces JS exact-match defense-in-depth (m1 / kills R3)', async () => {
    const { warehouses } = setupRoutingWorld();
    expect(escapeOdooLikeValue('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');

    // Verify resolveOdooWarehouse sends escaped %, _, and \ in the =ilike domain
    warehouses.push({
      id: 16,
      name: 'WH_50%\\A',
      code: 'WH_50%\\A',
      company_id: [3, 'Qorus E2E - Order Routing'],
      in_type_id: [101, 'WH A: Receipts'],
    });
    await run(CreateOdooSaleOrder, {
      partner_id: 9,
      lines: [{ product_id: 1, quantity: 1 }],
      warehouse_id: 'WH_50%\\A',
    });
    const whDomains = calls('stock.warehouse', 'search_read').map((c) => c.body.domain);
    expect(whDomains).toContainEqual([
      ['company_id', '=', 3],
      '|',
      ['code', '=ilike', 'WH\\_50\\%\\\\A'],
      ['name', '=ilike', 'WH\\_50\\%\\\\A'],
    ]);

    // Simulate a server that ignores LIKE escaping and returns non-exact rows for '%' (kills R3 if JS filter is dropped)
    const saleCreatesBefore = calls('sale.order', 'create').length;
    on('stock.warehouse', 'search_read', () => [warehouses[0]]);
    await expect(
      run(CreateOdooSaleOrder, {
        partner_id: 9,
        lines: [{ product_id: 1, quantity: 1 }],
        warehouse_id: '%',
      })
    ).rejects.toThrow(/the "warehouse_id" option did not match any accessible Odoo warehouse/);
    expect(calls('sale.order', 'create')).toHaveLength(saleCreatesBefore);
  });

  it('filters purchase warehouses by in_type_id and receipt picking types by warehouse_id (m6)', async () => {
    const { warehouses } = setupRoutingWorld();
    warehouses.push({
      id: 15,
      name: 'No Receipt WH',
      code: 'NRW',
      company_id: [3, 'Qorus E2E - Order Routing'],
      in_type_id: false as any,
    });

    const purchaseWh = await getOdooPurchaseWarehouseAllowedValues({ ...context, opts: { company_id: 3 } });
    expect(purchaseWh.map((w) => w.value)).toEqual([11, 12]);

    const wh12Receipts = await getOdooReceiptPickingTypeAllowedValues({
      ...context,
      opts: { company_id: 3, warehouse_id: 12 },
    });
    expect(wh12Receipts.map((pt) => pt.value)).toEqual([102]);
  });
});

// --- stock and products ---

describe('the stock and product actions', () => {
  it('get the stock on hand in the internal locations, with or without the sublocations', async () => {
    fields('stock.quant', {
      id: 'integer',
      product_id: 'many2one',
      location_id: 'many2one',
      quantity: 'float',
      product_uom_id: 'many2one',
    });
    on('stock.quant', 'search_read', () => [
      {
        id: 1,
        product_id: [1, 'Widget'],
        location_id: [5, 'WH/Stock'],
        quantity: 6,
        product_uom_id: [1, 'Units'],
      },
    ]);

    await expect(run(GetOdooStockOnHand, { product_id: 1, location_id: 5 })).resolves.toEqual([
      {
        id: 1,
        product_id: { id: 1, name: 'Widget' },
        location_id: { id: 5, name: 'WH/Stock' },
        quantity: 6,
        uom: { id: 1, name: 'Units' },
      },
    ]);
    await run(GetOdooStockOnHand, { location_id: 5, include_sublocations: false });

    expect(calls('stock.quant', 'search_read').map((call) => call.body.domain)).toEqual([
      [
        ['location_id.usage', '=', 'internal'],
        ['product_id', '=', 1],
        ['location_id', 'child_of', 5],
      ],
      [
        ['location_id.usage', '=', 'internal'],
        ['location_id', '=', 5],
      ],
    ]);
  });

  it('list products by name, reference or barcode, and by kind', async () => {
    fields('product.product', { id: 'integer', name: 'char', type: 'selection' });
    on('product.product', 'search_read', () => []);

    await run(ListOdooProducts, { search: 'WA', kind: 'goods', include_archived: true });
    await run(ListOdooProducts, { kind: 'service' });

    expect(calls('product.product', 'search_read').map((call) => call.body.domain)).toEqual([
      [
        '|',
        '|',
        ['name', 'ilike', 'WA'],
        ['default_code', 'ilike', 'WA'],
        ['barcode', 'ilike', 'WA'],
        ['type', 'in', ['consu', 'product']],
        ['active', 'in', [true, false]],
      ],
      [['type', '=', 'service']],
    ]);
  });

  it.each([
    [
      'Odoo 18 and later',
      { id: 'integer', name: 'char', type: 'selection', is_storable: 'boolean' },
      { type: 'consu', is_storable: true },
    ],
    ['Odoo 17', { id: 'integer', name: 'char', type: 'selection' }, { type: 'product' }],
  ])('create goods that track their inventory in %s', async (_version, types, values) => {
    fields('product.product', types);
    on('product.product', 'create', () => [21]);
    on('product.product', 'search_read', () => [{ id: 21, name: 'Widget', type: values.type }]);

    await expect(
      run(CreateOdooProduct, { name: ' Widget ', default_code: 'WA-1', list_price: 20 })
    ).resolves.toEqual({ id: 21, name: 'Widget', type: values.type });
    expect(calls('product.product', 'create')[0].body).toEqual({
      vals_list: [
        {
          name: 'Widget',
          ...values,
          default_code: 'WA-1',
          list_price: 20,
          sale_ok: true,
          purchase_ok: true,
        },
      ],
    });
  });

  it('create a service, which does not track its inventory', async () => {
    fields('product.product', { id: 'integer', type: 'selection', is_storable: 'boolean' });
    on('product.product', 'create', () => [22]);
    on('product.product', 'search_read', () => [{ id: 22 }]);

    await run(CreateOdooProduct, { name: 'Support', kind: 'service', purchase_ok: false });

    expect(calls('product.product', 'create')[0].body.vals_list[0]).toEqual({
      name: 'Support',
      type: 'service',
      sale_ok: true,
      purchase_ok: false,
    });
  });

  it.each([
    [{ name: '  ' }, 'the "name" option is required'],
    [{ name: 'X', kind: 'combo' }, 'the "kind" option must be "goods" or "service"; got "combo"'],
  ])('refuse a product with the options %j', async (opts, message) => {
    await expect(run(CreateOdooProduct, opts)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuse another kind of product to list', async () => {
    await expect(run(ListOdooProducts, { kind: 'combo' })).rejects.toThrow(
      'the "kind" option must be "goods" or "service"; got "combo"'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('report a product that does not exist', async () => {
    fields('product.product', { id: 'integer' });
    on('product.product', 'search_read', () => []);

    await expect(run(GetOdooProduct, { product_id: 404 })).rejects.toThrow(
      'Failed to get the product: there is no product with ID 404 in Odoo, or the user cannot see it'
    );
  });
});

// --- partners ---

describe('the partners by role', () => {
  const listCustomers = async (types: Record<string, string>) => {
    fields('res.partner', types);
    on('res.partner', 'search_read', () => []);
    await run(ListOdooPartners, { role: 'customer' });
    return calls('res.partner', 'search_read')[0].body.domain;
  };

  it('are the partners with a rank or with orders', async () => {
    expect(await listCustomers({ customer_rank: 'integer', sale_order_ids: 'one2many' })).toEqual([
      '|',
      ['customer_rank', '>', 0],
      ['sale_order_ids', '!=', false],
    ]);
  });

  it('are the partners with a rank, without the Sales app', async () => {
    expect(await listCustomers({ customer_rank: 'integer' })).toEqual([['customer_rank', '>', 0]]);
  });

  it('are the vendors with a rank or purchase order lines', async () => {
    fields('res.partner', {
      name: 'char',
      supplier_rank: 'integer',
      purchase_line_ids: 'one2many',
    });
    on('res.partner', 'search_read', () => []);
    await run(ListOdooPartners, {
      role: 'supplier',
      filter: [{ field: 'name', searchType: 'like', value: 'Acme' }],
    });
    expect(calls('res.partner', 'search_read')[0].body.domain).toEqual([
      ['name', 'like', 'Acme'],
      '|',
      ['supplier_rank', '>', 0],
      ['purchase_line_ids', '!=', false],
    ]);
  });

  it('need an app that knows the role', async () => {
    fields('res.partner', { name: 'char' });
    await expect(run(ListOdooPartners, { role: 'supplier' })).rejects.toThrow(
      'Failed to list partners: the "role" option needs the Invoicing or Purchase app in Odoo'
    );
  });

  it('refuse another role', async () => {
    fields('res.partner', { name: 'char' });
    await expect(run(ListOdooPartners, { role: 'employee' })).rejects.toThrow(
      'the "role" option must be "customer" or "supplier"; got "employee"'
    );
  });
});

// --- leads ---

describe('the lead actions', () => {
  it('refuse a field that the server does not have, as the CC email address that Odoo 20 removed', async () => {
    fields('crm.lead', {
      id: 'integer',
      name: 'char',
      active: 'boolean',
      type: 'selection',
      email_from: 'char',
    });
    on('crm.lead', 'create', () => [1]);

    await expect(
      run(CreateOdooLead, {
        name: 'Lead',
        contact_info: { email_from: 'a@example.com', email_cc: 'b@example.com' },
      })
    ).rejects.toThrow(
      'this Odoo server has no "email_cc" field of crm.lead (it depends on the version and the installed apps); ' +
        'leave the "contact_info.email_cc" option empty'
    );
    expect(calls('crm.lead', 'create')).toEqual([]);
  });

  it('write the fields that the server has', async () => {
    fields('crm.lead', {
      id: 'integer',
      name: 'char',
      active: 'boolean',
      email_from: 'char',
      email_cc: 'char',
    });
    on('crm.lead', 'write', () => true);
    on('crm.lead', 'read', () => [{ id: 1, name: 'Lead' }]);

    await run(UpdateOdooLead, { lead_id: 1, contact_info: { email_cc: 'b@example.com' } });

    expect(calls('crm.lead', 'write')[0].body).toEqual({
      ids: [1],
      vals: { active: true, email_cc: 'b@example.com' },
    });
  });
});

// --- lookups ---

describe('the lookups', () => {
  it('describe a partner as a company or a person, without the "company_type" field that Odoo 20 removed', async () => {
    fields('res.partner', { id: 'integer', name: 'char', email: 'char', is_company: 'boolean' });
    on('res.partner', 'search_read', () => [
      { id: 8, name: 'Acme', email: 'info@acme.example', is_company: true },
      { id: 9, name: 'Jane', email: false, is_company: false },
    ]);

    await expect(getOdooPartnerAllowedValues(context)).resolves.toEqual([
      { value: 8, display_name: 'Acme', desc: 'Email: info@acme.example\nType: company' },
      { value: 9, display_name: 'Jane', desc: 'Email: \nType: person' },
    ]);
    expect(calls('res.partner', 'search_read')[0].body.fields).toEqual([
      'id',
      'name',
      'email',
      'is_company',
    ]);
  });

  it('request only the fields that the server has, as Odoo 17, which has no "role" of a user', async () => {
    fields('res.users', { id: 'integer', display_name: 'char', email: 'char' });
    on('res.users', 'search_read', () => [
      { id: 2, display_name: 'Admin', email: 'admin@example.com' },
    ]);

    await expect(getOdooUserIdAllowedValues(context)).resolves.toEqual([
      { value: 2, display_name: 'Admin', desc: 'Email: admin@example.com' },
    ]);
    expect(calls('res.users', 'search_read')[0].body.fields).toEqual([
      'id',
      'display_name',
      'email',
    ]);
  });

  it('give the products by reference, with what identifies them', async () => {
    fields('product.product', {
      id: 'integer',
      display_name: 'char',
      default_code: 'char',
      barcode: 'char',
      type: 'selection',
    });
    on('product.product', 'search_read', () => [
      { id: 1, display_name: '[WA-1] Widget', default_code: 'WA-1', barcode: false, type: 'consu' },
    ]);

    await expect(getOdooProductAllowedValues(context)).resolves.toEqual([
      { value: 1, display_name: '[WA-1] Widget', desc: 'Internal reference: WA-1\nType: consu' },
    ]);
    expect(calls('product.product', 'search_read')[0].body.order).toBe('default_code, name, id');
  });

  it('give the internal locations by their full name', async () => {
    fields('stock.location', { id: 'integer', complete_name: 'char', warehouse_id: 'many2one' });
    on('stock.location', 'search_read', () => [
      { id: 5, complete_name: 'WH/Stock', warehouse_id: [1, 'WH'] },
    ]);

    await expect(getOdooLocationAllowedValues(context)).resolves.toEqual([
      { value: 5, display_name: 'WH/Stock', desc: 'Warehouse: WH' },
    ]);
    expect(calls('stock.location', 'search_read')[0].body.domain).toEqual([
      ['usage', '=', 'internal'],
    ]);
  });

  it('give the most recent transfers and orders first', async () => {
    fields('stock.picking', {
      id: 'integer',
      name: 'char',
      state: 'selection',
      picking_type_code: 'selection',
      partner_id: 'many2one',
      origin: 'char',
    });
    fields('purchase.order', {
      id: 'integer',
      name: 'char',
      state: 'selection',
      partner_id: 'many2one',
      amount_total: 'monetary',
    });
    on('stock.picking', 'search_read', () => [
      {
        id: 3,
        name: 'WH/IN/00003',
        state: 'done',
        picking_type_code: 'incoming',
        partner_id: [8, 'Acme'],
        origin: 'P00001',
      },
    ]);
    on('purchase.order', 'search_read', () => [
      { id: 1, name: 'P00001', state: 'purchase', partner_id: [8, 'Acme'], amount_total: 75 },
    ]);

    await expect(getOdooTransferAllowedValues(context)).resolves.toEqual([
      {
        value: 3,
        display_name: 'WH/IN/00003',
        desc: 'Type: incoming\nStatus: done\nPartner: Acme\nSource document: P00001',
      },
    ]);
    await expect(getOdooPurchaseOrderAllowedValues(context)).resolves.toEqual([
      { value: 1, display_name: 'P00001', desc: 'Partner: Acme\nStatus: purchase\nTotal: 75' },
    ]);
    expect(
      requests
        .filter((request) => request.method === 'search_read')
        .map((request) => request.body.order)
    ).toEqual(['id desc', 'id desc']);
  });
});

// --- triggers ---

describe('the triggers', () => {
  it('poll the newest records for a new record, and the last changed for a change', async () => {
    fields('purchase.order', ORDER_FIELDS);
    on('purchase.order', 'search_read', () => [
      { id: 1, name: 'P00001', picking_ids: [3], write_date: '2026-12-04 17:41:22' },
    ]);

    const records = await fetchLatestOdooRecords({
      connection: context.conn_opts,
      model: 'purchase.order',
      fields: ['id', 'name', 'picking_ids', 'write_date'],
      domain: [['state', '=', 'purchase']],
      kind: 'updated',
      omit: ['picking_ids'],
    });
    await fetchLatestOdooRecords({
      connection: context.conn_opts,
      model: 'purchase.order',
      fields: ['id'],
      domain: [],
      kind: 'new',
    });

    expect(records).toEqual([{ id: 1, name: 'P00001', write_date: '2026-12-04T17:41:22Z' }]);
    expect(
      calls('purchase.order', 'search_read').map((call) => [call.body.order, call.body.limit])
    ).toEqual([
      ['write_date desc, id desc', 50],
      ['id desc', 50],
    ]);
    expect(calls('purchase.order', 'search_read')[0].body.domain).toEqual([
      ['state', '=', 'purchase'],
    ]);
  });

  it('report the error of a poll with the model', async () => {
    fields('sale.order', ORDER_FIELDS);
    on('sale.order', 'search_read', () => {
      throw new FakeOdooError(
        403,
        'You are not allowed to access sales orders.',
        'odoo.exceptions.AccessError'
      );
    });

    await expect(
      fetchLatestOdooRecords({
        connection: context.conn_opts,
        model: 'sale.order',
        fields: ['id'],
        domain: [],
        kind: 'new',
      })
    ).rejects.toThrow(
      /^Failed to fetch the latest records of sale\.order: .*AccessError: You are not allowed/
    );
  });

  it.each([
    [
      'new purchase order',
      NewOdooPurchaseOrder,
      { partner_id: 8 },
      'purchase.order',
      [['partner_id', '=', 8]],
    ],
    [
      'updated sales order',
      UpdatedOdooSaleOrder,
      { partner_id: 9 },
      'sale.order',
      [['partner_id', '=', 9]],
    ],
    [
      'new transfer',
      NewOdooTransfer,
      { transfer_type: 'outgoing' },
      'stock.picking',
      [['picking_type_code', '=', 'outgoing']],
    ],
  ])(
    'give the latest %s with the conditions of their options as an example',
    async (_name, trigger: any, opts, model, domain) => {
      fields(model, { ...ORDER_FIELDS, ...TRANSFER_FIELDS });
      on(model, 'search_read', () => [
        { id: 7, picking_ids: [1], write_date: '2026-12-04 17:41:22' },
      ]);

      await expect(trigger.get_example_event_data({ ...context, opts })).resolves.toEqual({
        id: 7,
        ...(model === 'stock.picking' ? { picking_ids: [1] } : {}),
        write_date: '2026-12-04T17:41:22Z',
      });
      expect(calls(model, 'search_read')[0].body.domain).toEqual(domain);
    }
  );

  it('take the status only for a change: a record that later enters a status is not new', () => {
    for (const trigger of [NewOdooPurchaseOrder, NewOdooSaleOrder, NewOdooTransfer] as any[]) {
      expect(Object.keys(trigger.options)).not.toContain('state');
    }
    for (const trigger of [
      UpdatedOdooPurchaseOrder,
      UpdatedOdooSaleOrder,
      UpdatedOdooTransfer,
    ] as any[]) {
      expect(Object.keys(trigger.options)).toContain('state');
    }
  });

  it('keep the code of an option error', async () => {
    const poll = fetchLatestOdooRecords({
      connection: { base_url: 'ftp://erp.example.com', api_key: 'secret' },
      model: 'sale.order',
      fields: ['id'],
      domain: [],
      kind: 'new',
    });

    await expect(poll).rejects.toBeInstanceOf(OdooOptionError);
    await expect(poll).rejects.toMatchObject({
      err: 'CONNECTION-OPTION-ERROR',
      option: 'base_url',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('give no example when there are no records', async () => {
    fields('stock.picking', TRANSFER_FIELDS);
    on('stock.picking', 'search_read', () => []);

    await expect(
      (NewOdooTransfer as any).get_example_event_data({ ...context, opts: {} } as any)
    ).resolves.toBeNull();
  });

  it('read the leads with the fields that the server has, with their dates in ISO 8601', async () => {
    fields('crm.lead', {
      id: 'integer',
      name: 'char',
      stage_id: 'many2one',
      write_date: 'datetime',
    });
    on('crm.lead', 'search_read', () => [
      { id: 1, name: 'Lead', stage_id: [2, 'Won'], write_date: '2026-12-04 17:41:22' },
    ]);

    await expect(
      fetchLatestOdooLeadsForTriggers({ ...context.conn_opts, type: 'updated_lead' })
    ).resolves.toEqual([
      { id: 1, name: 'Lead', stage_id: { id: 2, name: 'Won' }, write_date: '2026-12-04T17:41:22Z' },
    ]);
    const body = calls('crm.lead', 'search_read')[0].body;
    expect(body.fields).toEqual(['id', 'name', 'stage_id', 'write_date']);
    expect(body.order).toBe('write_date desc, id desc');
  });

  it('report each change of a lead, rather than each lead once', async () => {
    fields('crm.lead', { id: 'integer', name: 'char', write_date: 'datetime' });
    const writes = ['2026-12-04 10:00:00', '2026-12-04 10:00:00', '2026-12-04 11:00:00'];
    let poll = 0;
    on('crm.lead', 'search_read', () => [
      { id: 1, name: 'Lead', write_date: writes[Math.min(poll++, 2)] },
    ]);
    jest.useFakeTimers();
    const events: any[] = [];
    let stop = false;

    try {
      const done = (UpdatedOdooLead as any).event_function(
        { ...context, opts: {} },
        (event: any) => {
          events.push(event);
          stop = true;
        },
        () => stop
      );
      // the baseline, then a poll without a change and a poll with one, each after the polling interval
      await jest.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 4 && !stop; ++i) {
        await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
      }
      stop = true;
      await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
      await done;
    } finally {
      jest.useRealTimers();
    }

    expect(events).toEqual([
      expect.objectContaining({ id: 1, write_date: '2026-12-04T11:00:00Z' }),
    ]);
  });
});
