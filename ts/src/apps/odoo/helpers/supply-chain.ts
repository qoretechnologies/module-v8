// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreAppActionOption, TQoreResponseType } from '@qoretechnologies/ts-toolkit';
import { IOdooClient } from '../client';
import { OdooError } from '../constants';
import {
  getOdooDateTime,
  getOdooRecord,
  readOdooRecords,
  searchOdooRecords,
  TOdooFieldDefinitions,
  TOdooRecord,
} from './records';

/**
 * The fields that name the unit of measure of a line, a stock move or a quant, in the order that they are looked
 * for: Odoo has renamed them between versions (as `product_uom` of a stock move in Odoo 19, `uom_id` in 20)
 */
const ODOO_UOM_FIELDS = ['uom_id', 'product_uom_id', 'product_uom'] as const;

/**
 * Returns a record with its unit of measure as `uom`, whichever field the server names it with
 */
export const withOdooUom = <T extends TOdooRecord>(record: T): T & { uom: unknown } => {
  const result: Record<string, any> = { ...record };
  let uom: unknown = null;
  for (const field of ODOO_UOM_FIELDS) {
    if (field in result) {
      uom ??= result[field];
      delete result[field];
    }
  }
  result.uom = uom;
  return result as T & { uom: unknown };
};

// --- transfers (stock.picking) and their stock moves ---

export const ODOO_TRANSFER_FIELDS = [
  'id',
  'name',
  'state',
  'picking_type_code',
  'picking_type_id',
  'partner_id',
  'origin',
  'scheduled_date',
  'date_deadline',
  'date_done',
  'location_id',
  'location_dest_id',
  'backorder_id',
  'purchase_id',
  'sale_id',
  'user_id',
  'company_id',
  'note',
  'create_date',
  'write_date',
] as const;

export const ODOO_STOCK_MOVE_FIELDS = [
  'id',
  'product_id',
  'description_picking',
  'product_uom_qty',
  'quantity',
  'picked',
  ...ODOO_UOM_FIELDS,
  'state',
  'location_id',
  'location_dest_id',
] as const;

/** The kinds of transfers, as Odoo's operation types name them */
export const ODOO_TRANSFER_TYPES = [
  { value: 'incoming', display_name: 'Receipt' },
  { value: 'outgoing', display_name: 'Delivery' },
  { value: 'internal', display_name: 'Internal transfer' },
];

export const ODOO_TRANSFER_STATES = [
  { value: 'draft', display_name: 'Draft' },
  { value: 'waiting', display_name: 'Waiting another operation' },
  { value: 'confirmed', display_name: 'Waiting' },
  { value: 'assigned', display_name: 'Ready' },
  { value: 'done', display_name: 'Done' },
  { value: 'cancel', display_name: 'Cancelled' },
];

/** Returns transfers by ID, in the order of the IDs */
export const readOdooTransfers = async (client: IOdooClient, ids: number[]) =>
  readOdooRecords(client, 'stock.picking', ids, ODOO_TRANSFER_FIELDS);

/** Returns the stock moves of a transfer, each with its unit of measure as `uom` */
export const getOdooTransferMoves = async (client: IOdooClient, transferId: number) =>
  (
    await searchOdooRecords(
      client,
      'stock.move',
      [['picking_id', '=', transferId]],
      ODOO_STOCK_MOVE_FIELDS,
      {
        order: 'id',
      }
    )
  ).map(withOdooUom);

/**
 * Returns a transfer with its stock moves as `moves`
 *
 * @throws OdooError when there is no such transfer
 */
export const getOdooTransfer = async (
  client: IOdooClient,
  id: number
): Promise<TOdooRecord & { moves: TOdooRecord[] }> => {
  const transfer = await getOdooRecord(
    client,
    'stock.picking',
    id,
    ODOO_TRANSFER_FIELDS,
    'transfer'
  );
  return { ...transfer, moves: await getOdooTransferMoves(client, id) };
};

// --- purchase orders ---

export const ODOO_PURCHASE_ORDER_FIELDS = [
  'id',
  'name',
  'state',
  'partner_id',
  'partner_ref',
  'origin',
  'date_order',
  'date_approve',
  'date_planned',
  'currency_id',
  'amount_untaxed',
  'amount_tax',
  'amount_total',
  'receipt_status',
  'invoice_status',
  'user_id',
  'company_id',
  'notes',
  'picking_ids',
  'create_date',
  'write_date',
] as const;

