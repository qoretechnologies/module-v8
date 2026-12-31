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
  ODOO_SALE_ORDER_FIELDS,
  ODOO_SALE_ORDER_STATES,
  ODOO_SALE_ORDER_SUMMARY_TYPE,
} from '../helpers/supply-chain';

const options = {
  state: {
    type: 'string',
    required: false,
    allowed_values: ODOO_SALE_ORDER_STATES,
  },
  partner_id: {
    type: 'integer',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getOdooPartnerAllowedValues,
  },
  delivery_status: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: 'pending', display_name: 'Not delivered' },
      { value: 'started', display_name: 'Started' },
      { value: 'partial', display_name: 'Partially delivered' },
      { value: 'full', display_name: 'Fully delivered' },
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

/** Lists sales orders and quotations, most recent first, without their lines and deliveries */
const listSaleOrders = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_sale_orders',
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
        ...(obj?.delivery_status ? [['delivery_status', '=', obj.delivery_status]] : []),
        // the order's reference ("S00001"), the customer's reference or the source document
        ...(obj?.reference
          ? [
              '|',
              '|',
              ['name', 'ilike', obj.reference],
              ['client_order_ref', 'ilike', obj.reference],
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
      const orders = await searchOdooRecords(client, 'sale.order', domain, ODOO_SALE_ORDER_FIELDS, {
        limit,
        offset,
        order: 'date_order desc, id desc',
      });
      return orders.map(({ picking_ids, ...order }) => order);
    } catch (error) {
      throw getOdooActionError('list sales orders', error);
    }
  },
  response_type: {
    type: 'list',
    element_type: ODOO_SALE_ORDER_SUMMARY_TYPE,
  },
});

export default listSaleOrders;
