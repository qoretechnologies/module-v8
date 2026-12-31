import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { ACTIVE_CAMPAIGN_APP_NAME, ActiveCampaignError } from '../constants';
import { activeCampaignClient } from '../helpers/constants';
import { getActiveCampaignListAllowedValues } from '../helpers/get-list-id-allowed-values';
import { ContactAddedToListEventResponseType } from '../response-types/webhook-events';
import { typedId } from '../helpers/typed-id';
import { apiPath } from '../../../global/helpers/path-id';

const trigger = 'contact_added_to_list';

const options = {
  list: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getActiveCampaignListAllowedValues,
  },
} satisfies TQoreOptions;

const ActiveCampaignContactAddedToList = QoreAppCreator.createLocalizedTrigger<typeof options>({
  action: trigger,
  app: ACTIVE_CAMPAIGN_APP_NAME,
  action_code: EQoreAppActionCode.EVENT,
  webhook_method: 'POST',
  options,
  webhook_register: async (context, url) => {
    const { token, instance_url, list } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token', 'instance_url'],
      optionFields: ['list'],
      ErrorClass: ActiveCampaignError,
    });

    const response = await activeCampaignClient.post<{ webhook: { id: string } }>('webhooks', {
          name: `Qorus ${humanizeNameTitle(trigger)} Webhook ${new Date().getTime()}`,
          url,
          events: ['subscribe'],
          sources: ['public', 'admin', 'api', 'system'],
          listid: typedId(list, 'list'),
          }, {
        token,
        baseUrl: instance_url,
      });
    return response;
  },
  webhook_deregister: async (context, _url, regInfo) => {
    const { token, instance_url } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token', 'instance_url'],
      ErrorClass: ActiveCampaignError,
    });
    const webhookId = regInfo.webhook.id;

    if (!webhookId) {
      throw new ActiveCampaignError('Webhook ID is required for deregistration.');
    }

    await activeCampaignClient.delete(apiPath`webhooks/${webhookId}`, {
        token,
        baseUrl: instance_url,
      });
  },
  event_info: {
    desc: 'Contact added to list event data',
    type: ContactAddedToListEventResponseType,
  },
});

export default ActiveCampaignContactAddedToList;