export const ODOO_PURCHASE_ORDER_LINE_FIELDS = [
  'id',
  'product_id',
  'name',
  'product_qty',
  'qty_received',
  'qty_invoiced',
  ...ODOO_UOM_FIELDS,
  'price_unit',
  'discount',
  'price_subtotal',
  'price_total',
  'date_planned',
] as const;

export const ODOO_PURCHASE_ORDER_STATES = [
  { value: 'draft', display_name: 'RFQ' },
  { value: 'sent', display_name: 'RFQ sent' },
  { value: 'to approve', display_name: 'To approve' },
  { value: 'purchase', display_name: 'Purchase order' },
  { value: 'done', display_name: 'Locked' },
  { value: 'cancel', display_name: 'Cancelled' },
];

/**
 * Returns a purchase order with its lines as `lines` and its receipts (transfers, without their moves) as
 * `receipts`
 *
 * @throws OdooError when there is no such purchase order
 */
export const getOdooPurchaseOrder = async (
  client: IOdooClient,
  id: number
): Promise<TOdooRecord & { lines: TOdooRecord[]; receipts: TOdooRecord[] }> => {
  const { picking_ids, ...order } = await getOdooRecord(
    client,
    'purchase.order',
    id,
    ODOO_PURCHASE_ORDER_FIELDS,
    'purchase order'
  );
  const lines = await searchOdooRecords(
    client,
    'purchase.order.line',
    [
      ['order_id', '=', id],
      ['display_type', '=', false],
    ],
    ODOO_PURCHASE_ORDER_LINE_FIELDS,
    { order: 'sequence, id' }
  );
  return {
    ...order,
    lines: lines.map(withOdooUom),
    receipts: await readOdooTransfers(client, Array.isArray(picking_ids) ? picking_ids : []),
  };
};

// --- sales orders ---

export const ODOO_SALE_ORDER_FIELDS = [
  'id',
  'name',
  'state',
  'partner_id',
  'client_order_ref',
  'origin',
  'date_order',
  'commitment_date',
  'validity_date',
  'currency_id',
  'amount_untaxed',
  'amount_tax',
  'amount_total',
  'delivery_status',
  'invoice_status',
  'user_id',
  'team_id',
  'company_id',
  'warehouse_id',
  'note',
  'picking_ids',
  'create_date',
  'write_date',
] as const;

export const ODOO_SALE_ORDER_LINE_FIELDS = [
  'id',
  'product_id',
  'name',
  'product_uom_qty',
  'qty_delivered',
  'qty_invoiced',
  ...ODOO_UOM_FIELDS,
  'price_unit',
  'discount',
  'price_subtotal',
  'price_total',
] as const;

export const ODOO_SALE_ORDER_STATES = [
  { value: 'draft', display_name: 'Quotation' },
  { value: 'sent', display_name: 'Quotation sent' },
  { value: 'sale', display_name: 'Sales order' },
  { value: 'cancel', display_name: 'Cancelled' },
];

/**
 * Returns a sales order with its lines as `lines` and its deliveries (transfers, without their moves) as
 * `deliveries`
 *
 * @throws OdooError when there is no such sales order
 */
export const getOdooSaleOrder = async (
  client: IOdooClient,
  id: number
): Promise<TOdooRecord & { lines: TOdooRecord[]; deliveries: TOdooRecord[] }> => {
  const { picking_ids, ...order } = await getOdooRecord(
    client,
    'sale.order',
    id,
    ODOO_SALE_ORDER_FIELDS,
    'sales order'
  );
  const lines = await searchOdooRecords(
    client,
    'sale.order.line',
    [
      ['order_id', '=', id],
      ['display_type', '=', false],
    ],
    ODOO_SALE_ORDER_LINE_FIELDS,
    { order: 'sequence, id' }
  );
  return {
    ...order,
    lines: lines.map(withOdooUom),
    deliveries: await readOdooTransfers(client, Array.isArray(picking_ids) ? picking_ids : []),
  };
};

// --- products ---

export const ODOO_PRODUCT_FIELDS = [
  'id',
  'name',
  'display_name',
  'default_code',
  'barcode',
  'type',
  'is_storable',
  'list_price',
  'standard_price',
  'qty_available',
  'virtual_available',
  'free_qty',
  'uom_id',
  'categ_id',
  'product_tmpl_id',
  'active',
  'create_date',
  'write_date',
] as const;

/**
 * Returns the values that make a product track its inventory (or not), whichever way the server stores it: Odoo
 * 18 and later have the `is_storable` flag of goods (type "consu"); Odoo 17 has the "product" type
 */
