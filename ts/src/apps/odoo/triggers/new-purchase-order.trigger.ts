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
} from '../helpers/supply-chain';

/** Reports each purchase order or request for quotation that is created */
const OdooNewPurchaseOrderTrigger = createOdooRecordTrigger({
  action: 'new_purchase_order',
  kind: 'new',
  model: 'purchase.order',
  fields: ODOO_PURCHASE_ORDER_FIELDS,
  omit: ['picking_ids'],
  options: {
    partner_id: ODOO_TRIGGER_PARTNER_OPTION,
  },
  // no status: a record that only later enters a status is not new, and would be reported as new only while it
  // is still among the most recent records
  getDomain: (opts) => [...getOdooTriggerPartnerDomain(opts)],
  eventType: ODOO_PURCHASE_ORDER_SUMMARY_TYPE,
});

export default OdooNewPurchaseOrderTrigger;
