// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  createOdooRecordTrigger,
  getOdooTriggerPartnerDomain,
  ODOO_TRIGGER_PARTNER_OPTION,
} from '../helpers/supply-chain-triggers';
import {
  ODOO_TRANSFER_FIELDS,
  ODOO_TRANSFER_TYPE,
  ODOO_TRANSFER_TYPES,
} from '../helpers/supply-chain';

/** Reports each transfer (receipt, delivery or internal transfer) that is created */
const OdooNewTransferTrigger = createOdooRecordTrigger({
  action: 'new_transfer',
  kind: 'new',
  model: 'stock.picking',
  fields: ODOO_TRANSFER_FIELDS,
  options: {
    transfer_type: {
      type: 'string',
      required: false,
      allowed_values: ODOO_TRANSFER_TYPES,
    },
    partner_id: ODOO_TRIGGER_PARTNER_OPTION,
  },
  // no status: a record that only later enters a status is not new, and would be reported as new only while it
  // is still among the most recent records
  getDomain: (opts) => [
    ...(opts.transfer_type ? [['picking_type_code', '=', opts.transfer_type]] : []),
    ...getOdooTriggerPartnerDomain(opts),
  ],
  eventType: ODOO_TRANSFER_TYPE,
});

export default OdooNewTransferTrigger;
