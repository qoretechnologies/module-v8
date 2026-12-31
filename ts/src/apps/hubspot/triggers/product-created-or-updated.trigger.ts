import { EQoreAppActionCode, QoreAppCreator, TQoreTypeObject } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_POLL_ITEM_LIMIT } from '../../../global/constants';
import {
  pollCreatedItemsForTrigger,
  pollUpdatedItemsForTrigger,
} from '../../../global/helpers/event-triggers';
import { HUBSPOT_APP_NAME } from '../constants';
import { fetchHubspotRecords } from '../helpers/constants';
import { getHubspotProductPropertiesAllowedValues } from '../helpers/object-properties-allowed-values';
import {
  EHubspotTriggerCriteria,
  getHubspotTriggerOptions,
  hubspotTriggerCriteria,
} from './constants';
import { createHubspotGetDynamicEventInfoType } from '../helpers/get-event-info-type';

const triggerName = 'hubspot_product_created_or_updated_trigger';

const hubspotObjectDefaultProperties = {
  type: 'hash',
  fields: {
    createdate: {
      type: 'string',
    },
    hs_lastmodifieddate: {
      type: 'string',
    },
    hs_object_id: {
      type: 'string',
    },
    description: {
      type: 'string',
    },
    name: {
      type: 'string',
    },
    price: {
      type: 'string',
    },
  },
} satisfies TQoreTypeObject;

const hubspotProductCreatedOrUpdatedTrigger = QoreAppCreator.createLocalizedTrigger({
  app: HUBSPOT_APP_NAME,
  action: triggerName,
  action_code: EQoreAppActionCode.EVENT,
  options: getHubspotTriggerOptions(getHubspotProductPropertiesAllowedValues),
  event_function: async (context, update, should_stop) => {
    const activationCriteria = context.opts?.activationCriteria;
    const token = context.conn_opts?.token;

    if (!token || !activationCriteria) {
      throw new Error(
        `The token and activationCriteria are required to start the Hubspot ${triggerName}`
      );
    }

    const isUpdatedCriteria =
      activationCriteria === hubspotTriggerCriteria[EHubspotTriggerCriteria.UPDATED].value;

    const getRecords = isUpdatedCriteria
      ? () => {
          return getLastUpdatedRecords(token, context.opts?.additionalProperties);
        }
      : () => {
          return getLastCreatedRecords(token, context.opts?.additionalProperties);
        };

    if (isUpdatedCriteria) {
      await pollUpdatedItemsForTrigger({
        trigger_name: triggerName,
        listLimit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
        updatedDateField: 'updatedAt',
        uniqueField: 'id',
        getItems: getRecords,
        update,
        should_stop,
      });
    } else {
      await pollCreatedItemsForTrigger({
        trigger_name: triggerName,
        listLimit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
        uniqueField: 'id',
        getItems: getRecords,
        update,
        should_stop,
      });
    }
  },
  get_example_event_data: async (context) => {
    const token = context.conn_opts?.token;
    const properties = context.opts?.additionalProperties;

    if (!token) {
      throw new Error(
        `The token and object are required to get the example event data for the Hubspot ${triggerName}`
      );
    }
    const records = await getLastCreatedRecords(token, properties);

    return records?.length > 0 ? records[0] : null;
  },
  get_dynamic_type: createHubspotGetDynamicEventInfoType({
    object: 'products',
    defaultProperties: hubspotObjectDefaultProperties,
  }),
  event_info: {
    desc: 'Hubspot Product Created Or Updated Trigger Event Info',
    type: {
      type: 'hash',
      fields: {
        id: { type: 'string' },
        createdAt: { type: 'string' },
        updatedAt: { type: 'string' },
        archived: { type: 'bool' },
        properties: {
          type: {
            type: 'hash',
            fields: {
              createdate: { type: 'string' },
              description: { type: 'string' },
              hs_lastmodifieddate: { type: 'string' },
              hs_object_id: { type: 'string' },
              name: { type: 'string' },
              price: { type: 'string' },
            },
          },
        },
      },
    },
  },
});

const getLastCreatedRecords = async (token: string, properties?: string[]): Promise<any> => {
  const records = await fetchHubspotRecords({
    object: 'products',
    token,
    limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    maxResults: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    properties,
    sort: {
      direction: 'DESCENDING',
      propertyName: 'createdate',
    },
  });

  return records;
};

const getLastUpdatedRecords = async (token: string, properties?: string[]): Promise<any> => {
  const records = await fetchHubspotRecords({
    object: 'products',
    token,
    limit: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    maxResults: DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    properties,
    sort: {
      direction: 'DESCENDING',
      propertyName: 'hs_lastmodifieddate',
    },
  });

  return records;
};

export default hubspotProductCreatedOrUpdatedTrigger;
