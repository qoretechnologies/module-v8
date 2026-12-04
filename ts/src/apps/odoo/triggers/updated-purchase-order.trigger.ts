// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  createOdooRecordTrigger,
  getOdooTriggerPartnerDomain,
  ODOO_TRIGGER_PARTNER_OPTION,
} from '../helpers/supply-chain-triggers';
import {
  ODOO_PURCHASE_ORDER_FIELDS,
  ODOO_PURCHASE_ORDER_SUMMARY_TYPE,
  ODOO_PURCHASE_ORDER_STATES,
} from '../helpers/supply-chain';

/** Reports each purchase order or request for quotation that is changed (as when it is confirmed or received) */
const OdooUpdatedPurchaseOrderTrigger = createOdooRecordTrigger({
  action: 'updated_purchase_order',
  kind: 'updated',
  model: 'purchase.order',
  fields: ODOO_PURCHASE_ORDER_FIELDS,
  omit: ['picking_ids'],
  options: {
    state: {
      type: 'string',
      required: false,
      allowed_values: ODOO_PURCHASE_ORDER_STATES,
    },
    partner_id: ODOO_TRIGGER_PARTNER_OPTION,
  },
  getDomain: (opts) => [
    ...(opts.state ? [['state', '=', opts.state]] : []),
    ...getOdooTriggerPartnerDomain(opts),
  ],
  eventType: ODOO_PURCHASE_ORDER_SUMMARY_TYPE,
});

export default OdooUpdatedPurchaseOrderTrigger;
