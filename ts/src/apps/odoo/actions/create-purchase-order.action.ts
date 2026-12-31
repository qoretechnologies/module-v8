// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooCompanyAllowedValues } from '../helpers/get-company-allowed-values';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import {
  getOdooProductAllowedValues,
  getOdooPurchaseWarehouseAllowedValues,
  getOdooReceiptPickingTypeAllowedValues,
} from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError, getOdooDateTime } from '../helpers/records';
import {
  getOdooId,
  getOdooPurchaseOrder,
  getOdooQuantity,
  mapOdooOrderCreateError,
  ODOO_PURCHASE_ORDER_TYPE,
  resolveOdooCompanyId,
  resolveOdooDefaultCompanyId,
  resolveOdooReceiptPickingTypeId,
} from '../helpers/supply-chain';
import { confirmOdooPurchaseOrder } from './confirm-purchase-order.action';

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
  company_id: {
    type: 'integer',
    required: false,
    get_allowed_values: getOdooCompanyAllowedValues,
    on_change: ['refetch'],
  },
  warehouse_id: {
    type: 'any',
    required: false,
    get_allowed_values: getOdooPurchaseWarehouseAllowedValues,
    allowed_values_creatable: true,
    on_change: ['refetch'],
  },
  picking_type_id: {
    type: 'integer',
    required: false,
    get_allowed_values: getOdooReceiptPickingTypeAllowedValues,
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
      const partnerId = getOdooId(obj?.partner_id, 'partner_id');
      const orderLine = getOdooPurchaseOrderLines(obj?.lines as TLine[]);
      const client = await createOdooClient(getOdooConnection(context));
      const hasCompany = obj?.company_id !== undefined && obj?.company_id !== null;
      const hasWarehouse = obj?.warehouse_id !== undefined && obj?.warehouse_id !== null;
      const hasPickingType = obj?.picking_type_id !== undefined && obj?.picking_type_id !== null;
      const companyId = hasCompany ? await resolveOdooCompanyId(client, obj.company_id) : undefined;
      const effectiveCompanyId =
        companyId ??
        (hasWarehouse || hasPickingType
          ? await resolveOdooDefaultCompanyId(client, 'purchase.order')
          : undefined);
      const companyScopeLabel = hasCompany ? 'the selected company' : "the user's default company";
      const pickingTypeId = await resolveOdooReceiptPickingTypeId(
        client,
        obj?.picking_type_id,
        obj?.warehouse_id,
        effectiveCompanyId,
        companyScopeLabel
      );
      const values = {
        partner_id: partnerId,
        order_line: orderLine,
        ...(companyId !== undefined ? { company_id: companyId } : {}),
        ...(pickingTypeId !== undefined ? { picking_type_id: pickingTypeId } : {}),
        ...(obj?.partner_ref ? { partner_ref: obj.partner_ref } : {}),
        ...(obj?.origin ? { origin: obj.origin } : {}),
        ...(obj?.notes ? { notes: obj.notes } : {}),
      };
      const createContext = companyId !== undefined ? { company_id: companyId } : undefined;
      let id: number;
      try {
        id = await client.create('purchase.order', values, createContext);
      } catch (error) {
        throw mapOdooOrderCreateError(error, { hasWarehouse, hasPickingType, hasCompany });
      }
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
