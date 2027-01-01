// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import {
  getOdooLocationAllowedValues,
  getOdooProductAllowedValues,
} from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError, searchOdooRecords } from '../helpers/records';
import {
  getOdooId,
  getOdooPaging,
  ODOO_PAGING_OPTIONS,
  withOdooUom,
} from '../helpers/supply-chain';

const QUANT_FIELDS = [
  'id',
  'product_id',
  'location_id',
  'lot_id',
  'package_id',
  'quantity',
  'reserved_quantity',
  'available_quantity',
  'uom_id',
  'product_uom_id',
  'in_date',
] as const;

const reference = {
  type: {
    type: 'hash',
    fields: {
      id: { type: 'integer' },
      name: { type: 'string' },
    },
  },
} as const;

const options = {
  product_id: {
    type: 'integer',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getOdooProductAllowedValues,
  },
  location_id: {
    type: 'integer',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getOdooLocationAllowedValues,
  },
  include_sublocations: {
    type: 'bool',
    required: false,
    default_value: true,
  },
  ...ODOO_PAGING_OPTIONS,
} satisfies TQoreOptions;

/**
 * Returns the stock on hand in the internal locations (Odoo's quants): one entry for each product, location, lot
 * and package, with the quantity on hand, the quantity reserved for transfers and the quantity available
 */
const getStockOnHand = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'get_stock_on_hand',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const { limit, offset } = getOdooPaging(obj);
      const domain: unknown[] = [
        ['location_id.usage', '=', 'internal'],
        ...(obj?.product_id !== undefined && obj?.product_id !== null
          ? [['product_id', '=', getOdooId(obj.product_id, 'product_id')]]
          : []),
        ...(obj?.location_id !== undefined && obj?.location_id !== null
          ? [
              [
                'location_id',
                obj?.include_sublocations === false ? '=' : 'child_of',
                getOdooId(obj.location_id, 'location_id'),
              ],
            ]
          : []),
      ];
      const client = await createOdooClient(getOdooConnection(context));
      const quants = await searchOdooRecords(client, 'stock.quant', domain, QUANT_FIELDS, {
        limit,
        offset,
        order: 'product_id, location_id, id',
      });
      return quants.map(withOdooUom);
    } catch (error) {
      throw getOdooActionError('get the stock on hand', error);
    }
  },
  response_type: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        id: { type: 'integer' },
        product_id: reference,
        location_id: reference,
        lot_id: reference,
        package_id: reference,
        quantity: { type: 'float' },
        reserved_quantity: { type: 'float' },
        available_quantity: { type: 'float' },
        uom: reference,
        in_date: { type: 'string' },
      },
    },
  },
});

export default getStockOnHand;
