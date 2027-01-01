// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import { getOdooActionError, searchOdooRecords } from '../helpers/records';
import {
  getOdooDateRangeDomain,
  getOdooId,
  getOdooPaging,
  ODOO_PAGING_OPTIONS,
  ODOO_PURCHASE_ORDER_FIELDS,
  ODOO_PURCHASE_ORDER_STATES,
  ODOO_PURCHASE_ORDER_SUMMARY_TYPE,
} from '../helpers/supply-chain';

const options = {
  state: {
    type: 'string',
    required: false,
    allowed_values: ODOO_PURCHASE_ORDER_STATES,
  },
  partner_id: {
    type: 'integer',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getOdooPartnerAllowedValues,
  },
  receipt_status: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: 'pending', display_name: 'Not received' },
      { value: 'partial', display_name: 'Partially received' },
      { value: 'full', display_name: 'Fully received' },
    ],
  },
  reference: {
    type: 'string',
    required: false,
  },
  ordered_from: {
    type: 'date',
    required: false,
  },
  ordered_to: {
    type: 'date',
    required: false,
  },
  ...ODOO_PAGING_OPTIONS,
} satisfies TQoreOptions;

/** Lists purchase orders and requests for quotation, most recent first, without their lines and receipts */
const listPurchaseOrders = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_purchase_orders',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const { limit, offset } = getOdooPaging(obj);
      const domain: unknown[] = [
        ...(obj?.state ? [['state', '=', obj.state]] : []),
        ...(obj?.partner_id !== undefined && obj?.partner_id !== null
          ? [['partner_id', '=', getOdooId(obj.partner_id, 'partner_id')]]
          : []),
        ...(obj?.receipt_status ? [['receipt_status', '=', obj.receipt_status]] : []),
        // the order's reference ("P00001"), the vendor's reference or the source document
        ...(obj?.reference
          ? [
              '|',
              '|',
              ['name', 'ilike', obj.reference],
              ['partner_ref', 'ilike', obj.reference],
              ['origin', 'ilike', obj.reference],
            ]
          : []),
        ...getOdooDateRangeDomain(
          'date_order',
          obj?.ordered_from,
          obj?.ordered_to,
          'ordered_from',
          'ordered_to'
        ),
      ];
      const client = await createOdooClient(getOdooConnection(context));
      const orders = await searchOdooRecords(
        client,
        'purchase.order',
        domain,
        ODOO_PURCHASE_ORDER_FIELDS,
        {
          limit,
          offset,
          order: 'date_order desc, id desc',
        }
      );
      return orders.map(({ picking_ids, ...order }) => order);
    } catch (error) {
      throw getOdooActionError('list purchase orders', error);
    }
  },
  response_type: {
    type: 'list',
    element_type: ODOO_PURCHASE_ORDER_SUMMARY_TYPE,
  },
});

export default listPurchaseOrders;
