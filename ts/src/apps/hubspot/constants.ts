// Copyright 2026 Qore Technologies, s.r.o.
import {
  EQoreRecordBasedAppErrorCodes,
  IQoreAppActionWithSwaggerPath,
  TQoreAppActionOption,
  TQoreAppActionOverrideOption,
} from '@qoretechnologies/ts-toolkit';

export { HUBSPOT_APP_NAME, HUBSPOT_OAUTH_API_VERSION } from './rest';

export const hubspotSearchSortsOption = {
  required: false,
  desc:
    'The order of the results: the name of a property and the direction, ascending if none is given. HubSpot applies ' +
    'only one sort order to a search, so a list with more than one is refused.',
  type: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        propertyName: {
          required: true,
          type: 'string',
        },
        direction: {
          type: 'string',
          required: false,
          allowed_values: [
            {
              display_name: 'Ascending',
              value: 'ASCENDING',
            },
            {
              display_name: 'Descending',
              value: 'DESCENDING',
            },
          ],
        },
      },
    },
  },
} satisfies TQoreAppActionOverrideOption;

/**
 * Gives a search request the sort order in the form of HubSpot's API description: a list of property names, where a
 * leading "-" means descending. The description requires the list, so a request without an order gets an empty one.
 */
export const convertHubspotSearchRequest: NonNullable<
  IQoreAppActionWithSwaggerPath['request_data_converter']
> = (request) => {
  const { body, ...rest } = request as { body?: Record<string, any> };
  const sorts: { propertyName?: unknown; direction?: unknown }[] = body?.sorts ?? [];

  if (sorts.length > 1) {
    throw new HubspotError(
      `The option "sorts" has ${sorts.length} sort orders; HubSpot applies only one to a search`
    );
  }

  return {
    ...rest,
    body: {
      ...body,
      sorts: sorts.map((sort) => {
        const { propertyName, direction } = sort ?? {};

        // a leading "-" would change the direction
        if (
          typeof propertyName !== 'string' ||
          !propertyName.trim() ||
          propertyName.startsWith('-')
        ) {
          throw new HubspotError(
            'The option "sorts" needs the name of a property in "propertyName"'
          );
        }
        if (direction && direction !== 'ASCENDING' && direction !== 'DESCENDING') {
          throw new HubspotError(
            'The option "sorts" needs "ASCENDING" or "DESCENDING" in "direction"'
          );
        }

        return direction === 'DESCENDING' ? `-${propertyName}` : propertyName;
      }),
    },
  };
};

export const HubspotAssociationsType: TQoreAppActionOption = {
  required: false,
  type: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        to: {
          required: true,
          type: {
            type: 'hash',
            fields: {
              id: {
                type: 'softstring',
              },
            },
          },
        },
        types: {
          type: {
            type: 'list',
            element_type: {
              type: 'hash',
              fields: {
                associationCategory: {
                  type: 'string',
                  required: true,
                },
                associationTypeId: {
                  type: 'string',
                  required: true,
                },
              },
            },
          },
        },
      },
    },
  },
};

export class HubspotError extends Error {
  public errorCode?: string;

  constructor(message: string, errorCode?: string) {
    super(message);
    this.name = 'HubspotError';
    this.errorCode = errorCode;
  }
}

export const HUBSPOT_DUPLICATE_ERROR_CODE = '23505';

export const HubspotErrorCodeToQoreErrorCodeMap: Record<string, string> = {
  [HUBSPOT_DUPLICATE_ERROR_CODE]: EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD,
};
