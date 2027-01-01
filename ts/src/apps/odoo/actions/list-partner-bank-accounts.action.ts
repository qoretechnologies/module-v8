// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { ODOO_FETCH_ALL_OPTION, ODOO_INCLUDE_ARCHIVED_OPTION } from '../helpers/filters';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import {
  listOdooPartnerBankAccounts,
  ODOO_PARTNER_BANK_ACCOUNT_TYPE,
} from '../helpers/partner-banks';
import { getOdooActionError } from '../helpers/records';
import { getOdooPaging, ODOO_PAGING_OPTIONS } from '../helpers/supply-chain';

const options = {
  partner_id: {
    type: 'integer',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getOdooPartnerAllowedValues,
  },
  partner_ids: {
    type: {
      type: 'list',
      element_type: 'integer',
    },
    required: false,
    element_allowed_values_creatable: true,
    get_element_allowed_values: getOdooPartnerAllowedValues,
  },
  include_archived: ODOO_INCLUDE_ARCHIVED_OPTION,
  ...ODOO_PAGING_OPTIONS,
  fetch_all: ODOO_FETCH_ALL_OPTION,
} satisfies TQoreOptions;

/** Lists partner bank accounts (res.partner.bank) with IBAN, bank BIC and bank country */
const listPartnerBankAccounts = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_partner_bank_accounts',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const { limit, offset } = getOdooPaging(obj);
      const client = await createOdooClient(getOdooConnection(context));
      return await listOdooPartnerBankAccounts(client, {
        partnerId: obj?.partner_id,
        partnerIds: obj?.partner_ids,
        includeArchived: Boolean(obj?.include_archived),
        limit,
        offset,
        fetchAll: Boolean(obj?.fetch_all),
      });
    } catch (error) {
      throw getOdooActionError('list partner bank accounts', error);
    }
  },
  response_type: {
    type: 'list',
    element_type: ODOO_PARTNER_BANK_ACCOUNT_TYPE,
  },
});

export default listPartnerBankAccounts;