export const getOdooProductTypeValues = (
  definitions: TOdooFieldDefinitions,
  kind: 'goods' | 'service',
  tracksInventory: boolean
): Record<string, unknown> => {
  if (kind === 'service') {
    if (tracksInventory) {
      throw new OdooError('a service cannot track its inventory; set "track_inventory" to false');
    }
    return { type: 'service' };
  }
  if ('is_storable' in definitions) {
    return { type: 'consu', is_storable: tracksInventory };
  }
  return { type: tracksInventory ? 'product' : 'consu' };
};

// --- options and response types shared by the actions ---

/** The type of a reference to another record, which is null when it is empty */
export const ODOO_REFERENCE_TYPE = {
  type: 'hash',
  fields: {
    id: { type: 'integer' },
    name: { type: 'string' },
  },
} as const;

const reference = { type: ODOO_REFERENCE_TYPE } as const;

export const ODOO_TRANSFER_TYPE_FIELDS = {
  id: { type: 'integer' },
  name: { type: 'string' },
  state: { type: 'string' },
  picking_type_code: { type: 'string' },
  picking_type_id: reference,
  partner_id: reference,
  origin: { type: 'string' },
  scheduled_date: { type: 'string' },
  date_deadline: { type: 'string' },
  date_done: { type: 'string' },
  location_id: reference,
  location_dest_id: reference,
  backorder_id: reference,
  purchase_id: reference,
  sale_id: reference,
  user_id: reference,
  company_id: reference,
  note: { type: 'string' },
  create_date: { type: 'string' },
  write_date: { type: 'string' },
} as const;

export const ODOO_STOCK_MOVE_TYPE = {
  type: 'hash',
  fields: {
    id: { type: 'integer' },
    product_id: reference,
    description_picking: { type: 'string' },
    product_uom_qty: { type: 'float' },
    quantity: { type: 'float' },
    picked: { type: 'bool' },
    uom: reference,
    state: { type: 'string' },
    location_id: reference,
    location_dest_id: reference,
  },
} as const;

export const ODOO_TRANSFER_TYPE = {
  type: 'hash',
  fields: ODOO_TRANSFER_TYPE_FIELDS,
} as const satisfies TQoreResponseType;

export const ODOO_TRANSFER_WITH_MOVES_TYPE = {
  type: 'hash',
  fields: {
    ...ODOO_TRANSFER_TYPE_FIELDS,
    moves: { type: { type: 'list', element_type: ODOO_STOCK_MOVE_TYPE } },
  },
} as const satisfies TQoreResponseType;

const ODOO_PURCHASE_ORDER_TYPE_FIELDS = {
  id: { type: 'integer' },
  name: { type: 'string' },
  state: { type: 'string' },
  partner_id: reference,
  partner_ref: { type: 'string' },
  origin: { type: 'string' },
  date_order: { type: 'string' },
  date_approve: { type: 'string' },
  date_planned: { type: 'string' },
  currency_id: reference,
  amount_untaxed: { type: 'float' },
  amount_tax: { type: 'float' },
  amount_total: { type: 'float' },
  receipt_status: { type: 'string' },
  invoice_status: { type: 'string' },
  user_id: reference,
  company_id: reference,
  notes: { type: 'string' },
  create_date: { type: 'string' },
  write_date: { type: 'string' },
} as const;

/** A purchase order as the list action and the triggers return it, without its lines and receipts */
export const ODOO_PURCHASE_ORDER_SUMMARY_TYPE = {
  type: 'hash',
  fields: ODOO_PURCHASE_ORDER_TYPE_FIELDS,
} as const satisfies TQoreResponseType;

export const ODOO_PURCHASE_ORDER_TYPE = {
  type: 'hash',
  fields: {
    ...ODOO_PURCHASE_ORDER_TYPE_FIELDS,
    lines: {
      type: {
        type: 'list',
        element_type: {
          type: 'hash',
          fields: {
            id: { type: 'integer' },
            product_id: reference,
            name: { type: 'string' },
            product_qty: { type: 'float' },
            qty_received: { type: 'float' },
            qty_invoiced: { type: 'float' },
            uom: reference,
            price_unit: { type: 'float' },
            discount: { type: 'float' },
            price_subtotal: { type: 'float' },
            price_total: { type: 'float' },
            date_planned: { type: 'string' },
          },
        },
      },
    },
    receipts: { type: { type: 'list', element_type: ODOO_TRANSFER_TYPE } },
  },
} as const satisfies TQoreResponseType;

