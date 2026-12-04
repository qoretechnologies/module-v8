// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  createOdooRecordTrigger,
  getOdooTriggerPartnerDomain,
  ODOO_TRIGGER_PARTNER_OPTION,
} from '../helpers/supply-chain-triggers';
import {
  ODOO_TRANSFER_FIELDS,
  ODOO_TRANSFER_STATES,
  ODOO_TRANSFER_TYPE,
  ODOO_TRANSFER_TYPES,
} from '../helpers/supply-chain';

/** Reports each transfer (receipt, delivery or internal transfer) that is changed (as when it is validated) */
const OdooUpdatedTransferTrigger = createOdooRecordTrigger({
  action: 'updated_transfer',
  kind: 'updated',
  model: 'stock.picking',
  fields: ODOO_TRANSFER_FIELDS,
  options: {
    transfer_type: {
      type: 'string',
      required: false,
      allowed_values: ODOO_TRANSFER_TYPES,
    },
    state: {
      type: 'string',
      required: false,
      allowed_values: ODOO_TRANSFER_STATES,
    },
    partner_id: ODOO_TRIGGER_PARTNER_OPTION,
  },
  getDomain: (opts) => [
    ...(opts.transfer_type ? [['picking_type_code', '=', opts.transfer_type]] : []),
    ...(opts.state ? [['state', '=', opts.state]] : []),
    ...getOdooTriggerPartnerDomain(opts),
  ],
  eventType: ODOO_TRANSFER_TYPE,
});

export default OdooUpdatedTransferTrigger;
