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
import { getOdooCompanyFieldsAllowedValues } from '../helpers/get-fields-allowed-values';
import { mapOdooFieldsToQoreType } from '../helpers/map-odoo-field-type-to-qore-type';
import {
  getOdooActionError,
  getOdooFieldDefinitions,
  searchOdooRawPaged,
} from '../helpers/records';
import { ODOO_PAGING_OPTIONS } from '../helpers/supply-chain';

const defaultCompanyFields = ['id', 'display_name', 'email', 'phone', 'website'];

const options = {
  ...ODOO_PAGING_OPTIONS,
  fetch_all: ODOO_FETCH_ALL_OPTION,
  include_archived: ODOO_INCLUDE_ARCHIVED_OPTION,
  fields: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    get_element_allowed_values: getOdooCompanyFieldsAllowedValues,
    default_value: defaultCompanyFields,
    required: false,
  },
  sort: {
    type: {
      type: 'hash',
      fields: {
        field: {
          type: 'string',
          allowed_values_creatable: true,
          get_allowed_values: getOdooCompanyFieldsAllowedValues,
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
            get_allowed_values: getOdooCompanyFieldsAllowedValues,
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

const listCompanies = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_companies',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const connection = getOdooConnection(context);
      const { limit, offset } = getOdooListPaging(obj);
      const fetchAll = Boolean(obj?.fetch_all);
      const includeArchived = Boolean(obj?.include_archived);
      const baseFields = obj?.fields || defaultCompanyFields;
      const sort = obj?.sort;
      const filter = obj?.filter || [];

      const client = await createOdooClient(connection);

      const domain = await buildOdooFilterDomain(client, 'res.company', filter);

      let requestedFields = [...baseFields];
      if (includeArchived && !requestedFields.includes('active')) {
        const definitions = await getOdooFieldDefinitions(client, 'res.company');
        if (Object.hasOwn(definitions, 'active')) {
          requestedFields = [...requestedFields, 'active'];
        }
      }

      const order = await buildOdooOrder(client, 'res.company', sort);

      return await searchOdooRawPaged(client, 'res.company', domain, requestedFields, {
        limit,
        offset,
        fetchAll,
        ...(order ? { order } : {}),
        ...(includeArchived ? { context: { active_test: false } } : {}),
      });
    } catch (error) {
      throw getOdooActionError('list companies', error);
    }
  },
  get_dynamic_response_type: async (context) => {
    const connection = getOdooConnection(context);

    const baseFields = context?.opts?.fields || defaultCompanyFields;
    const fields =
      context?.opts?.include_archived && !baseFields.includes('active')
        ? [...baseFields, 'active']
        : baseFields;

    const qoreType = await mapOdooFieldsToQoreType({
      model: 'res.company',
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
        display_name: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
        website: { type: 'string' },
      },
    },
  } satisfies TQoreResponseType,
});

export default listCompanies;
