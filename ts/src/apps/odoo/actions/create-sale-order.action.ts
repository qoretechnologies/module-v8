// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooCompanyAllowedValues } from '../helpers/get-company-allowed-values';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import {
  getOdooProductAllowedValues,
  getOdooWarehouseAllowedValues,
} from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError, getOdooDateTime } from '../helpers/records';
import {
  getOdooId,
  getOdooQuantity,
  getOdooSaleOrder,
  mapOdooOrderCreateError,
  ODOO_SALE_ORDER_TYPE,
  resolveOdooCompanyId,
  resolveOdooDefaultCompanyId,
  resolveOdooWarehouse,
} from '../helpers/supply-chain';
import { confirmOdooSaleOrder } from './confirm-sale-order.action';

const options = {
  partner_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooPartnerAllowedValues,
    allowed_values_creatable: true,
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
            allowed_values_creatable: true,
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
  company_id: {
    type: 'integer',
    required: false,
    get_allowed_values: getOdooCompanyAllowedValues,
    on_change: ['refetch'],
  },
  warehouse_id: {
    type: 'any',
    required: false,
    get_allowed_values: getOdooWarehouseAllowedValues,
    allowed_values_creatable: true,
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
      const partnerId = getOdooId(obj?.partner_id, 'partner_id');
      const orderLine = getOdooSaleOrderLines(obj?.lines as TLine[]);
      const commitmentDate = obj?.commitment_date
        ? getOdooDateTime(obj.commitment_date, 'commitment_date')
        : undefined;
      const client = await createOdooClient(getOdooConnection(context));
      const hasCompany = obj?.company_id !== undefined && obj?.company_id !== null;
      const hasWarehouse = obj?.warehouse_id !== undefined && obj?.warehouse_id !== null;
      const companyId = hasCompany ? await resolveOdooCompanyId(client, obj.company_id) : undefined;
      const effectiveCompanyId =
        companyId ?? (hasWarehouse ? await resolveOdooDefaultCompanyId(client, 'sale.order') : undefined);
      const companyScopeLabel = hasCompany ? 'the selected company' : "the user's default company";
      const warehouse = hasWarehouse
        ? await resolveOdooWarehouse(
            client,
            obj.warehouse_id,
            effectiveCompanyId,
            'warehouse_id',
            companyScopeLabel
          )
        : undefined;
      const values = {
        partner_id: partnerId,
        order_line: orderLine,
        ...(companyId !== undefined ? { company_id: companyId } : {}),
        ...(warehouse !== undefined ? { warehouse_id: warehouse.id } : {}),
        ...(obj?.client_order_ref ? { client_order_ref: obj.client_order_ref } : {}),
        ...(obj?.origin ? { origin: obj.origin } : {}),
        ...(commitmentDate ? { commitment_date: commitmentDate } : {}),
        ...(obj?.note ? { note: obj.note } : {}),
      };
      const createContext = companyId !== undefined ? { company_id: companyId } : undefined;
      let id: number;
      try {
        id = await client.create('sale.order', values, createContext);
      } catch (error) {
        throw mapOdooOrderCreateError(error, { hasWarehouse, hasCompany });
      }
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
