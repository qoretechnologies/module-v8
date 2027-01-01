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
import { getGoogleAdsAdGroupAllowedValues } from '../helpers/get-ad-group-allowed-values';
import { getGoogleAdsKeywordAllowedValues } from '../helpers/get-keyword-allowed-values';
import { googleAdsId } from '../helpers/typed-id';

const action = 'update_keyword';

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
  criterion_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getGoogleAdsKeywordAllowedValues,
    depends_on: ['customer_id'],
  },
  status: {
    type: 'string',
    required: false,
    required_groups: ['update_field'],
    allowed_values: [
      { value: 'ENABLED', display_name: 'Enabled' },
      { value: 'PAUSED', display_name: 'Paused' },
      { value: 'REMOVED', display_name: 'Removed' },
    ],
  },
  cpc_bid: {
    type: 'float',
    required: false,
    required_groups: ['update_field'],
  },
} satisfies TQoreOptions;

const STATUSES = ['ENABLED', 'PAUSED', 'REMOVED'];

const updateKeyword = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_ADS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { customer } = getGoogleAdsCustomerFromContext({ ...context, opts: obj } as any);

    const { ad_group_id, criterion_id, status, cpc_bid } = obj || {};

    if (!ad_group_id) {
      throw new GoogleAdsError('Ad group ID is required');
    }

    if (!criterion_id) {
      throw new GoogleAdsError('Criterion ID is required');
    }

    if (status !== undefined && status !== null && !STATUSES.includes(status)) {
      throw new GoogleAdsError(`The status must be one of ${STATUSES.join(', ')}; got "${status}"`);
    }

    if (!status && (cpc_bid === undefined || cpc_bid === null)) {
      throw new GoogleAdsError('At least one field to update (status or cpc_bid) is required');
    }

    const customerId = customer.customer_id;
    const adGroupId = googleAdsId(ad_group_id, 'ad_group_id');
    const criterionId = googleAdsId(criterion_id, 'criterion_id');

    try {
      const resource: GoogleAdsMessage = {
        resource_name: `customers/${customerId}/adGroupCriteria/${adGroupId}~${criterionId}`,
      };

      if (status) {
        resource.status = status;
      }

      if (cpc_bid !== undefined && cpc_bid !== null) {
        resource.cpc_bid_micros = toMicros(cpc_bid);
      }

      const mutation: GoogleAdsMutateOperation = {
        entity: 'ad_group_criterion',
        operation: 'update',
        resource,
      };

      const response = await customer.mutateResources([mutation]);

      return {
        resource_name:
          response.mutate_operation_responses?.[0]?.ad_group_criterion_result?.resource_name ?? '',
        success: true,
      };
    } catch (error: unknown) {
      const message = getGoogleAdsErrorMessage(error);
      throw new GoogleAdsError(`Failed to update keyword: ${message}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      resource_name: { type: 'string' },
      success: { type: 'bool' },
    },
  },
});

export default updateKeyword;
