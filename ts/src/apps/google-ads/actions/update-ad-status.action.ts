// Copyright 2026 Qore Technologies, s.r.o.
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { GoogleAdsMessage, GoogleAdsMutateOperation } from '../client';
import { GOOGLE_ADS_APP_NAME, GoogleAdsError } from '../constants';
import {
  CUSTOMER_ID_OPTION,
  getGoogleAdsCustomerFromContext,
  getGoogleAdsErrorMessage,
} from '../helpers/constants';
import { getGoogleAdsAdGroupAllowedValues } from '../helpers/get-ad-group-allowed-values';
import { getGoogleAdsAdAllowedValues } from '../helpers/get-ad-allowed-values';
import { googleAdsId } from '../helpers/typed-id';

const action = 'update_ad_status';

const options = {
  ...CUSTOMER_ID_OPTION,
  ad_group_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getGoogleAdsAdGroupAllowedValues,
    depends_on: ['customer_id'],
    on_change: ['refetch'],
  },
  ad_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getGoogleAdsAdAllowedValues,
    depends_on: ['customer_id'],
  },
  status: {
    type: 'string',
    required: true,
    allowed_values: [
      { value: 'ENABLED', display_name: 'Enabled' },
      { value: 'PAUSED', display_name: 'Paused' },
      { value: 'REMOVED', display_name: 'Removed' },
    ],
  },
} satisfies TQoreOptions;

const updateAdStatus = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_ADS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { customer } = getGoogleAdsCustomerFromContext({ ...context, opts: obj } as any, [
      'ad_group_id',
      'ad_id',
      'status',
    ]);

    const { ad_group_id, ad_id, status } = obj || {};

    if (!ad_group_id) {
      throw new GoogleAdsError('Ad group ID is required');
    }

    if (!ad_id) {
      throw new GoogleAdsError('Ad ID is required');
    }

    if (!status) {
      throw new GoogleAdsError('Status is required');
    }

    const customerId = customer.customer_id;
    const adGroupId = googleAdsId(ad_group_id, 'ad_group_id');
    const adId = googleAdsId(ad_id, 'ad_id');

    try {
      const resource: GoogleAdsMessage = {
        resource_name: `customers/${customerId}/adGroupAds/${adGroupId}~${adId}`,
        status,
      };

      const mutation: GoogleAdsMutateOperation = {
        entity: 'ad_group_ad',
        operation: 'update',
        resource,
      };

      const response = await customer.mutateResources([mutation]);

      const resourceName = response.mutate_operation_responses?.find(
        (r) => r.ad_group_ad_result?.resource_name
      )?.ad_group_ad_result?.resource_name;

      return {
        resource_name: resourceName ?? '',
        ad_group_id,
        ad_id,
        status,
      };
    } catch (error: unknown) {
      if (error instanceof GoogleAdsError) {
        throw error;
      }
      const message = getGoogleAdsErrorMessage(error);
      throw new GoogleAdsError(`Failed to update ad status: ${message}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      resource_name: { type: 'string' },
      ad_group_id: { type: 'string' },
      ad_id: { type: 'string' },
      status: { type: 'string' },
    },
  },
});

export default updateAdStatus;
