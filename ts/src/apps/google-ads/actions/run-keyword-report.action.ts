// Copyright 2026 Qore Technologies, s.r.o.
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { GOOGLE_ADS_APP_NAME, GoogleAdsError } from '../constants';
import {
  CUSTOMER_ID_OPTION,
  fromMicros,
  getGoogleAdsCustomerFromContext,
  getGoogleAdsErrorMessage,
} from '../helpers/constants';
import { getGoogleAdsCampaignAllowedValues } from '../helpers/get-campaign-allowed-values';
import { getGoogleAdsAdGroupAllowedValues } from '../helpers/get-ad-group-allowed-values';
import { getGoogleAdsDateRangeCondition } from '../helpers/get-date-range-condition';
import { googleAdsId } from '../helpers/typed-id';

const action = 'run_keyword_report';

const DATE_RANGE_ALLOWED_VALUES = [
  { display_name: 'Last 7 Days', value: 'LAST_7_DAYS' },
  { display_name: 'Last 14 Days', value: 'LAST_14_DAYS' },
  { display_name: 'Last 30 Days', value: 'LAST_30_DAYS' },
  { display_name: 'This Month', value: 'THIS_MONTH' },
  { display_name: 'Last Month', value: 'LAST_MONTH' },
  { display_name: 'Custom', value: 'CUSTOM' },
];

const options = {
  ...CUSTOMER_ID_OPTION,
  campaign_id: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getGoogleAdsCampaignAllowedValues,
    depends_on: ['customer_id'],
    on_change: ['refetch'],
  },
  ad_group_id: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getGoogleAdsAdGroupAllowedValues,
    depends_on: ['customer_id'],
  },
  date_range: {
    type: 'string',
    required: true,
    default_value: 'LAST_30_DAYS',
    allowed_values: DATE_RANGE_ALLOWED_VALUES,
  },
  start_date: {
    type: 'softstring',
    required: false,
  },
  end_date: {
    type: 'softstring',
    required: false,
  },
  limit: {
    type: 'integer',
    required: false,
    default_value: 100,
  },
} satisfies TQoreOptions;

const runKeywordReport = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_ADS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { customer } = getGoogleAdsCustomerFromContext({ ...context, opts: obj } as any);

    const { campaign_id, ad_group_id, date_range, start_date, end_date, limit = 100 } = obj || {};

    try {
      const whereClauses: string[] = [];

      if (campaign_id) {
        whereClauses.push(`campaign.id = ${googleAdsId(campaign_id, 'campaign_id')}`);
      }

      if (ad_group_id) {
        whereClauses.push(`ad_group.id = ${googleAdsId(ad_group_id, 'ad_group_id')}`);
      }

      const dates = getGoogleAdsDateRangeCondition(date_range, start_date, end_date);
      if (dates) {
        whereClauses.push(dates);
      }

      const whereClause = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

      const query = `
        SELECT
          ad_group_criterion.keyword.text,
          ad_group_criterion.keyword.match_type,
          ad_group_criterion.status,
          campaign.name,
          ad_group.name,
          metrics.clicks,
          metrics.impressions,
          metrics.cost_micros,
          metrics.conversions,
          metrics.ctr,
          metrics.average_cpc
        FROM keyword_view
        ${whereClause}
        ORDER BY ad_group_criterion.keyword.text ASC
        LIMIT ${limit}
      `;

      const results = await customer.query(query);

      return results.map((row) => ({
        keyword_text: row.ad_group_criterion?.keyword?.text ?? '',
        match_type: row.ad_group_criterion?.keyword?.match_type ?? '',
        status: row.ad_group_criterion?.status ?? '',
        campaign_name: row.campaign?.name ?? '',
        ad_group_name: row.ad_group?.name ?? '',
        clicks: Number(row.metrics?.clicks ?? 0),
        impressions: Number(row.metrics?.impressions ?? 0),
        cost: row.metrics?.cost_micros ? fromMicros(row.metrics.cost_micros) : 0,
        conversions: Number(row.metrics?.conversions ?? 0),
        ctr: Number(row.metrics?.ctr ?? 0),
        average_cpc: row.metrics?.average_cpc ? fromMicros(row.metrics.average_cpc) : 0,
      }));
    } catch (error: unknown) {
      const message = getGoogleAdsErrorMessage(error);
      throw new GoogleAdsError(`Failed to run keyword report: ${message}`);
    }
  },
  response_type: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        keyword_text: { type: 'string' },
        match_type: { type: 'string' },
        status: { type: 'string' },
        campaign_name: { type: 'string' },
        ad_group_name: { type: 'string' },
        clicks: { type: 'integer' },
        impressions: { type: 'integer' },
        cost: { type: 'float' },
        conversions: { type: 'float' },
        ctr: { type: 'float' },
        average_cpc: { type: 'float' },
      },
    },
  },
});

export default runKeywordReport;
