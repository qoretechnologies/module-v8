// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

/** The name of a reference as Odoo returns it ([id, "name"]), or an empty string */
const referenceName = (value: unknown): string =>
  Array.isArray(value) && typeof value[1] === 'string' ? value[1] : '';

/** Joins the parts of a description that have a value */
const describe = (...parts: Array<[string, unknown]>): string =>
  parts
    .filter(([, value]) => value !== undefined && value !== null && value !== false && value !== '')
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n');

type TOdooProduct = {
  id: number;
  display_name: string;
  default_code: string | false;
  barcode: string | false;
  type: string;
};

/** The products (variants) that can be sold or bought, by name */
export const getOdooProductAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) =>
  fetchOdooAllowedValues<TOdooProduct>({
    ...getOdooConnection(context),
    model: 'product.product',
    fields: ['id', 'display_name', 'default_code', 'barcode', 'type'],
    order: 'default_code, name, id',
    mapItemToAllowedValue: (product): IQoreAllowedValue<number> => ({
      value: product.id,
      display_name: product.display_name,
      desc: describe(
        ['Internal reference', product.default_code],
        ['Barcode', product.barcode],
        ['Type', product.type]
      ),
    }),
  });

type TOdooLocation = { id: number; complete_name: string; warehouse_id: unknown };

/** The internal stock locations, where stock is kept, by their full name (as "WH/Stock") */
export const getOdooLocationAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) =>
  fetchOdooAllowedValues<TOdooLocation>({
    ...getOdooConnection(context),
    model: 'stock.location',
    filter: [['usage', '=', 'internal']],
    fields: ['id', 'complete_name', 'warehouse_id'],
    order: 'complete_name, id',
    mapItemToAllowedValue: (location): IQoreAllowedValue<number> => ({
      value: location.id,
      display_name: location.complete_name,
      desc: describe(['Warehouse', referenceName(location.warehouse_id)]),
    }),
  });

type TOdooTransfer = {
  id: number;
  name: string;
  state: string;
  picking_type_code: string;
  partner_id: unknown;
  origin: string | false;
};

/** The most recent transfers (up to 1000), by reference (as "WH/IN/00001") */
export const getOdooTransferAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) =>
  fetchOdooAllowedValues<TOdooTransfer>({
    ...getOdooConnection(context),
    model: 'stock.picking',
    fields: ['id', 'name', 'state', 'picking_type_code', 'partner_id', 'origin'],
    order: 'id desc',
    mapItemToAllowedValue: (transfer): IQoreAllowedValue<number> => ({
      value: transfer.id,
      display_name: transfer.name,
      desc: describe(
        ['Type', transfer.picking_type_code],
        ['Status', transfer.state],
        ['Partner', referenceName(transfer.partner_id)],
        ['Source document', transfer.origin]
      ),
    }),
  });

type TOdooOrder = {
  id: number;
  name: string;
  state: string;
  partner_id: unknown;
  amount_total: number;
};

const mapOrder = (order: TOdooOrder): IQoreAllowedValue<number> => ({
  value: order.id,
  display_name: order.name,
  desc: describe(
    ['Partner', referenceName(order.partner_id)],
    ['Status', order.state],
    ['Total', order.amount_total]
  ),
});

/** The most recent purchase orders and requests for quotation (up to 1000), by reference (as "P00001") */
export const getOdooPurchaseOrderAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) =>
  fetchOdooAllowedValues<TOdooOrder>({
    ...getOdooConnection(context),
    model: 'purchase.order',
    fields: ['id', 'name', 'state', 'partner_id', 'amount_total'],
    order: 'id desc',
    mapItemToAllowedValue: mapOrder,
  });

/** The most recent sales orders and quotations (up to 1000), by reference (as "S00001") */
export const getOdooSaleOrderAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) =>
  fetchOdooAllowedValues<TOdooOrder>({
    ...getOdooConnection(context),
    model: 'sale.order',
    fields: ['id', 'name', 'state', 'partner_id', 'amount_total'],
    order: 'id desc',
    mapItemToAllowedValue: mapOrder,
  });
