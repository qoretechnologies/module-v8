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
  ODOO_TRANSFER_FIELDS,
  ODOO_TRANSFER_STATES,
  ODOO_TRANSFER_TYPE,
  ODOO_TRANSFER_TYPES,
} from '../helpers/supply-chain';

const options = {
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
  partner_id: {
    type: 'integer',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getOdooPartnerAllowedValues,
  },
  origin: {
    type: 'string',
    required: false,
  },
  scheduled_from: {
    type: 'date',
    required: false,
  },
  scheduled_to: {
    type: 'date',
    required: false,
  },
  ...ODOO_PAGING_OPTIONS,
} satisfies TQoreOptions;

/** Lists transfers (receipts, deliveries and internal transfers), most recently scheduled first */
const listTransfers = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_transfers',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const { limit, offset } = getOdooPaging(obj);
      const domain: unknown[] = [
        ...(obj?.transfer_type ? [['picking_type_code', '=', obj.transfer_type]] : []),
        ...(obj?.state ? [['state', '=', obj.state]] : []),
        ...(obj?.partner_id !== undefined && obj?.partner_id !== null
          ? [['partner_id', '=', getOdooId(obj.partner_id, 'partner_id')]]
          : []),
        ...(obj?.origin ? [['origin', 'ilike', obj.origin]] : []),
        ...getOdooDateRangeDomain(
          'scheduled_date',
          obj?.scheduled_from,
          obj?.scheduled_to,
          'scheduled_from',
          'scheduled_to'
        ),
      ];
      const client = await createOdooClient(getOdooConnection(context));
      return await searchOdooRecords(client, 'stock.picking', domain, ODOO_TRANSFER_FIELDS, {
        limit,
        offset,
        order: 'scheduled_date desc, id desc',
      });
    } catch (error) {
      throw getOdooActionError('list transfers', error);
    }
  },
  response_type: {
    type: 'list',
    element_type: ODOO_TRANSFER_TYPE,
  },
});

export default listTransfers;
