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
  getOdooPartnerRoleDomain,
  ODOO_FETCH_ALL_OPTION,
  ODOO_FILTER_OPERATOR_ALLOWED_VALUES,
  ODOO_INCLUDE_ARCHIVED_OPTION,
} from '../helpers/filters';
import { getOdooPartnerFieldsAllowedValues } from '../helpers/get-fields-allowed-values';
import { mapOdooFieldsToQoreType } from '../helpers/map-odoo-field-type-to-qore-type';
import {
  getOdooActionError,
  getOdooFieldDefinitions,
  searchOdooRawPaged,
} from '../helpers/records';
import { ODOO_PAGING_OPTIONS } from '../helpers/supply-chain';

const defaultPartnerFields = ['id', 'display_name', 'email'];

const options = {
  ...ODOO_PAGING_OPTIONS,
  fetch_all: ODOO_FETCH_ALL_OPTION,
  include_archived: ODOO_INCLUDE_ARCHIVED_OPTION,
  fields: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    get_element_allowed_values: getOdooPartnerFieldsAllowedValues,
    default_value: defaultPartnerFields,
    required: false,
  },
  role: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: 'customer', display_name: 'Customers' },
      { value: 'supplier', display_name: 'Vendors' },
    ],
  },
  sort: {
    type: {
      type: 'hash',
      fields: {
        field: {
          type: 'string',
          allowed_values_creatable: true,
          get_allowed_values: getOdooPartnerFieldsAllowedValues,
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
            get_allowed_values: getOdooPartnerFieldsAllowedValues,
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

const listPartners = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_partners',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const connection = getOdooConnection(context);
      const { limit, offset } = getOdooListPaging(obj);
      const fetchAll = Boolean(obj?.fetch_all);
      const includeArchived = Boolean(obj?.include_archived);
      const baseFields = obj?.fields || defaultPartnerFields;
      const sort = obj?.sort;
      const filter = obj?.filter || [];
      const role = obj?.role;

      const client = await createOdooClient(connection);

      const domain: unknown[] = await buildOdooFilterDomain(client, 'res.partner', filter);

      if (role) {
        domain.push(...(await getOdooPartnerRoleDomain(client, role)));
      }

      let requestedFields = [...baseFields];
      if (includeArchived && !requestedFields.includes('active')) {
        const definitions = await getOdooFieldDefinitions(client, 'res.partner');
        if (Object.hasOwn(definitions, 'active')) {
          requestedFields = [...requestedFields, 'active'];
        }
      }

      const order = await buildOdooOrder(client, 'res.partner', sort);

      return await searchOdooRawPaged(client, 'res.partner', domain, requestedFields, {
        limit,
        offset,
        fetchAll,
        ...(order ? { order } : {}),
        ...(includeArchived ? { context: { active_test: false } } : {}),
      });
    } catch (error) {
      throw getOdooActionError('list partners', error);
    }
  },
  get_dynamic_response_type: async (context) => {
    const connection = getOdooConnection(context);

    const baseFields = context?.opts?.fields || defaultPartnerFields;
    const fields =
      context?.opts?.include_archived && !baseFields.includes('active')
        ? [...baseFields, 'active']
        : baseFields;

    const qoreType = await mapOdooFieldsToQoreType({
      model: 'res.partner',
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
      },
    },
  } satisfies TQoreResponseType,
});

export default listPartners;
