// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  createOdooRecordTrigger,
  getOdooTriggerPartnerDomain,
  ODOO_TRIGGER_PARTNER_OPTION,
} from '../helpers/supply-chain-triggers';
import {
  ODOO_SALE_ORDER_FIELDS,
  ODOO_SALE_ORDER_SUMMARY_TYPE,
  ODOO_SALE_ORDER_STATES,
} from '../helpers/supply-chain';

/** Reports each sales order or quotation that is changed (as when it is confirmed or delivered) */
const OdooUpdatedSaleOrderTrigger = createOdooRecordTrigger({
  action: 'updated_sale_order',
  kind: 'updated',
  model: 'sale.order',
  fields: ODOO_SALE_ORDER_FIELDS,
  omit: ['picking_ids'],
  options: {
    state: {
      type: 'string',
      required: false,
      allowed_values: ODOO_SALE_ORDER_STATES,
    },
    partner_id: ODOO_TRIGGER_PARTNER_OPTION,
  },
  getDomain: (opts) => [
    ...(opts.state ? [['state', '=', opts.state]] : []),
    ...getOdooTriggerPartnerDomain(opts),
  ],
  eventType: ODOO_SALE_ORDER_SUMMARY_TYPE,
});

export default OdooUpdatedSaleOrderTrigger;
