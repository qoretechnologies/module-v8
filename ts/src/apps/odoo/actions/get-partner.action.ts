// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooPartnerFieldsAllowedValues } from '../helpers/get-fields-allowed-values';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import { mapOdooFieldsToQoreType } from '../helpers/map-odoo-field-type-to-qore-type';
import {
  listOdooPartnerBankAccounts,
  ODOO_PARTNER_BANK_ACCOUNT_TYPE,
} from '../helpers/partner-banks';
import { getOdooActionError } from '../helpers/records';
import { getOdooId } from '../helpers/supply-chain';

const defaultPartnerFields = ['id', 'name', 'display_name', 'email', 'phone', 'is_company'];

const options = {
  partner_id: {
    type: 'number',
    required: true,
    get_allowed_values: getOdooPartnerAllowedValues,
    allowed_values_creatable: true,
  },
  fields: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    get_element_allowed_values: getOdooPartnerFieldsAllowedValues,
    default_value: defaultPartnerFields,
    required: false,
  },
  include_bank_accounts: {
    type: 'bool',
    required: false,
    default_value: false,
  },
} satisfies TQoreOptions;

const getPartner = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'get_partner',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { partner_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['partner_id'],
      ErrorClass: OdooError,
    });
    const id = getOdooId(partner_id, 'partner_id');
    const connection = getOdooConnection(context);

    const fields = obj?.fields || defaultPartnerFields;
    const includeBankAccounts = Boolean(obj?.include_bank_accounts);

    try {
      const client = await createOdooClient(connection);

      const result = await client.read('res.partner', id, fields);
      const partner = result[0];

      if (!partner || !includeBankAccounts) {
        return partner;
      }

      const bankAccounts = await listOdooPartnerBankAccounts(client, {
        partnerId: id,
        fetchAll: true,
      });

      return {
        ...partner,
        bank_accounts: bankAccounts,
      };
    } catch (error) {
      throw getOdooActionError('get partner', error);
    }
  },
  get_dynamic_response_type: async (context) => {
    const connection = getOdooConnection(context);

    const fields = context?.opts?.fields || defaultPartnerFields;

    const qoreType = await mapOdooFieldsToQoreType({
      model: 'res.partner',
      fields,
      ...connection,
    });

    if (context?.opts?.include_bank_accounts) {
      qoreType.bank_accounts = {
        type: {
          type: 'list',
          element_type: ODOO_PARTNER_BANK_ACCOUNT_TYPE,
        },
        required: false,
        display_name: 'Bank accounts',
      };
    }

    return {
      type: 'hash',
      fields: qoreType,
    };
  },
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'number' },
      name: { type: 'string' },
      display_name: { type: 'string' },
      email: { type: 'string' },
      phone: { type: 'string' },
      is_company: { type: 'bool' },
    },
  } satisfies TQoreResponseType,
});

export default getPartner;
