import { EQoreAppActionCode, QoreAppCreator, QorusRequest } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ATTIO_APP_NAME, AttioEndpointData, AttioError } from '../constants';
import { getAttioObjectIdAllowedValues } from '../helpers/get-object-allowed-values';
import { typedId } from '../helpers/typed-id';
import { attioWebhookInfoLocation, deregisterAttioWebhook } from './constants';
import {
  createAttioObjectRecordExampleEventData,
  getAttioObjectRecordEventEventInfo,
} from './event-info/object-record.event-info';

const attioObjectRecordCreatedTrigger = QoreAppCreator.createLocalizedTrigger({
  app: ATTIO_APP_NAME,
  action: 'object_record_created',
  action_code: EQoreAppActionCode.EVENT,
  webhook_method: 'POST',
  webhook_event_loc: attioWebhookInfoLocation,
  options: {
    object: {
      type: 'string',
      required: true,
      allowed_values_creatable: true,
      get_allowed_values: getAttioObjectIdAllowedValues,
    },
  },
  webhook_register: async (context, url) => {
    const { token, object } = getQoreContextRequiredValues({
      context,
      optionFields: ['object'],
      connectionFields: ['token'],
      ErrorClass: AttioError,
    });

    const checkedObject = typedId(object, 'object');

    try {
      const response = await QorusRequest.post<{ data: { data: { id: { webhook_id: string } } } }>(
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          data: {
            data: {
              target_url: url,
              subscriptions: [
                {
                  event_type: 'record.created',
                  filter: {
                    $and: [
                      {
                        field: 'id.object_id',
                        operator: 'equals',
                        value: checkedObject,
                      },
                    ],
                  },
                },
              ],
            },
          },
          path: '/v2/webhooks',
        },
        AttioEndpointData
      );

      const responseData = response?.data;

      if (!responseData) throw new Error('No data returned from webhook registration');

      return { webhook: { id: responseData.data.id.webhook_id } };
    } catch (error) {
      throw new AttioError(`Failed to register webhook for object record created event ${error}`);
    }
  },
  webhook_deregister: deregisterAttioWebhook,
  get_example_event_data: createAttioObjectRecordExampleEventData('created'),
  event_info: getAttioObjectRecordEventEventInfo('created'),
});

export default attioObjectRecordCreatedTrigger;