const ODOO_SALE_ORDER_TYPE_FIELDS = {
  id: { type: 'integer' },
  name: { type: 'string' },
  state: { type: 'string' },
  partner_id: reference,
  client_order_ref: { type: 'string' },
  origin: { type: 'string' },
  date_order: { type: 'string' },
  commitment_date: { type: 'string' },
  validity_date: { type: 'string' },
  currency_id: reference,
  amount_untaxed: { type: 'float' },
  amount_tax: { type: 'float' },
  amount_total: { type: 'float' },
  delivery_status: { type: 'string' },
  invoice_status: { type: 'string' },
  user_id: reference,
  team_id: reference,
  company_id: reference,
  warehouse_id: reference,
  note: { type: 'string' },
  create_date: { type: 'string' },
  write_date: { type: 'string' },
} as const;

/** A sales order as the list action and the triggers return it, without its lines and deliveries */
export const ODOO_SALE_ORDER_SUMMARY_TYPE = {
  type: 'hash',
  fields: ODOO_SALE_ORDER_TYPE_FIELDS,
} as const satisfies TQoreResponseType;

export const ODOO_SALE_ORDER_TYPE = {
  type: 'hash',
  fields: {
    ...ODOO_SALE_ORDER_TYPE_FIELDS,
    lines: {
      type: {
        type: 'list',
        element_type: {
          type: 'hash',
          fields: {
            id: { type: 'integer' },
            product_id: reference,
            name: { type: 'string' },
            product_uom_qty: { type: 'float' },
            qty_delivered: { type: 'float' },
            qty_invoiced: { type: 'float' },
            uom: reference,
            price_unit: { type: 'float' },
            discount: { type: 'float' },
            price_subtotal: { type: 'float' },
            price_total: { type: 'float' },
          },
        },
      },
    },
    deliveries: { type: { type: 'list', element_type: ODOO_TRANSFER_TYPE } },
  },
} as const satisfies TQoreResponseType;

export const ODOO_PRODUCT_TYPE = {
  type: 'hash',
  fields: {
    id: { type: 'integer' },
    name: { type: 'string' },
    display_name: { type: 'string' },
    default_code: { type: 'string' },
    barcode: { type: 'string' },
    type: { type: 'string' },
    is_storable: { type: 'bool' },
    list_price: { type: 'float' },
    standard_price: { type: 'float' },
    qty_available: { type: 'float' },
    virtual_available: { type: 'float' },
    free_qty: { type: 'float' },
    uom_id: reference,
    categ_id: reference,
    product_tmpl_id: reference,
    active: { type: 'bool' },
    create_date: { type: 'string' },
    write_date: { type: 'string' },
  },
} as const satisfies TQoreResponseType;

export const ODOO_PAGING_OPTIONS = {
  limit: {
    type: 'integer',
    default_value: 50,
    required: false,
  },
  offset: {
    type: 'integer',
    default_value: 0,
    required: false,
  },
} as const satisfies Record<string, TQoreAppActionOption>;

/**
 * Returns the paging of a list action: a limit from 1 to 1000 (50 by default) and an offset
 *
 * @throws OdooError when an option is out of range
 */
export const getOdooPaging = (opts: { limit?: number; offset?: number } | undefined) => {
  const limit = opts?.limit ?? 50;
  const offset = opts?.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new OdooError(`the "limit" option must be from 1 to 1000; got ${limit}`);
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new OdooError(`the "offset" option cannot be negative; got ${offset}`);
  }
  return { limit, offset };
};

/** Returns the conditions of a domain that limit a date and time field to a range (from, to inclusive) */
export const getOdooDateRangeDomain = (
  field: string,
  from: string | Date | undefined,
  to: string | Date | undefined,
  fromOption: string,
  toOption: string
): unknown[][] => [
  ...(from ? [[field, '>=', getOdooDateTime(from, fromOption)]] : []),
  ...(to ? [[field, '<=', getOdooDateTime(to, toOption)]] : []),
];

/**
 * Returns an option that is the ID of an Odoo record
 *
 * @throws OdooError when it is not a positive integer
 */
export const getOdooId = (value: unknown, option: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new OdooError(
      `the "${option}" option must be the ID of an Odoo record (a positive integer); got ${JSON.stringify(value)}`
    );
  }
  return value;
};

/**
 * Returns an option that is a quantity
 *
 * @throws OdooError when it is not a number, or (unless zero is allowed) not more than zero
 */
export const getOdooQuantity = (value: unknown, option: string, allowZero = false): number => {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    (!allowZero && value === 0)
  ) {
    throw new OdooError(
      `the "${option}" option must be a number ${allowZero ? 'of zero or more' : 'greater than zero'}; got ` +
        JSON.stringify(value)
    );
  }
  return value;
};
