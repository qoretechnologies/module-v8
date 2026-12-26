import { TAllowedPaths, TQoreAppActionOverrideOption } from '@qoretechnologies/ts-toolkit';
import { getHubspotContactAllowedValues } from '../helpers/get-contact-allowed-values';
import { buildHubspotActions } from '../helpers/schema-actions';
import {
  convertHubspotSearchRequest,
  HUBSPOT_APP_NAME,
  HubspotAssociationsType,
  hubspotSearchSortsOption,
} from '../constants';
import { getHubspotContactPropertiesAllowedValues } from '../helpers/object-properties-allowed-values';
import {
  getHubspotContactPropertiesType,
  getHubspotContactPropertiesTypeOptional,
} from '../helpers/get-object-properties';

const contactId = {
  type: 'softstring',
  allowed_values_creatable: true,
  get_allowed_values: getHubspotContactAllowedValues,
} satisfies TQoreAppActionOverrideOption;

const propertiesQuery = {
  element_allowed_values_creatable: true,
  get_element_allowed_values: getHubspotContactPropertiesAllowedValues,
} satisfies TQoreAppActionOverrideOption;

export const HUBSPOT_CONTACTS_ALLOWED_PATHS = {
  '/crm/v3/objects/contacts': {
    GET: {
      override_options: {
        properties: propertiesQuery,
      },
    },
    POST: {
      override_options: {
        properties: {
          required: true,
          get_dynamic_type: getHubspotContactPropertiesType,
        },
        associations: HubspotAssociationsType,
      },
    },
  },
  '/crm/v3/objects/contacts/search': {
    POST: {
      request_data_converter: convertHubspotSearchRequest,
      override_options: {
        sorts: hubspotSearchSortsOption,
        limit: {
          required: true,
          default_value: 10,
        },
        properties: {
          type: {
            type: 'list',
            element_type: 'string',
            required: false,
          },
          get_element_allowed_values: getHubspotContactPropertiesAllowedValues,
        },
      },
    },
  },
  '/crm/v3/objects/contacts/{contactId}': {
    GET: {
      override_options: {
        contactId,
        properties: propertiesQuery,
      },
    },
    PATCH: {
      override_options: {
        contactId,
        properties: {
          required: true,
          get_dynamic_type: getHubspotContactPropertiesTypeOptional,
        },
      },
    },
    DELETE: {
      override_options: {
        contactId,
      },
    },
  },
} satisfies TAllowedPaths;

export const HUBSPOT_CONTACTS_ACTIONS = buildHubspotActions({
  schemaPath: 'contacts',
  allowedPaths: HUBSPOT_CONTACTS_ALLOWED_PATHS,
  app: HUBSPOT_APP_NAME,
});
