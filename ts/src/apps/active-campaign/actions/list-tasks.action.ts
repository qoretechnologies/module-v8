import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { ACTIVE_CAMPAIGN_APP_NAME, ActiveCampaignError } from '../constants';
import { activeCampaignClient } from '../helpers/constants';
import { getActiveCampaignUserAllowedValues } from '../helpers/get-user-id-allowed-values';
import { TaskResponseType } from '../response-types';
import { optionalId } from '../helpers/typed-id';

const action = 'list_tasks';

const options = {
  limit: {
    type: 'number',
    required: false,
    default_value: 20,
  },
  offset: {
    type: 'number',
    required: false,
  },
  assignee: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getActiveCampaignUserAllowedValues,
  },
  userid: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getActiveCampaignUserAllowedValues,
  },
  title: {
    type: 'string',
    required: false,
  },
} satisfies TQoreOptions;

const listTasks = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ACTIVE_CAMPAIGN_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, instance_url } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'instance_url'],
      ErrorClass: ActiveCampaignError,
    });

    const { limit = 20, offset = 0, assignee, userid, title } = obj || {};

    try {
      const response = await activeCampaignClient.get(`dealTasks`, {
        token,
        baseUrl: instance_url,
        params: {
          limit: limit.toString(),
          offset: offset.toString(),
          ...(assignee && { ['filter[assignee_userid]']: optionalId(assignee, 'assignee') }),
          ...(userid && { ['filter[userid]']: optionalId(userid, 'userid') }),
          ...(title && { ['filter[title]']: title }),
        },
      });
      return response;
    } catch (error) {
      throw new ActiveCampaignError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      dealTasks: {
        type: {
          type: 'list',
          element_type: TaskResponseType,
        },
      },
      meta: {
        type: {
          type: 'hash',
          fields: {
            total: { type: 'string' },
          },
        },
      },
    },
  },
});

export default listTasks;
