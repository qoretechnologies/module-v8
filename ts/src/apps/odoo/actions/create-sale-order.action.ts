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
  getOdooQuantity,
  getOdooSaleOrder,
  ODOO_SALE_ORDER_TYPE,
} from '../helpers/supply-chain';
import { confirmOdooSaleOrder } from './confirm-sale-order.action';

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
          discount: {
            type: 'float',
            required: false,
          },
          description: {
            type: 'string',
            required: false,
          },
        },
      },
    },
    required: true,
  },
  client_order_ref: {
    type: 'string',
    required: false,
  },
  origin: {
    type: 'string',
    required: false,
  },
  commitment_date: {
    type: 'date',
    required: false,
  },
  note: {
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
  discount?: number;
  description?: string;
};

/** Returns the values of the lines of a new sales order, as Odoo's commands to create them */
export const getOdooSaleOrderLines = (lines: TLine[] | undefined): unknown[] => {
  if (!Array.isArray(lines) || !lines.length) {
    throw new OdooError('the "lines" option must list at least one product to sell');
  }
  return lines.map((line, index) => {
    const discount = line?.discount;
    if (
      discount !== undefined &&
      discount !== null &&
      (typeof discount !== 'number' || !(discount >= 0 && discount <= 100))
    ) {
      throw new OdooError(
        `the "lines[${index}].discount" option must be a percentage from 0 to 100; got ${JSON.stringify(discount)}`
      );
    }
    return [
      0,
      0,
      {
        product_id: getOdooId(line?.product_id, `lines[${index}].product_id`),
        product_uom_qty: getOdooQuantity(line?.quantity, `lines[${index}].quantity`),
        // without a price, Odoo takes the product's price from the customer's pricelist
        ...(line.price_unit !== undefined && line.price_unit !== null
          ? { price_unit: getOdooQuantity(line.price_unit, `lines[${index}].price_unit`, true) }
          : {}),
        ...(discount !== undefined && discount !== null ? { discount } : {}),
        ...(line.description ? { name: line.description } : {}),
      },
    ];
  });
};

/** Creates a quotation for a customer, and confirms it as a sales order if requested; a confirmed order creates its
 * deliveries */
const createSaleOrder = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'create_sale_order',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const values = {
        partner_id: getOdooId(obj?.partner_id, 'partner_id'),
        order_line: getOdooSaleOrderLines(obj?.lines as TLine[]),
        ...(obj?.client_order_ref ? { client_order_ref: obj.client_order_ref } : {}),
        ...(obj?.origin ? { origin: obj.origin } : {}),
        ...(obj?.commitment_date
          ? { commitment_date: getOdooDateTime(obj.commitment_date, 'commitment_date') }
          : {}),
        ...(obj?.note ? { note: obj.note } : {}),
      };
      const client = await createOdooClient(getOdooConnection(context));
      const id = await client.create('sale.order', values);
      if (obj?.confirm) {
        try {
          return await confirmOdooSaleOrder(client, id);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new OdooError(
            `the quotation was created with ID ${id}, but could not be confirmed: ${message}`
          );
        }
      }
      return await getOdooSaleOrder(client, id);
    } catch (error) {
      throw getOdooActionError('create the sales order', error);
    }
  },
  response_type: ODOO_SALE_ORDER_TYPE,
});

export default createSaleOrder;
