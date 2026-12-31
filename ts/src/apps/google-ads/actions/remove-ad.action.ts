// Copyright 2026 Qore Technologies, s.r.o.
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { GoogleAdsMutateOperation } from '../client';
import { GOOGLE_ADS_APP_NAME, GoogleAdsError } from '../constants';
import {
  CUSTOMER_ID_OPTION,
  getGoogleAdsCustomerFromContext,
  getGoogleAdsErrorMessage,
} from '../helpers/constants';
import { getGoogleAdsAdGroupAllowedValues } from '../helpers/get-ad-group-allowed-values';
import { getGoogleAdsAdAllowedValues } from '../helpers/get-ad-allowed-values';
import { googleAdsId } from '../helpers/typed-id';

const action = 'remove_ad';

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
} satisfies TQoreOptions;

const removeAd = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_ADS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { customer } = getGoogleAdsCustomerFromContext({ ...context, opts: obj } as any, [
      'ad_group_id',
      'ad_id',
    ]);

    const { ad_group_id, ad_id } = obj || {};

    if (!ad_group_id) {
      throw new GoogleAdsError('Ad group ID is required');
    }

    if (!ad_id) {
      throw new GoogleAdsError('Ad ID is required');
    }

    const customerId = customer.customer_id;
    const adGroupId = googleAdsId(ad_group_id, 'ad_group_id');
    const adId = googleAdsId(ad_id, 'ad_id');

    try {
      const mutation: GoogleAdsMutateOperation = {
        entity: 'ad_group_ad',
        operation: 'remove',
        resource: `customers/${customerId}/adGroupAds/${adGroupId}~${adId}`,
      };

      await customer.mutateResources([mutation]);

      return {
        ad_group_id,
        ad_id,
        removed: true,
      };
    } catch (error: unknown) {
      if (error instanceof GoogleAdsError) {
        throw error;
      }
      const message = getGoogleAdsErrorMessage(error);
      throw new GoogleAdsError(`Failed to remove ad: ${message}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      ad_group_id: { type: 'string' },
      ad_id: { type: 'string' },
      removed: { type: 'bool' },
    },
  },
});

export default removeAd;
