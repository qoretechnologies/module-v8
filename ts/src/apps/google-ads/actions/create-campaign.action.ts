// Copyright 2026 Qore Technologies, s.r.o.
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { GoogleAdsMessage, GoogleAdsMutateOperation } from '../client';
import { GOOGLE_ADS_APP_NAME, GoogleAdsError } from '../constants';
import {
  CUSTOMER_ID_OPTION,
  getGoogleAdsCustomerFromContext,
  getGoogleAdsErrorMessage,
  toMicros,
} from '../helpers/constants';
import { getGivenOption } from '../../../global/helpers/given-option';

const action = 'create_campaign';

const options = {
  ...CUSTOMER_ID_OPTION,
  name: {
    type: 'string',
    required: true,
  },
  channel_type: {
    type: 'string',
    required: true,
    allowed_values: [
      { value: 'SEARCH', display_name: 'Search' },
      { value: 'DISPLAY', display_name: 'Display' },
      { value: 'SHOPPING', display_name: 'Shopping' },
      { value: 'VIDEO', display_name: 'Video' },
      { value: 'PERFORMANCE_MAX', display_name: 'Performance Max' },
    ],
  },
  status: {
    type: 'string',
    required: false,
    default_value: 'PAUSED',
    allowed_values: [
      { value: 'ENABLED', display_name: 'Enabled' },
      { value: 'PAUSED', display_name: 'Paused' },
    ],
  },
  daily_budget: {
    type: 'float',
    required: true,
  },
  bidding_strategy: {
    type: 'string',
    required: true,
    allowed_values: [
      { value: 'MAXIMIZE_CONVERSIONS', display_name: 'Maximize Conversions' },
      { value: 'MAXIMIZE_CONVERSION_VALUE', display_name: 'Maximize Conversion Value' },
      { value: 'MAXIMIZE_CLICKS', display_name: 'Maximize Clicks' },
      { value: 'MANUAL_CPC', display_name: 'Manual CPC' },
      { value: 'TARGET_IMPRESSION_SHARE', display_name: 'Target Impression Share' },
    ],
  },
  // no default: the statement is the advertiser's own
  contains_eu_political_advertising: {
    type: 'string',
    required: true,
    allowed_values: [
      {
        value: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        display_name: 'Does not contain EU political advertising',
      },
      {
        value: 'CONTAINS_EU_POLITICAL_ADVERTISING',
        display_name: 'Contains EU political advertising',
      },
    ],
  },
  target_google_search: {
    type: 'bool',
    required: false,
    default_value: true,
  },
  target_search_network: {
    type: 'bool',
    required: false,
    default_value: true,
  },
} satisfies TQoreOptions;

const createCampaign = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_ADS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { customer } = getGoogleAdsCustomerFromContext({ ...context, opts: obj } as any, [
      'name',
      'channel_type',
      'daily_budget',
      'bidding_strategy',
      'contains_eu_political_advertising',
    ]);

    const {
      name,
      channel_type,
      status = 'PAUSED',
      daily_budget,
      bidding_strategy,
      contains_eu_political_advertising,
    } = obj || {};

    if (
      !name ||
      !channel_type ||
      daily_budget === undefined ||
      daily_budget === null ||
      !bidding_strategy ||
      !contains_eu_political_advertising
    ) {
      throw new GoogleAdsError(
        'Name, channel type, daily budget, bidding strategy, and the statement on EU political advertising are required'
      );
    }

    // both are on without the option
    const target_google_search =
      getGivenOption(obj, 'target_google_search', 'target Google Search', GoogleAdsError) ?? true;
    const target_search_network =
      getGivenOption(obj, 'target_search_network', 'target the search network', GoogleAdsError) ??
      true;

    const customerId = customer.customer_id;

    try {
      const budgetOperation: GoogleAdsMutateOperation = {
        entity: 'campaign_budget',
        operation: 'create',
        resource: {
          resource_name: `customers/${customerId}/campaignBudgets/-1`,
          name: `${name} Budget`,
          amount_micros: toMicros(daily_budget),
          delivery_method: 'STANDARD',
          explicitly_shared: false,
        },
      };

      const campaignResource: GoogleAdsMessage = {
        name,
        advertising_channel_type: channel_type,
        contains_eu_political_advertising,
        status: status || 'PAUSED',
        campaign_budget: `customers/${customerId}/campaignBudgets/-1`,
        network_settings: {
          target_google_search,
          target_search_network,
          target_content_network: false,
          target_partner_search_network: false,
        },
      };

      // Set bidding strategy
      switch (bidding_strategy) {
        case 'MAXIMIZE_CONVERSIONS':
          campaignResource.maximize_conversions = {};
          break;
        case 'MAXIMIZE_CONVERSION_VALUE':
          campaignResource.maximize_conversion_value = {};
          break;
        case 'MAXIMIZE_CLICKS':
          campaignResource.target_spend = {};
          break;
        case 'MANUAL_CPC':
          campaignResource.manual_cpc = { enhanced_cpc_enabled: false };
          break;
        case 'TARGET_IMPRESSION_SHARE':
          campaignResource.target_impression_share = {
            location: 'ANYWHERE_ON_PAGE',
          };
          break;
        default:
          throw new GoogleAdsError(`Unsupported bidding strategy: ${bidding_strategy}`);
      }

      const campaignOperation: GoogleAdsMutateOperation = {
        entity: 'campaign',
        operation: 'create',
        resource: campaignResource,
      };

      const response = await customer.mutateResources([budgetOperation, campaignOperation]);

      const campaignResourceName = response.mutate_operation_responses?.find(
        (r) => r.campaign_result?.resource_name
      )?.campaign_result?.resource_name;

      return {
        resource_name: campaignResourceName ?? '',
        campaign_name: name,
        status: status,
        channel_type: channel_type,
        daily_budget: daily_budget,
        bidding_strategy: bidding_strategy,
      };
    } catch (error: unknown) {
      if (error instanceof GoogleAdsError) {
        throw error;
      }
      const message = getGoogleAdsErrorMessage(error);
      throw new GoogleAdsError(`Failed to create campaign: ${message}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      resource_name: { type: 'string' },
      campaign_name: { type: 'string' },
      status: { type: 'string' },
      channel_type: { type: 'string' },
      daily_budget: { type: 'float' },
      bidding_strategy: { type: 'string' },
    },
  },
});

export default createCampaign;
