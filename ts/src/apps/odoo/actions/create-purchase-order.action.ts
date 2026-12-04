// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import { getOdooProductAllowedValues } from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError, getOdooDateTime } from '../helpers/records';
import {
  getOdooId,
  getOdooPurchaseOrder,
  getOdooQuantity,
  ODOO_PURCHASE_ORDER_TYPE,
} from '../helpers/supply-chain';
import { confirmOdooPurchaseOrder } from './confirm-purchase-order.action';

const options = {
  partner_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooPartnerAllowedValues,
  },
  lines: {
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          product_id: {
            type: 'integer',
            required: true,
            get_allowed_values: getOdooProductAllowedValues,
          },
          quantity: {
            type: 'float',
            required: true,
          },
          price_unit: {
            type: 'float',
            required: false,
          },
          description: {
            type: 'string',
            required: false,
          },
          date_planned: {
            type: 'date',
            required: false,
          },
        },
      },
    },
    required: true,
  },
  partner_ref: {
    type: 'string',
    required: false,
  },
  origin: {
    type: 'string',
    required: false,
  },
  notes: {
    type: 'string',
    required: false,
  },
  confirm: {
    type: 'bool',
    required: false,
    default_value: false,
  },
} satisfies TQoreOptions;

type TLine = {
  product_id: number;
  quantity: number;
  price_unit?: number;
  description?: string;
  date_planned?: string | Date;
};

/** Returns the values of the lines of a new purchase order, as Odoo's commands to create them */
export const getOdooPurchaseOrderLines = (lines: TLine[] | undefined): unknown[] => {
  if (!Array.isArray(lines) || !lines.length) {
    throw new OdooError('the "lines" option must list at least one product to buy');
  }
  return lines.map((line, index) => [
    0,
    0,
    {
      product_id: getOdooId(line?.product_id, `lines[${index}].product_id`),
      product_qty: getOdooQuantity(line?.quantity, `lines[${index}].quantity`),
      // without a price, Odoo takes the vendor's price of the product
      ...(line.price_unit !== undefined && line.price_unit !== null
        ? { price_unit: getOdooQuantity(line.price_unit, `lines[${index}].price_unit`, true) }
        : {}),
      ...(line.description ? { name: line.description } : {}),
      ...(line.date_planned
        ? { date_planned: getOdooDateTime(line.date_planned, `lines[${index}].date_planned`) }
        : {}),
    },
  ]);
};

/**
 * Creates a request for quotation for a vendor, and confirms it as a purchase order if requested; a confirmed
 * order creates its receipts
 */
const createPurchaseOrder = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'create_purchase_order',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const values = {
        partner_id: getOdooId(obj?.partner_id, 'partner_id'),
        order_line: getOdooPurchaseOrderLines(obj?.lines as TLine[]),
        ...(obj?.partner_ref ? { partner_ref: obj.partner_ref } : {}),
        ...(obj?.origin ? { origin: obj.origin } : {}),
        ...(obj?.notes ? { notes: obj.notes } : {}),
      };
      const client = await createOdooClient(getOdooConnection(context));
      const id = await client.create('purchase.order', values);
      if (obj?.confirm) {
        try {
          return await confirmOdooPurchaseOrder(client, id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new OdooError(
            `the request for quotation was created with ID ${id}, but could not be confirmed: ${message}`
          );
        }
      }
      return await getOdooPurchaseOrder(client, id);
    } catch (error) {
      throw getOdooActionError('create the purchase order', error);
    }
  },
  response_type: ODOO_PURCHASE_ORDER_TYPE,
});

export default createPurchaseOrder;
