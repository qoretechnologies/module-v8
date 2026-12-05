// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import {
  buildOdooFilterDomain,
  buildOdooOrder,
  getOdooListPaging,
  ODOO_FETCH_ALL_OPTION,
  ODOO_FILTER_OPERATOR_ALLOWED_VALUES,
  ODOO_INCLUDE_ARCHIVED_OPTION,
} from '../helpers/filters';
import { getOdooLeadFieldsAllowedValues } from '../helpers/get-fields-allowed-values';
import { mapOdooFieldsToQoreType } from '../helpers/map-odoo-field-type-to-qore-type';
import {
  getOdooActionError,
  getOdooFieldDefinitions,
  searchOdooRawPaged,
} from '../helpers/records';
import { ODOO_PAGING_OPTIONS } from '../helpers/supply-chain';

const defaultLeadFields = ['id', 'name', 'email_from', 'contact_name', 'partner_name'];

const options = {
  ...ODOO_PAGING_OPTIONS,
  fetch_all: ODOO_FETCH_ALL_OPTION,
  include_archived: ODOO_INCLUDE_ARCHIVED_OPTION,
  fields: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    get_element_allowed_values: getOdooLeadFieldsAllowedValues,
    default_value: defaultLeadFields,
    required: false,
  },
  sort: {
    type: {
      type: 'hash',
      fields: {
        field: {
          type: 'string',
          allowed_values_creatable: true,
          get_allowed_values: getOdooLeadFieldsAllowedValues,
          required: true,
        },
        direction: {
          type: 'string',
          required: true,
          allowed_values: [
            { value: 'asc', display_name: 'Ascending' },
            { value: 'desc', display_name: 'Descending' },
          ],
          default_value: 'asc',
        },
      },
    },
  },
  filter: {
    required: false,
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          field: {
            type: 'string',
            get_allowed_values: getOdooLeadFieldsAllowedValues,
            required: true,
          },
          searchType: {
            type: 'string',
            required: true,
            allowed_values: ODOO_FILTER_OPERATOR_ALLOWED_VALUES,
            default_value: '=',
          },
          value: { type: 'any', required: true },
        },
      },
    },
  },
} satisfies TQoreOptions;

const listLeads = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_leads',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const connection = getOdooConnection(context);
      const { limit, offset } = getOdooListPaging(obj);
      const fetchAll = Boolean(obj?.fetch_all);
      const includeArchived = Boolean(obj?.include_archived);
      const baseFields = obj?.fields || defaultLeadFields;
      const sort = obj?.sort;
      const filter = obj?.filter || [];

      const client = await createOdooClient(connection);

      const domain = await buildOdooFilterDomain(client, 'crm.lead', filter);

      let requestedFields = [...baseFields];
      if (includeArchived && !requestedFields.includes('active')) {
        const definitions = await getOdooFieldDefinitions(client, 'crm.lead');
        if (Object.hasOwn(definitions, 'active')) {
          requestedFields = [...requestedFields, 'active'];
        }
      }

      const order = await buildOdooOrder(client, 'crm.lead', sort);

      return await searchOdooRawPaged(client, 'crm.lead', domain, requestedFields, {
        limit,
        offset,
        fetchAll,
        ...(order ? { order } : {}),
        ...(includeArchived ? { context: { active_test: false } } : {}),
      });
    } catch (error) {
      throw getOdooActionError('list leads', error);
    }
  },
  get_dynamic_response_type: async (context) => {
    const connection = getOdooConnection(context);

    const baseFields = context?.opts?.fields || defaultLeadFields;
    const fields =
      context?.opts?.include_archived && !baseFields.includes('active')
        ? [...baseFields, 'active']
        : baseFields;

    const qoreType = await mapOdooFieldsToQoreType({
      model: 'crm.lead',
      fields,
      ...connection,
    });

    return {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: qoreType,
      },
    };
  },
  response_type: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        id: { type: 'number' },
        name: { type: 'string' },
        email_from: { type: 'string' },
        contact_name: { type: 'string' },
        partner_name: { type: 'string' },
      },
    },
  } satisfies TQoreResponseType,
});

export default listLeads;
