import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection, IOdooClient } from '../helpers/constants';
import { getOdooActionError, getOdooFieldDefinitions } from '../helpers/records';
import { getOdooPartnerFieldsAllowedValues } from '../helpers/get-fields-allowed-values';
import { mapOdooFieldsToQoreType } from '../helpers/map-odoo-field-type-to-qore-type';

const defaultPartnerFields = ['id', 'display_name', 'email'];

const options = {
  limit: {
    type: 'integer',
    default_value: 10,
    required: false,
  },
  offset: {
    type: 'integer',
    default_value: 0,
    required: false,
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
            allowed_values: [
              { value: '=', display_name: 'Equals' },
              { value: 'like', display_name: 'Contains' },
            ],
            default_value: '=',
          },
          value: { type: 'string', required: true },
        },
      },
    },
  },
} satisfies TQoreOptions;

/**
 * The conditions that make a partner a customer or a vendor: the rank that Odoo raises with each invoice or bill,
 * or an order (Odoo does not raise the rank for an order that is not invoiced)
 */
const PARTNER_ROLES: Record<string, { rank: string; orders: string }> = {
  customer: { rank: 'customer_rank', orders: 'sale_order_ids' },
  supplier: { rank: 'supplier_rank', orders: 'purchase_line_ids' },
};

/**
 * Returns the conditions of the search for the customers or the vendors, with the fields that the server has
 *
 * @throws OdooError for another role, or when the server has none of the apps that know the role
 */
const getOdooPartnerRoleDomain = async (client: IOdooClient, role: string): Promise<unknown[]> => {
  const fields = PARTNER_ROLES[role];
  if (!fields) {
    throw new OdooError(
      `the "role" option must be "customer" or "supplier"; got ${JSON.stringify(role)}`
    );
  }
  const definitions = await getOdooFieldDefinitions(client, 'res.partner');
  const conditions = [
    ...(fields.rank in definitions ? [[fields.rank, '>', 0]] : []),
    ...(fields.orders in definitions ? [[fields.orders, '!=', false]] : []),
  ];
  if (!conditions.length) {
    throw new OdooError(
      `the "role" option needs the Invoicing or ${role === 'customer' ? 'Sales' : 'Purchase'} app in Odoo, which ` +
        'knows the orders or invoices of the partners'
    );
  }
  return conditions.length === 2 ? ['|', ...conditions] : conditions;
};

const listPartners = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_partners',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const connection = getOdooConnection(context);

    const fields = obj?.fields || defaultPartnerFields;
    const sort = obj?.sort;
    const filter = obj?.filter || [];
    const role = obj?.role;
    const limit = obj?.limit || 10;
    const offset = obj?.offset || 0;

    try {
      const client = await createOdooClient(connection);

      let domain: unknown[] = [];
      let order: string | undefined;

      if (filter?.length > 0) {
        domain = filter.map(({ field, value, searchType }) => [field, searchType, value]);
      }

      if (role) {
        domain.push(...(await getOdooPartnerRoleDomain(client, role)));
      }

      if (sort?.field) {
        order = `${sort.field} ${sort.direction || 'asc'}`;
      }

      const result = await client.searchRead('res.partner', domain, fields, {
        limit,
        offset,
        ...(order && { order }),
      });

      return result;
    } catch (error) {
      throw getOdooActionError('list partners', error);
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
