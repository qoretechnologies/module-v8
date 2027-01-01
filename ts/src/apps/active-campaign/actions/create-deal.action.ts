import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { ACTIVE_CAMPAIGN_APP_NAME, ActiveCampaignError } from '../constants';
import { activeCampaignClient } from '../helpers/constants';
import { getActiveCampaignAccountAllowedValues } from '../helpers/get-account-id-allowed-values';
import { getActiveCampaignContactAllowedValues } from '../helpers/get-contact-id-allowed-values';
import { getActiveCampaignGroupAllowedValues } from '../helpers/get-group-allowed-values';
import { getActiveCampaignDealStageAllowedValues } from '../helpers/get-stage-id-allowed-values';
import { getActiveCampaignUserAllowedValues } from '../helpers/get-user-id-allowed-values';
import { CreateUpdateDealResponseType } from '../response-types';
import { optionalId } from '../helpers/typed-id';

const action = 'create_deal';

const options = {
  title: {
    required: true,
    type: 'string',
  },
  account: {
    type: 'string',
    required_groups: ['create_deal'],
    allowed_values_creatable: true,
    get_allowed_values: getActiveCampaignAccountAllowedValues,
  },
  contact: {
    type: 'string',
    required_groups: ['create_deal'],
    allowed_values_creatable: true,
    get_allowed_values: getActiveCampaignContactAllowedValues,
  },
  value: {
    type: 'number',
    required: true,
  },
  currency: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    allowed_values: [
      { value: 'usd', display_name: 'USD' },
      { value: 'eur', display_name: 'EUR' },
      { value: 'gbp', display_name: 'GBP' },
      { value: 'cad', display_name: 'CAD' },
      { value: 'aud', display_name: 'AUD' },
      { value: 'jpy', display_name: 'JPY' },
      { value: 'cny', display_name: 'CNY' },
      { value: 'inr', display_name: 'INR' },
    ],
  },
  stage: {
    type: 'string',
    required_groups: ['create_deal'],
    get_allowed_values: getActiveCampaignDealStageAllowedValues,
  },
  group: {
    type: 'string',
    required_groups: ['deal_stage'],
    get_allowed_values: getActiveCampaignGroupAllowedValues,
  },
  owner: {
    type: 'string',
    required: false,
    preselected: true,
    allowed_values_creatable: true,
    get_allowed_values: getActiveCampaignUserAllowedValues,
  },
  percent: {
    type: 'number',
    required: false,
    preselected: true,
  },
  description: {
    type: 'string',
    required: false,
    preselected: true,
  },
  status: {
    type: 'number',
    required: false,
    preselected: true,
    allowed_values: [
      { value: 0, display_name: 'Open' },
      { value: 1, display_name: 'Won' },
      { value: 2, display_name: 'Lost' },
    ],
  },
} satisfies TQoreOptions;

const createContact = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ACTIVE_CAMPAIGN_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, instance_url, title, value, currency } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'instance_url'],
      optionFields: ['title', 'value', 'currency'],
      ErrorClass: ActiveCampaignError,
    });

    const { account, contact, stage, group, owner, percent, description, status } = obj || {};

    try {
      const response = await activeCampaignClient.post<{
        deal: Record<string, any>[];
      }>(`deals`, {
        deal: {
          title,
          value,
          currency,
          ...(account && { account: optionalId(account, 'account') }),
          ...(contact && { contact: optionalId(contact, 'contact') }),
          ...(stage && { stage }),
          ...(group && { group }),
          ...(owner && { owner: optionalId(owner, 'owner') }),
          ...(percent && { percent }),
          ...(description && { description }),
          ...(status && { status }),
        },
      }, {
        token,
        baseUrl: instance_url,
      });

      return response.deal;
    } catch (error) {
      throw new ActiveCampaignError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: CreateUpdateDealResponseType,
});

export default createContact;
