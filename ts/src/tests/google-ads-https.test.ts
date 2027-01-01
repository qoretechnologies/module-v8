// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// Every Google Ads action sends the HTTPS request that Google documents for the version of the API that the application
// uses (qoretechnologies/module-v8#415). All values are invented, and no request leaves the process.

import { createHash } from 'crypto';
import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import googleAds from '../apps/google-ads';
import * as actions from '../apps/google-ads/actions';
import { GoogleAdsCustomer } from '../apps/google-ads/client';
import { GOOGLE_ADS_REQUEST_TIMEOUT, GoogleAdsError } from '../apps/google-ads/constants';
import { getGoogleAdsAdAllowedValues } from '../apps/google-ads/helpers/get-ad-allowed-values';
import { getGoogleAdsAdGroupAllowedValues } from '../apps/google-ads/helpers/get-ad-group-allowed-values';
import { getGoogleAdsBiddingStrategyAllowedValues } from '../apps/google-ads/helpers/get-bidding-strategy-allowed-values';
import { getGoogleAdsBudgetAllowedValues } from '../apps/google-ads/helpers/get-budget-allowed-values';
import { getGoogleAdsCampaignAllowedValues } from '../apps/google-ads/helpers/get-campaign-allowed-values';
import { getGoogleAdsConversionActionAllowedValues } from '../apps/google-ads/helpers/get-conversion-action-allowed-values';
import { getGoogleAdsCustomerAllowedValues } from '../apps/google-ads/helpers/get-customer-allowed-values';
import { getGoogleAdsCustomerListAllowedValues } from '../apps/google-ads/helpers/get-customer-list-allowed-values';
import { getGoogleAdsKeywordAllowedValues } from '../apps/google-ads/helpers/get-keyword-allowed-values';
import { NewLeadFormSubmission } from '../apps/google-ads/triggers';

type TBody = Record<string, any>;
type TActionName = keyof typeof actions;

interface SentRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: TBody;
}

const API = 'https://googleads.googleapis.com/v26/';
const ACCOUNT = 'customers/1234567890';
const JOB = `${ACCOUNT}/offlineUserDataJobs/99`;

// the SHA-256 of made.up@example.com and of +420000000000, which are sent instead of the values
const EMAIL = 'b243edbd16ab1d6bb609affde7e103eb7df719dcf30d40f8001edd47ec576f95';
const PHONE = 'a5e5521b6746f577ef156890440d0298456b03f7c7808d13ca8b4aff745c5b28';
const WHEN = '2026-12-01 12:00:00+01:00';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const connection = { token: 'made-up-token', developer_token: 'made-up-developer-token' };

describe('Google Ads over HTTPS', () => {
  let sent: SentRequest[];
  let answers: Response[];

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=UTF-8' },
    });

  beforeEach(() => {
    sent = [];
    answers = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      sent.push({
        method: init?.method ?? 'GET',
        url: String(url),
        headers: init?.headers as Record<string, string>,
        ...(init?.body !== undefined && { body: JSON.parse(String(init.body)) }),
      });
      return answers.shift() ?? json({});
    });
  });
  afterEach(() => jest.restoreAllMocks());

  // calls an action as the module does: the options' values are the first argument, the context has the connection's
  const call = (name: TActionName, options: TBody, conn_opts: TBody = connection) =>
    (actions[name] as unknown as IQoreAppActionWithFunction).api_function(
      { customer_id: '123-456-7890', ...options },
      undefined,
      { conn_opts } as any
    );

  // the text of a query without its line breaks and indentation
  const queryText = (request: SentRequest) => request.body?.query.replace(/\s+/g, ' ').trim();

  // ─── The actions that read ─────────────────────────────────────────────

  const metrics = { clicks: '5', impressions: '10', costMicros: '2500000', conversions: 1.5 };

  const readingActions: [TActionName, TBody, string, TBody, TBody][] = [
    [
      'GetCustomerInfo',
      {},
      'FROM customer LIMIT 1',
      {
        customer: {
          resourceName: ACCOUNT,
          id: '1234567890',
          descriptiveName: 'Made up',
          currencyCode: 'EUR',
          timeZone: 'Europe/Prague',
        },
      },
      {
        id: '1234567890',
        descriptive_name: 'Made up',
        currency_code: 'EUR',
        time_zone: 'Europe/Prague',
      },
    ],
    [
      'GetCampaign',
      { campaign_id: '11' },
      'FROM campaign WHERE campaign.id = 11',
      {
        campaign: {
          id: '11',
          name: 'Shoes',
          status: 'ENABLED',
          advertisingChannelType: 'SEARCH',
          biddingStrategyType: 'MANUAL_CPC',
          startDateTime: '2026-12-01 00:00:00',
          servingStatus: 'SERVING',
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true },
        },
        campaignBudget: { amountMicros: '5000000', name: 'Daily', deliveryMethod: 'STANDARD' },
        metrics: { ...metrics, ctr: 0.5, averageCpc: 500000, averageCpm: 250000000 },
      },
      {
        id: '11',
        name: 'Shoes',
        status: 'ENABLED',
        advertising_channel_type: 'SEARCH',
        bidding_strategy_type: 'MANUAL_CPC',
        start_date: '2026-12-01 00:00:00',
        end_date: null,
        serving_status: 'SERVING',
        target_google_search: true,
        target_search_network: true,
        target_content_network: false,
        budget_name: 'Daily',
        daily_budget: 5,
        budget_delivery_method: 'STANDARD',
        clicks: 5,
        impressions: 10,
        cost: 2.5,
        conversions: 1.5,
        ctr: 0.5,
        average_cpc: 0.5,
        average_cpm: 250,
      },
    ],
    [
      'ListCampaigns',
      { status_filter: 'ENABLED', date_range: 'LAST_7_DAYS', limit: 3 },
      "FROM campaign WHERE campaign.status != 'REMOVED' AND campaign.status = 'ENABLED' AND segments.date DURING LAST_7_DAYS ORDER BY campaign.name ASC LIMIT 3",
      {
        campaign: { id: '11', name: 'Shoes', status: 'ENABLED', advertisingChannelType: 'SEARCH' },
        campaignBudget: { amountMicros: '5000000' },
        metrics,
      },
      {
        id: '11',
        name: 'Shoes',
        status: 'ENABLED',
        advertising_channel_type: 'SEARCH',
        daily_budget: 5,
        clicks: 5,
        impressions: 10,
        cost: 2.5,
        conversions: 1.5,
      },
    ],
    [
      'ListAdGroups',
      { campaign_id: '11' },
      "FROM ad_group WHERE ad_group.status != 'REMOVED' AND campaign.id = 11 ORDER BY ad_group.name ASC LIMIT 100",
      {
        adGroup: {
          id: '22',
          name: 'Boots',
          status: 'PAUSED',
          type: 'SEARCH_STANDARD',
          cpcBidMicros: '1500000',
        },
        campaign: { name: 'Shoes' },
        metrics,
      },
      {
        id: '22',
        name: 'Boots',
        status: 'PAUSED',
        type: 'SEARCH_STANDARD',
        cpc_bid: 1.5,
        campaign_name: 'Shoes',
        clicks: 5,
        impressions: 10,
        cost: 2.5,
      },
    ],
    [
      'ListAds',
      { ad_group_id: '22' },
      'ad_group.id = 22',
      {
        adGroupAd: {
          ad: { id: '33', type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://example.com'] },
          status: 'ENABLED',
        },
        adGroup: { id: '22', name: 'Boots' },
        campaign: { id: '11', name: 'Shoes' },
        metrics,
      },
      {
        ad_id: '33',
        ad_type: 'RESPONSIVE_SEARCH_AD',
        final_urls: ['https://example.com'],
        status: 'ENABLED',
        ad_group_id: '22',
        ad_group_name: 'Boots',
        campaign_id: '11',
        campaign_name: 'Shoes',
        clicks: 5,
        impressions: 10,
        cost: 2.5,
      },
    ],
    [
      'ListKeywords',
      { ad_group_id: '22' },
      'ad_group.id = 22',
      {
        adGroupCriterion: {
          criterionId: '44',
          status: 'ENABLED',
          cpcBidMicros: '1500000',
          keyword: { text: 'winter boots', matchType: 'EXACT' },
        },
        adGroup: { name: 'Boots' },
        campaign: { name: 'Shoes' },
        metrics: { ...metrics, averageCpc: 500000 },
      },
      {
        keyword_text: 'winter boots',
        match_type: 'EXACT',
        status: 'ENABLED',
        criterion_id: '44',
        cpc_bid: 1.5,
        campaign_name: 'Shoes',
        ad_group_name: 'Boots',
        clicks: 5,
        impressions: 10,
        average_cpc: 0.5,
        conversions: 1.5,
      },
    ],
    [
      'ListBudgets',
      {},
      'FROM campaign_budget',
      {
        campaignBudget: {
          id: '55',
          name: 'Daily',
          amountMicros: '5000000',
          status: 'ENABLED',
          deliveryMethod: 'STANDARD',
        },
      },
      {
        id: '55',
        name: 'Daily',
        daily_amount: 5,
        status: 'ENABLED',
        delivery_method: 'STANDARD',
      },
    ],
    [
      'ListBiddingStrategies',
      {},
      'FROM bidding_strategy',
      {
        biddingStrategy: { id: '66', name: 'Per sale', type: 'TARGET_CPA', status: 'ENABLED' },
      },
      { id: '66', name: 'Per sale', type: 'TARGET_CPA', status: 'ENABLED' },
    ],
    [
      'RunCampaignReport',
      { date_range: 'LAST_30_DAYS' },
      'segments.date DURING LAST_30_DAYS',
      {
        campaign: { id: '11', name: 'Shoes', status: 'ENABLED', advertisingChannelType: 'SEARCH' },
        metrics: {
          ...metrics,
          allConversions: 2.5,
          ctr: 0.5,
          averageCpc: 500000,
          averageCpm: 250000000,
          conversionsValue: 99.5,
        },
      },
      {
        campaign_id: '11',
        campaign_name: 'Shoes',
        status: 'ENABLED',
        advertising_channel_type: 'SEARCH',
        clicks: 5,
        impressions: 10,
        cost: 2.5,
        conversions: 1.5,
        all_conversions: 2.5,
        ctr: 0.5,
        average_cpc: 0.5,
        average_cpm: 250,
        conversions_value: 99.5,
      },
    ],
    [
      'RunAdGroupReport',
      { campaign_id: '11', date_range: 'LAST_30_DAYS' },
      "WHERE ad_group.status != 'REMOVED' AND campaign.id = 11 AND segments.date DURING LAST_30_DAYS",
      {
        adGroup: { id: '22', name: 'Boots', status: 'ENABLED' },
        campaign: { id: '11', name: 'Shoes' },
        metrics: { ...metrics, ctr: 0.5, averageCpc: 500000 },
      },
      {
        ad_group_id: '22',
        ad_group_name: 'Boots',
        ad_group_status: 'ENABLED',
        campaign_id: '11',
        campaign_name: 'Shoes',
        clicks: 5,
        impressions: 10,
        cost: 2.5,
        conversions: 1.5,
        ctr: 0.5,
        average_cpc: 0.5,
      },
    ],
    [
      'RunKeywordReport',
      { ad_group_id: '22', date_range: 'LAST_30_DAYS' },
      'ad_group.id = 22 AND segments.date DURING LAST_30_DAYS',
      {
        adGroupCriterion: {
          keyword: { text: 'winter boots', matchType: 'PHRASE' },
          status: 'ENABLED',
        },
        campaign: { name: 'Shoes' },
        adGroup: { name: 'Boots' },
        metrics: { ...metrics, ctr: 0.5, averageCpc: 500000 },
      },
      {
        keyword_text: 'winter boots',
        match_type: 'PHRASE',
        status: 'ENABLED',
        campaign_name: 'Shoes',
        ad_group_name: 'Boots',
        clicks: 5,
        impressions: 10,
        cost: 2.5,
        conversions: 1.5,
        ctr: 0.5,
        average_cpc: 0.5,
      },
    ],
    [
      'RunCustomReport',
      {
        query:
          'SELECT conversion_action.google_analytics_4_settings.event_name FROM conversion_action',
      },
      'SELECT conversion_action.google_analytics_4_settings.event_name FROM conversion_action',
      {
        conversionAction: {
          resourceName: `${ACCOUNT}/conversionActions/77`,
          googleAnalytics4Settings: { eventName: 'purchase' },
        },
        metrics: { videoQuartileP100Rate: 0.25 },
      },
      {
        conversion_action: {
          resource_name: `${ACCOUNT}/conversionActions/77`,
          google_analytics_4_settings: { event_name: 'purchase' },
        },
        metrics: { video_quartile_p100_rate: 0.25 },
      },
    ],
    [
      'ListConversionActions',
      {},
      'FROM conversion_action',
      {
        conversionAction: {
          id: '77',
          name: 'Sale',
          type: 'UPLOAD_CLICKS',
          status: 'ENABLED',
          category: 'PURCHASE',
        },
      },
      { id: '77', name: 'Sale', type: 'UPLOAD_CLICKS', status: 'ENABLED', category: 'PURCHASE' },
    ],
    [
      'ListCustomerLists',
      {},
      'FROM user_list',
      {
        userList: {
          id: '88',
          name: 'Buyers',
          description: 'Bought once',
          membershipStatus: 'OPEN',
          sizeForDisplay: '120',
          sizeForSearch: '100',
          type: 'CRM_BASED',
        },
      },
      {
        id: '88',
        name: 'Buyers',
        description: 'Bought once',
        membership_status: 'OPEN',
        size_for_display: '120',
        size_for_search: '100',
        type: 'CRM_BASED',
      },
    ],
  ];

  it.each(readingActions)(
    '%s sends its query and returns the values of the answer',
    async (name, options, query, row, result) => {
      answers.push(json({ results: [row] }));

      const value = await call(name, options);

      expect(value).toEqual(['GetCustomerInfo', 'GetCampaign'].includes(name) ? result : [result]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ method: 'POST', url: `${API}${ACCOUNT}/googleAds:search` });
      expect(Object.keys(sent[0].body ?? {})).toEqual(['query']);
      expect(queryText(sent[0])).toMatch(/^SELECT /);
      expect(queryText(sent[0])).toContain(query);
    }
  );

  // ─── The actions that change something ─────────────────────────────────

  // the operations of the request, and the result's key and resource name in the answer
  const changes: [string, TActionName, TBody, TBody[], [string, string], TBody][] = [
    [
      'a campaign with its budget',
      'CreateCampaign',
      {
        name: 'Shoes',
        channel_type: 'SEARCH',
        daily_budget: 5.25,
        bidding_strategy: 'MANUAL_CPC',
        contains_eu_political_advertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        target_search_network: false,
      },
      [
        {
          campaignBudgetOperation: {
            create: {
              resourceName: `${ACCOUNT}/campaignBudgets/-1`,
              name: 'Shoes Budget',
              amountMicros: 5250000,
              deliveryMethod: 'STANDARD',
              explicitlyShared: false,
            },
          },
        },
        {
          campaignOperation: {
            create: {
              name: 'Shoes',
              advertisingChannelType: 'SEARCH',
              containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
              status: 'PAUSED',
              campaignBudget: `${ACCOUNT}/campaignBudgets/-1`,
              networkSettings: {
                targetGoogleSearch: true,
                targetSearchNetwork: false,
                targetContentNetwork: false,
                targetPartnerSearchNetwork: false,
              },
              manualCpc: { enhancedCpcEnabled: false },
            },
          },
        },
      ],
      ['campaignResult', `${ACCOUNT}/campaigns/11`],
      {
        resource_name: `${ACCOUNT}/campaigns/11`,
        campaign_name: 'Shoes',
        status: 'PAUSED',
        channel_type: 'SEARCH',
        daily_budget: 5.25,
        bidding_strategy: 'MANUAL_CPC',
      },
    ],
    [
      'the name and the status',
      'UpdateCampaign',
      { campaign_id: '11', name: 'Boots', status: 'ENABLED' },
      [
        {
          campaignOperation: {
            update: { resourceName: `${ACCOUNT}/campaigns/11`, name: 'Boots', status: 'ENABLED' },
            updateMask: 'name,status',
          },
        },
      ],
      ['campaignResult', `${ACCOUNT}/campaigns/11`],
      {
        resource_name: `${ACCOUNT}/campaigns/11`,
        campaign_id: '11',
        name: 'Boots',
        status: 'ENABLED',
      },
    ],
    [
      'a campaign',
      'RemoveCampaign',
      { campaign_id: '11' },
      [{ campaignOperation: { remove: `${ACCOUNT}/campaigns/11` } }],
      ['campaignResult', `${ACCOUNT}/campaigns/11`],
      { resource_name: `${ACCOUNT}/campaigns/11`, campaign_id: '11', removed: true },
    ],
    [
      'an ad group',
      'CreateAdGroup',
      { campaign_id: '11', name: 'Boots', cpc_bid: 1.5 },
      [
        {
          adGroupOperation: {
            create: {
              campaign: `${ACCOUNT}/campaigns/11`,
              name: 'Boots',
              type: 'SEARCH_STANDARD',
              status: 'PAUSED',
              cpcBidMicros: 1500000,
            },
          },
        },
      ],
      ['adGroupResult', `${ACCOUNT}/adGroups/22`],
      {
        resource_name: `${ACCOUNT}/adGroups/22`,
        name: 'Boots',
        type: 'SEARCH_STANDARD',
        status: 'PAUSED',
        cpc_bid: 1.5,
        campaign_id: '11',
      },
    ],
    [
      'the bid only',
      'UpdateAdGroup',
      { ad_group_id: '22', cpc_bid: 2 },
      [
        {
          adGroupOperation: {
            update: { resourceName: `${ACCOUNT}/adGroups/22`, cpcBidMicros: 2000000 },
            updateMask: 'cpcBidMicros',
          },
        },
      ],
      ['adGroupResult', `${ACCOUNT}/adGroups/22`],
      {
        resource_name: `${ACCOUNT}/adGroups/22`,
        ad_group_id: '22',
        updated_fields: { cpc_bid: 2 },
      },
    ],
    [
      'an ad group',
      'RemoveAdGroup',
      { ad_group_id: '22' },
      [{ adGroupOperation: { remove: `${ACCOUNT}/adGroups/22` } }],
      ['adGroupResult', `${ACCOUNT}/adGroups/22`],
      { ad_group_id: '22', removed: true },
    ],
    [
      'an ad with its texts',
      'CreateResponsiveSearchAd',
      {
        ad_group_id: '22',
        headlines: ['one', 'two', 'three'],
        descriptions: ['first', 'second'],
        final_urls: ['https://example.com/?a=1&b=2'],
        path1: 'winter',
      },
      [
        {
          adGroupAdOperation: {
            create: {
              adGroup: `${ACCOUNT}/adGroups/22`,
              status: 'PAUSED',
              ad: {
                responsiveSearchAd: {
                  headlines: [{ text: 'one' }, { text: 'two' }, { text: 'three' }],
                  descriptions: [{ text: 'first' }, { text: 'second' }],
                  path1: 'winter',
                },
                finalUrls: ['https://example.com/?a=1&b=2'],
              },
            },
          },
        },
      ],
      ['adGroupAdResult', `${ACCOUNT}/adGroupAds/22~33`],
      { resource_name: `${ACCOUNT}/adGroupAds/22~33`, ad_group_id: '22', path1: 'winter' },
    ],
    [
      'the status',
      'UpdateAdStatus',
      { ad_group_id: '22', ad_id: '33', status: 'PAUSED' },
      [
        {
          adGroupAdOperation: {
            update: { resourceName: `${ACCOUNT}/adGroupAds/22~33`, status: 'PAUSED' },
            updateMask: 'status',
          },
        },
      ],
      ['adGroupAdResult', `${ACCOUNT}/adGroupAds/22~33`],
      {
        resource_name: `${ACCOUNT}/adGroupAds/22~33`,
        ad_group_id: '22',
        ad_id: '33',
        status: 'PAUSED',
      },
    ],
    [
      'an ad',
      'RemoveAd',
      { ad_group_id: '22', ad_id: '33' },
      [{ adGroupAdOperation: { remove: `${ACCOUNT}/adGroupAds/22~33` } }],
      ['adGroupAdResult', `${ACCOUNT}/adGroupAds/22~33`],
      { ad_group_id: '22', ad_id: '33', removed: true },
    ],
    [
      'keywords, one with its own bid',
      'AddKeywords',
      {
        ad_group_id: '22',
        keywords: [
          { text: 'winter boots', match_type: 'EXACT', cpc_bid: 1.5 },
          { text: 'boots', match_type: 'BROAD' },
        ],
      },
      [
        {
          adGroupCriterionOperation: {
            create: {
              adGroup: `${ACCOUNT}/adGroups/22`,
              keyword: { text: 'winter boots', matchType: 'EXACT' },
              status: 'ENABLED',
              cpcBidMicros: 1500000,
            },
          },
        },
        {
          adGroupCriterionOperation: {
            create: {
              adGroup: `${ACCOUNT}/adGroups/22`,
              keyword: { text: 'boots', matchType: 'BROAD' },
              status: 'ENABLED',
            },
          },
        },
      ],
      ['adGroupCriterionResult', `${ACCOUNT}/adGroupCriteria/22~44`],
      { results: [{ resource_name: `${ACCOUNT}/adGroupCriteria/22~44` }], keywords_added: 2 },
    ],
    [
      'the status and the bid',
      'UpdateKeyword',
      { ad_group_id: '22', criterion_id: '44', status: 'PAUSED', cpc_bid: 0.75 },
      [
        {
          adGroupCriterionOperation: {
            update: {
              resourceName: `${ACCOUNT}/adGroupCriteria/22~44`,
              status: 'PAUSED',
              cpcBidMicros: 750000,
            },
            updateMask: 'status,cpcBidMicros',
          },
        },
      ],
      ['adGroupCriterionResult', `${ACCOUNT}/adGroupCriteria/22~44`],
      { resource_name: `${ACCOUNT}/adGroupCriteria/22~44`, success: true },
    ],
    [
      'a keyword',
      'RemoveKeyword',
      { ad_group_id: '22', criterion_id: '44' },
      [{ adGroupCriterionOperation: { remove: `${ACCOUNT}/adGroupCriteria/22~44` } }],
      ['adGroupCriterionResult', `${ACCOUNT}/adGroupCriteria/22~44`],
      { resource_name: `${ACCOUNT}/adGroupCriteria/22~44`, success: true },
    ],
    [
      'a keyword that the campaign leaves out',
      'AddNegativeKeywords',
      { campaign_id: '11', keywords: [{ text: 'free', match_type: 'PHRASE' }] },
      [
        {
          campaignCriterionOperation: {
            create: {
              campaign: `${ACCOUNT}/campaigns/11`,
              keyword: { text: 'free', matchType: 'PHRASE' },
              negative: true,
            },
          },
        },
      ],
      ['campaignCriterionResult', `${ACCOUNT}/campaignCriteria/11~45`],
      { results: [{ resource_name: `${ACCOUNT}/campaignCriteria/11~45` }], keywords_added: 1 },
    ],
    [
      'a shared budget',
      'CreateBudget',
      { name: 'Daily', daily_amount: 0.1 },
      [
        {
          campaignBudgetOperation: {
            create: {
              name: 'Daily',
              amountMicros: 100000,
              deliveryMethod: 'STANDARD',
              explicitlyShared: true,
            },
          },
        },
      ],
      ['campaignBudgetResult', `${ACCOUNT}/campaignBudgets/55`],
      { resource_name: `${ACCOUNT}/campaignBudgets/55`, success: true },
    ],
    [
      'the amount',
      'UpdateBudget',
      { budget_id: '55', daily_amount: 7.5 },
      [
        {
          campaignBudgetOperation: {
            update: { resourceName: `${ACCOUNT}/campaignBudgets/55`, amountMicros: 7500000 },
            updateMask: 'amountMicros',
          },
        },
      ],
      ['campaignBudgetResult', `${ACCOUNT}/campaignBudgets/55`],
      { resource_name: `${ACCOUNT}/campaignBudgets/55`, success: true },
    ],
    [
      'a strategy with a target',
      'CreateBiddingStrategy',
      { name: 'Per sale', type: 'TARGET_CPA', target_cpa: 2 },
      [
        {
          biddingStrategyOperation: {
            create: { name: 'Per sale', targetCpa: { targetCpaMicros: 2000000 } },
          },
        },
      ],
      ['biddingStrategyResult', `${ACCOUNT}/biddingStrategies/66`],
      { resource_name: `${ACCOUNT}/biddingStrategies/66`, success: true },
    ],
    [
      'a strategy without settings',
      'CreateBiddingStrategy',
      { name: 'Most sales', type: 'MAXIMIZE_CONVERSIONS' },
      [{ biddingStrategyOperation: { create: { name: 'Most sales', maximizeConversions: {} } } }],
      ['biddingStrategyResult', `${ACCOUNT}/biddingStrategies/66`],
      { resource_name: `${ACCOUNT}/biddingStrategies/66`, success: true },
    ],
    [
      'the target, which is a field of a message',
      'UpdateBiddingStrategy',
      { strategy_id: '66', name: 'Per order', target_cpa: 3 },
      [
        {
          biddingStrategyOperation: {
            update: {
              resourceName: `${ACCOUNT}/biddingStrategies/66`,
              name: 'Per order',
              targetCpa: { targetCpaMicros: 3000000 },
            },
            updateMask: 'name,targetCpa.targetCpaMicros',
          },
        },
      ],
      ['biddingStrategyResult', `${ACCOUNT}/biddingStrategies/66`],
      { resource_name: `${ACCOUNT}/biddingStrategies/66`, success: true },
    ],
    [
      'a list',
      'CreateCustomerList',
      { name: 'Buyers', description: 'Bought once', membership_life_span: 30 },
      [
        {
          userListOperation: {
            create: {
              name: 'Buyers',
              description: 'Bought once',
              membershipLifeSpan: 30,
              membershipStatus: 'OPEN',
              crmBasedUserList: { uploadKeyType: 'CONTACT_INFO', dataSourceType: 'FIRST_PARTY' },
            },
          },
        },
      ],
      ['userListResult', `${ACCOUNT}/userLists/88`],
      {
        resource_name: `${ACCOUNT}/userLists/88`,
        name: 'Buyers',
        description: 'Bought once',
        membership_life_span: 30,
      },
    ],
  ];

  it.each(changes)(
    '%s: %s sends the change and returns its result',
    async (_what, name, options, operations, [resultKey, resourceName], result) => {
      answers.push(json({ mutateOperationResponses: [{ [resultKey]: { resourceName } }] }));

      const value = await call(name, options);

      expect(value).toMatchObject(result);
      expect(sent).toEqual([
        expect.objectContaining({
          method: 'POST',
          url: `${API}${ACCOUNT}/googleAds:mutate`,
          body: { mutateOperations: operations },
        }),
      ]);
    }
  );

  it.each([
    ['MAXIMIZE_CONVERSIONS', { maximizeConversions: {} }],
    ['MAXIMIZE_CONVERSION_VALUE', { maximizeConversionValue: {} }],
    ['MAXIMIZE_CLICKS', { targetSpend: {} }],
    ['MANUAL_CPC', { manualCpc: { enhancedCpcEnabled: false } }],
    ['TARGET_IMPRESSION_SHARE', { targetImpressionShare: { location: 'ANYWHERE_ON_PAGE' } }],
  ])('a new campaign has the bidding strategy %s', async (bidding_strategy, setting) => {
    await call('CreateCampaign', {
      name: 'Shoes',
      channel_type: 'SEARCH',
      daily_budget: 5,
      bidding_strategy,
      contains_eu_political_advertising: 'CONTAINS_EU_POLITICAL_ADVERTISING',
    });

    expect(sent[0].body?.mutateOperations[1].campaignOperation.create).toMatchObject({
      ...setting,
      containsEuPoliticalAdvertising: 'CONTAINS_EU_POLITICAL_ADVERTISING',
    });
  });

  // ─── Conversions ───────────────────────────────────────────────────────

  const conversionAction = `${ACCOUNT}/conversionActions/77`;

  const uploads: [TActionName, TBody, string, TBody][] = [
    [
      'UploadClickConversion',
      { gclid: 'abc', conversion_action_id: '77', conversion_date_time: WHEN, conversion_value: 0 },
      'uploadClickConversions',
      {
        conversions: [
          {
            gclid: 'abc',
            conversionAction,
            conversionDateTime: WHEN,
            conversionValue: 0,
            currencyCode: 'USD',
          },
        ],
      },
    ],
    [
      'UploadCallConversion',
      {
        caller_id: '+420000000000',
        conversion_action_id: '77',
        conversion_date_time: WHEN,
        call_start_date_time: WHEN,
        currency_code: 'EUR',
      },
      'uploadCallConversions',
      {
        conversions: [
          {
            callerId: '+420000000000',
            conversionAction,
            conversionDateTime: WHEN,
            callStartDateTime: WHEN,
            currencyCode: 'EUR',
          },
        ],
      },
    ],
    [
      'UploadEnhancedConversion',
      {
        conversion_action_id: '77',
        conversion_date_time: WHEN,
        email: ' Made.Up@example.com',
        phone_number: '+420 000 000 000',
        order_id: 'o1',
      },
      'uploadClickConversions',
      {
        conversions: [
          {
            conversionAction,
            conversionDateTime: WHEN,
            userIdentifiers: [{ hashedEmail: EMAIL }, { hashedPhoneNumber: PHONE }],
            currencyCode: 'USD',
            orderId: 'o1',
          },
        ],
      },
    ],
    [
      'UploadConversionAdjustment',
      {
        conversion_action_id: '77',
        adjustment_type: 'RESTATEMENT',
        order_id: 'o1',
        gclid: 'abc',
        adjustment_date_time: WHEN,
        adjusted_value: 9.5,
        currency_code: 'EUR',
      },
      'uploadConversionAdjustments',
      {
        conversionAdjustments: [
          {
            conversionAction,
            adjustmentType: 'RESTATEMENT',
            adjustmentDateTime: WHEN,
            orderId: 'o1',
            gclidDateTimePair: { gclid: 'abc' },
            restatementValue: { adjustedValue: 9.5, currencyCode: 'EUR' },
          },
        ],
      },
    ],
  ];

  it.each(uploads)('%s sends the conversion', async (name, options, method, body) => {
    answers.push(json({ results: [{ conversionAction }] }));

    await expect(call(name, options)).resolves.toMatchObject({
      success: true,
      conversion_action: conversionAction,
    });
    expect(sent).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${API}${ACCOUNT}:${method}`,
        body: { ...body, partialFailure: true },
      }),
    ]);
  });

  // e-mail addresses that Google takes for the same one: without blanks and capitals, and for Gmail without the dots and
  // the part after a plus in the name
  const sameAddresses = [
    [' Made.Up@Example.com ', EMAIL],
    ['made.up+shop@example.com', sha256('made.up+shop@example.com')],
    ['Made.Up+Shop@Gmail.com', sha256('madeup@gmail.com')],
    ['ma.de.up@googlemail.com', sha256('madeup@googlemail.com')],
  ];

  it.each(sameAddresses)('UploadEnhancedConversion normalizes %j', async (email, hash) => {
    await call('UploadEnhancedConversion', {
      conversion_action_id: '77',
      conversion_date_time: WHEN,
      email,
    });
    expect(sent[0].body?.conversions[0].userIdentifiers).toEqual([{ hashedEmail: hash }]);
  });

  it.each(uploads)('%s returns the reason of a refused conversion', async (name, options) => {
    answers.push(
      json({
        partialFailureError: { code: 3, message: 'The click is too old.', details: [] },
        results: [{}],
      })
    );

    await expect(call(name, options)).resolves.toMatchObject({
      success: false,
      partial_failure_error: 'The click is too old.',
    });
  });

  // ─── Contacts of customer lists ────────────────────────────────────────

  const contactActions: [TActionName, string, string][] = [
    ['AddContactsToCustomerList', 'create', 'contacts_added'],
    ['RemoveContactsFromCustomerList', 'remove', 'contacts_removed'],
  ];

  it.each(contactActions)(
    '%s creates a job, adds the contacts to it and runs it',
    async (name, operation, count) => {
      answers.push(json({ resourceName: JOB }));

      const value = await call(name, {
        user_list_id: '88',
        contacts: [
          { email: 'made.up@example.com', phone_number: '+420 (000) 000-000' },
          { email: '' },
        ],
      });

      expect(value).toEqual({
        job_resource_name: JOB,
        user_list_id: '88',
        [count]: 1,
        status: 'RUNNING',
      });
      expect(sent.map(({ method, url, body }) => [method, url, body])).toEqual([
        [
          'POST',
          `${API}${ACCOUNT}/offlineUserDataJobs:create`,
          {
            job: {
              type: 'CUSTOMER_MATCH_USER_LIST',
              customerMatchUserListMetadata: { userList: `${ACCOUNT}/userLists/88` },
            },
          },
        ],
        [
          'POST',
          `${API}${JOB}:addOperations`,
          {
            operations: [
              {
                [operation]: {
                  userIdentifiers: [{ hashedEmail: EMAIL }, { hashedPhoneNumber: PHONE }],
                },
              },
            ],
            enablePartialFailure: true,
          },
        ],
        ['POST', `${API}${JOB}:run`, undefined],
      ]);
    }
  );

  it.each(
    contactActions.flatMap(([name, operation]) =>
      sameAddresses.map(([email, hash]) => [name, email, operation, hash] as const)
    )
  )('%s normalizes %j', async (name, email, operation, hash) => {
    answers.push(json({ resourceName: JOB }));
    await call(name, { user_list_id: '88', contacts: [{ email }] });

    expect(sent[1].body?.operations).toEqual([
      { [operation]: { userIdentifiers: [{ hashedEmail: hash }] } },
    ]);
  });

  it.each(contactActions)('%s fails if its job cannot be run', async (name) => {
    answers.push(
      json({ resourceName: JOB }),
      json({}),
      json({ error: { code: 400, message: 'Not now.', status: 'FAILED_PRECONDITION' } }, 400)
    );

    await expect(
      call(name, { user_list_id: '88', contacts: [{ email: 'made.up@example.com' }] })
    ).rejects.toThrow(/customer list: Not now\.$/);
    expect(sent[2].url).toBe(`${API}${JOB}:run`);
  });

  it.each(contactActions)('%s does not run a job whose contacts were refused', async (name) => {
    answers.push(
      json({ resourceName: JOB }),
      json({ error: { code: 400, message: 'Refused.', status: 'INVALID_ARGUMENT' } }, 400)
    );

    await expect(
      call(name, { user_list_id: '88', contacts: [{ email: 'made.up@example.com' }] })
    ).rejects.toThrow(/customer list: Refused\.$/);
    expect(sent).toHaveLength(2);
  });

  // ─── The dates of reports ──────────────────────────────────────────────

  const reports: TActionName[] = ['RunCampaignReport', 'RunAdGroupReport', 'RunKeywordReport'];

  // a form stores a day as a time in UTC for the type "date", which can be on the day before
  it.each(reports)('%s takes its dates as text', (name) => {
    const { options } = (actions as any)[name];
    expect(options.start_date.type).toBe('softstring');
    expect(options.end_date.type).toBe('softstring');
  });

  // the module passes a date as text, with its time, or as it is, with its time and time zone
  it.each(
    reports.flatMap((name) =>
      [
        ['20260101000000', '20260131235959'],
        ['2026-01-01T00:00:00+01:00', '2026-01-31T00:00:00+01:00'],
        ['2026-01-01T00:00:00.000000-08:00', '2026-01-31T23:59:59.999999-08:00'],
        ['2026-01-01T00:00:00Z', '2026-01-31T23:30:00Z'],
        ['2026-01-01', ' 2026-01-31 '],
        ['20260101', '20260131'],
      ].map(([start_date, end_date]) => [name, start_date, end_date] as const)
    )
  )('%s asks for the days from %s to %s', async (name, start_date, end_date) => {
    await call(name, { date_range: 'CUSTOM', start_date, end_date });

    expect(queryText(sent[0])).toContain("segments.date BETWEEN '2026-01-01' AND '2026-01-31'");
  });

  it.each(
    reports.flatMap((name) =>
      [
        {},
        { start_date: '2026-01-01' },
        { end_date: '2026-01-31' },
        { start_date: '2026-01-01', end_date: '' },
        { start_date: null, end_date: '2026-01-31' },
      ].map((dates) => [name, dates] as const)
    )
  )('%s sends nothing for a custom range with %j only', async (name, dates) => {
    const result = call(name, { date_range: 'CUSTOM', ...dates });
    await expect(result).rejects.toBeInstanceOf(GoogleAdsError);
    await expect(result).rejects.toThrow(
      /^Failed to run [a-z ]+ report: The date range "Custom" requires a start date and an end date$/
    );
    expect(sent).toEqual([]);
  });

  it.each([
    ['Start date', { start_date: 'yesterday', end_date: '2026-01-31' }],
    ['Start date', { start_date: "2026' OR '1", end_date: '2026-01-31' }],
    ['End date', { start_date: '2026-01-01', end_date: '01/31/2026' }],
    ['End date', { start_date: '2026-01-01', end_date: '202601311' }],
    ['End date', { start_date: '2026-01-01', end_date: '2026013100000' }],
    ['End date', { start_date: '2026-01-01', end_date: '202601310000000' }],
  ])('a report refuses a %s that is none: %j', async (label, dates) => {
    await expect(call('RunCampaignReport', { date_range: 'CUSTOM', ...dates })).rejects.toThrow(
      `Failed to run campaign report: ${label} must be a date, for example 2026-12-31`
    );
    expect(sent).toEqual([]);
  });

  it.each(reports)('%s does not use the dates with another range', async (name) => {
    await call(name, {
      date_range: 'LAST_MONTH',
      start_date: '2026-01-01T00:00:00Z',
      end_date: '2026-01-31T00:00:00Z',
    });
    expect(queryText(sent[0])).toContain('segments.date DURING LAST_MONTH');
    expect(queryText(sent[0])).not.toContain('BETWEEN');
  });

  it.each([
    [0.07, 70000],
    [1.1, 1100000],
    [4.35, 4350000],
    [1.0000001, 1000000],
  ])('sends an amount of %d as the whole number %d of micros', async (daily_amount, micros) => {
    await call('CreateBudget', { name: 'Daily', daily_amount });
    expect(sent[0].body?.mutateOperations[0].campaignBudgetOperation.create.amountMicros).toBe(
      micros
    );
  });

  // ─── All actions ───────────────────────────────────────────────────────

  const contacts = { user_list_id: '88', contacts: [{ email: 'made.up@example.com' }] };
  const everyAction: [TActionName, TBody][] = [
    ...readingActions.map(([name, options]): [TActionName, TBody] => [name, options]),
    ...changes
      .filter(([, name], index) => changes.findIndex((change) => change[1] === name) === index)
      .map(([, name, options]): [TActionName, TBody] => [name, options]),
    ...uploads.map(([name, options]): [TActionName, TBody] => [name, options]),
    ...contactActions.map(([name]): [TActionName, TBody] => [name, contacts]),
  ];

  // an answer that every kind of request accepts
  const anyAnswer = () => json({ results: [{}], resourceName: JOB });

  it('covers each of the 38 actions once', () => {
    expect(everyAction.map(([name]) => name).sort()).toEqual(Object.keys(actions).sort());
    expect(everyAction).toHaveLength(38);
    expect(
      (googleAds('en') as any).actions.filter((action: any) => action.api_function)
    ).toHaveLength(38);
  });

  it.each(everyAction)('%s names the connection and the manager account', async (name, options) => {
    answers.push(anyAnswer(), anyAnswer(), anyAnswer());
    await call(name, options, { ...connection, login_customer_id: '987-654-3210' });

    expect(sent.length).toBeGreaterThan(0);
    for (const { headers } of sent) {
      expect(headers).toEqual({
        Authorization: 'Bearer made-up-token',
        'developer-token': 'made-up-developer-token',
        'login-customer-id': '9876543210',
        'Content-Type': 'application/json',
      });
    }
  });

  // Google does not use developer tokens anymore: a new connection has none
  it.each(everyAction)('%s runs without a developer token', async (name, options) => {
    for (const developer_token of [undefined, null, '', ' ']) {
      sent.length = 0;
      answers = [anyAnswer(), anyAnswer(), anyAnswer()];
      await call(name, options, { token: 'made-up-token', developer_token });

      expect(sent.length).toBeGreaterThan(0);
      for (const { headers } of sent) {
        expect(headers).toEqual({
          Authorization: 'Bearer made-up-token',
          'Content-Type': 'application/json',
        });
      }
    }
  });

  it('does not ask for a developer token in a new connection', () => {
    const { rest_modifiers } = googleAds('en') as any;
    expect(rest_modifiers.required_options).toBeUndefined();
    expect(rest_modifiers.options.developer_token).toMatchObject({
      display_name: 'Developer token',
      short_desc: expect.stringMatching(/^No longer needed/),
      sensitive: true,
    });
  });

  it.each(everyAction)('%s names no manager account if there is none', async (name, options) => {
    answers.push(anyAnswer(), anyAnswer(), anyAnswer());
    await call(name, options, { ...connection, login_customer_id: '' });

    expect(sent.length).toBeGreaterThan(0);
    for (const { headers } of sent) {
      expect(headers).not.toHaveProperty('login-customer-id');
    }
  });

  it.each(everyAction)('%s fails with the reason that the API gives', async (name, options) => {
    answers.push(
      json(
        {
          error: {
            code: 400,
            message: 'Request contains an invalid argument.',
            status: 'INVALID_ARGUMENT',
            details: [
              {
                '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure',
                errors: [
                  {
                    errorCode: { fieldError: 'REQUIRED' },
                    message: 'The required field was not present.',
                    trigger: { stringValue: 'a value of the request' },
                    location: {
                      fieldPathElements: [
                        { fieldName: 'mutate_operations', index: 0 },
                        { fieldName: 'campaign_operation' },
                        { fieldName: 'create' },
                        { fieldName: 'name' },
                      ],
                    },
                  },
                  {
                    errorCode: { quotaError: 'RESOURCE_EXHAUSTED' },
                    message: 'Too many requests.',
                  },
                ],
                requestId: 'made-up',
              },
            ],
          },
        },
        400
      )
    );

    const result = call(name, options);
    await expect(result).rejects.toBeInstanceOf(GoogleAdsError);
    await expect(result).rejects.toThrow(
      /^Failed to [a-z ]+: The required field was not present\. \(REQUIRED at mutate_operations\[0\]\.campaign_operation\.create\.name\); Too many requests\. \(RESOURCE_EXHAUSTED\)$/
    );
    expect(sent).toHaveLength(1);
  });

  it.each(everyAction)('%s sends nothing without a valid account', async (name, options) => {
    for (const customer_id of ['', undefined, '12/34', '../1234567890', '123?x', 'customers/1']) {
      await expect(call(name, { ...options, customer_id })).rejects.toThrow(
        /customer_id|Customer ID must consist of digits/
      );
    }
    await expect(call(name, options, { ...connection, token: '' })).rejects.toThrow('token');
    expect(sent).toEqual([]);
  });

  // the connection as every request has it: one of an action, and the one for the list of accounts
  const connectionRequests: [string, (conn_opts: TBody) => Promise<unknown>][] = [
    ['an action', (conn_opts) => call('ListCampaigns', {}, conn_opts)],
    [
      'the list of accounts',
      async (conn_opts) => (getGoogleAdsCustomerAllowedValues as any)({ conn_opts }),
    ],
  ];

  it.each(connectionRequests)(
    '%s refuses a token that no header can have, and does not show it',
    async (_what, request) => {
      for (const [key, label] of [
        ['token', 'Access token'],
        ['developer_token', 'Developer token'],
      ]) {
        for (const token of [
          'made-up\nsecret',
          'made-up\r\nsecret',
          'made up',
          'made-up\0',
          'žluť',
        ]) {
          const error = await request({ ...connection, [key]: token }).catch((e: unknown) => e);
          expect(error).toBeInstanceOf(GoogleAdsError);
          expect((error as Error).message).toBe(
            `${label} has a character that cannot be sent, such as a line break or a blank`
          );
        }
      }
      expect(sent).toEqual([]);
    }
  );

  it.each(connectionRequests)(
    '%s sends a token without the blanks around it',
    async (_what, request) => {
      await request({ token: ' made-up-token\n', developer_token: '\tmade-up-developer-token ' });
      expect(sent[0].headers).toMatchObject({
        Authorization: 'Bearer made-up-token',
        'developer-token': 'made-up-developer-token',
      });
    }
  );

  it.each(connectionRequests)('%s checks the manager account', async (_what, request) => {
    for (const login_customer_id of ['abc', '987/654', '987-654-3210x', '-', 'customers/1']) {
      await expect(request({ ...connection, login_customer_id })).rejects.toThrow(
        /^Manager account ID must consist of digits, with or without hyphens$/
      );
    }
    expect(sent).toEqual([]);

    for (const login_customer_id of ['9876543210', '987-654-3210', ' 987 654 3210 ', 9876543210]) {
      sent.length = 0;
      await request({ ...connection, login_customer_id });
      expect(sent[0].headers['login-customer-id']).toBe('9876543210');
    }

    for (const login_customer_id of [undefined, null, '', '  ']) {
      sent.length = 0;
      await request({ ...connection, login_customer_id });
      expect(sent[0].headers).not.toHaveProperty('login-customer-id');
    }
  });

  it('takes the ID of an account with hyphens and blanks', async () => {
    await call('ListCampaigns', { customer_id: ' 123 456-7890' });
    expect(sent[0].url).toBe(`${API}${ACCOUNT}/googleAds:search`);
  });

  // ─── Wrong input ───────────────────────────────────────────────────────

  it.each([
    ['UpdateCampaign', { campaign_id: '11' }],
    ['UpdateCampaign', { campaign_id: '11', name: '', status: '' }],
    ['UpdateAdGroup', { ad_group_id: '22' }],
    ['UpdateKeyword', { ad_group_id: '22', criterion_id: '44' }],
    ['UpdateBudget', { budget_id: '55' }],
    ['UpdateBiddingStrategy', { strategy_id: '66' }],
    ['UpdateAdStatus', { ad_group_id: '22', ad_id: '33' }],
    ['AddKeywords', { ad_group_id: '22', keywords: [] }],
    ['CreateBiddingStrategy', { name: 'Per sale', type: 'TARGET_CPA' }],
    ['CreateBiddingStrategy', { name: 'Per sale', type: 'UNKNOWN_TYPE' }],
    ['RunCustomReport', { query: '' }],
    ['UploadClickConversion', { conversion_action_id: '77', conversion_date_time: WHEN }],
    ['UploadEnhancedConversion', { conversion_action_id: '77', conversion_date_time: WHEN }],
    ['AddContactsToCustomerList', { user_list_id: '88', contacts: [] }],
    ['AddContactsToCustomerList', { user_list_id: '88', contacts: [{ email: '' }, {}] }],
    ['RemoveContactsFromCustomerList', { user_list_id: '88', contacts: [{ phone_number: '' }] }],
  ] as [TActionName, TBody][])('%s sends nothing for %j', async (name, options) => {
    await expect(call(name, options)).rejects.toBeInstanceOf(GoogleAdsError);
    expect(sent).toEqual([]);
  });

  // the largest ID of 64 bits; a number of JavaScript would be another one
  it('sends an ID of 64 bits exactly, without the blanks around it', async () => {
    const id = '9223372036854775807';
    answers.push(json({ mutateOperationResponses: [{ campaignResult: { resourceName: 'n' } }] }));
    await call('RemoveCampaign', { campaign_id: ` ${id} ` });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain(`${ACCOUNT}/campaigns/${id}"`);
  });

  it('keeps the members of a new list as long as the API allows by default', async () => {
    const action = (googleAds('en') as any).actions.find(
      (a: any) => a.action === 'create_customer_list'
    );
    expect(action.options.membership_life_span.default_value).toBe(540);

    for (const [value, days] of [
      [undefined, 540],
      [null, 540],
      [0, 0],
      [30, 30],
    ]) {
      sent.length = 0;
      const result: any = await call('CreateCustomerList', {
        name: 'Buyers',
        membership_life_span: value,
      });
      expect(sent[0].body?.mutateOperations[0].userListOperation.create.membershipLifeSpan).toBe(
        days
      );
      expect(result.membership_life_span).toBe(days);
    }
  });

  it('asks for the statement on EU political advertising, which has no default', async () => {
    const action = (googleAds('en') as any).actions.find(
      (a: any) => a.action === 'create_campaign'
    );
    const option = action.options.contains_eu_political_advertising;

    expect(option).toMatchObject({ type: 'string', required: true });
    expect(option).not.toHaveProperty('default_value');
    expect(option.allowed_values.map(({ value }: { value: string }) => value)).toEqual([
      'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
      'CONTAINS_EU_POLITICAL_ADVERTISING',
    ]);
    expect(option.display_name).toBe('EU political advertising');

    const campaign = {
      name: 'Shoes',
      channel_type: 'SEARCH',
      daily_budget: 5,
      bidding_strategy: 'MANUAL_CPC',
    };
    for (const statement of [undefined, null, '']) {
      await expect(
        call('CreateCampaign', { ...campaign, contains_eu_political_advertising: statement })
      ).rejects.toThrow(/contains_eu_political_advertising|EU political advertising/);
    }
    expect(sent).toEqual([]);
  });

  // ─── The client ────────────────────────────────────────────────────────

  const client = () => new GoogleAdsCustomer({ ...connection, customer_id: '1234567890' });

  it('reads all pages of an answer', async () => {
    answers.push(
      json({
        results: [{ campaign: { id: '1' } }, { campaign: { id: '2' } }],
        nextPageToken: 'p2',
      }),
      json({ nextPageToken: 'p3' }),
      json({ results: [{ campaign: { id: '3' } }] })
    );

    await expect(client().query('SELECT campaign.id FROM campaign')).resolves.toEqual([
      { campaign: { id: '1' } },
      { campaign: { id: '2' } },
      { campaign: { id: '3' } },
    ]);
    expect(sent.map(({ body }) => body)).toEqual([
      { query: 'SELECT campaign.id FROM campaign' },
      { query: 'SELECT campaign.id FROM campaign', pageToken: 'p2' },
      { query: 'SELECT campaign.id FROM campaign', pageToken: 'p3' },
    ]);
  });

  it('does not ask for the same page again and again', async () => {
    answers.push(json({ nextPageToken: 'p2' }), json({ nextPageToken: 'p2' }));

    await expect(client().query('SELECT campaign.id FROM campaign')).rejects.toThrow(
      'The Google Ads API gave the same page token twice'
    );
    expect(sent).toHaveLength(2);
  });

  it('does not ask for an earlier page again', async () => {
    answers.push(...['p2', 'p3', 'p2', 'p3', 'p2'].map((nextPageToken) => json({ nextPageToken })));

    await expect(client().query('SELECT campaign.id FROM campaign')).rejects.toThrow(
      'The Google Ads API gave the same page token twice'
    );
    expect(sent).toHaveLength(3);
  });

  it('fails if a later page fails, and returns no part of the rows', async () => {
    answers.push(
      json({ results: [{ campaign: { id: '1' } }], nextPageToken: 'p2' }),
      json({ error: { code: 503, message: 'Try again later.', status: 'UNAVAILABLE' } }, 503)
    );

    await expect(client().query('SELECT campaign.id FROM campaign')).rejects.toMatchObject({
      message: 'Try again later.',
      statusCode: 503,
    });
  });

  it('returns no rows for an answer without results', async () => {
    answers.push(json({ fieldMask: 'campaign.id' }));
    await expect(client().query('SELECT campaign.id FROM campaign')).resolves.toEqual([]);
  });

  it.each([
    ['a page of a proxy', () => new Response('<html>made-up-page</html>', { status: 502 }), 502],
    ['an empty answer', () => new Response('', { status: 401 }), 401],
    ['an error without a text', () => json({ error: {} }, 500), 500],
    ['an error that is a list', () => json([{ error: { message: 'x' } }], 500), 500],
    ['an error with other details', () => json({ error: { details: [null, {}] } }, 429), 429],
  ])('names the HTTP status for %s', async (_what, answer, status) => {
    answers.push(answer());
    await expect(client().query('SELECT campaign.id FROM campaign')).rejects.toMatchObject({
      message: `The Google Ads API answered with HTTP status ${status}`,
      statusCode: status,
    });
  });

  it.each([
    ['text', () => new Response('made-up-page')],
    ['a list', () => json([])],
    ['nothing', () => new Response('')],
  ])('refuses a successful answer with %s', async (_what, answer) => {
    answers.push(answer());
    await expect(client().query('SELECT campaign.id FROM campaign')).rejects.toThrow(
      /^The Google Ads API gave an answer that is not a JSON object$/
    );
  });

  it.each([
    [
      'refused',
      new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 192.0.2.1:443') }),
      'fetch failed (connect ECONNREFUSED 192.0.2.1:443)',
    ],
    [
      'refused at each address',
      new TypeError('fetch failed', {
        cause: Object.assign(new AggregateError([]), { code: 'ETIMEDOUT' }),
      }),
      'fetch failed (ETIMEDOUT)',
    ],
    ['cut for an unknown reason', new TypeError('fetch failed'), 'fetch failed'],
  ])('names the reason of a connection that is %s', async (_what, error, reason) => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(error);

    const text = `No answer from the Google Ads API: ${reason}`;
    await expect(call('ListCampaigns', {})).rejects.toThrow(
      new GoogleAdsError(`Failed to list campaigns: ${text}`)
    );
    await expect(
      call('AddContactsToCustomerList', { user_list_id: '88', contacts: [{ email: 'a@b.c' }] })
    ).rejects.toThrow(new GoogleAdsError(`Failed to add contacts to customer list: ${text}`));
    await expect(
      (getGoogleAdsCustomerAllowedValues as any)({ conn_opts: connection })
    ).rejects.toThrow(text);
  });

  it('fails if the connection is cut within the answer', async () => {
    const answer = json({ results: [] });
    jest
      .spyOn(answer, 'text')
      .mockRejectedValue(new TypeError('terminated', { cause: new Error('other side closed') }));
    answers.push(answer);
    await expect(client().query('SELECT campaign.id FROM campaign')).rejects.toMatchObject({
      message: 'No answer from the Google Ads API: terminated (other side closed)',
      statusCode: undefined,
    });
  });

  it('waits for an answer as long as the time limit, and no longer', async () => {
    const controller = new AbortController();
    const limit = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        })
    );

    const result = call('ListCampaigns', {});
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));

    await expect(result).rejects.toThrow(
      'Failed to list campaigns: The Google Ads API did not answer within 120 seconds'
    );
    expect(limit).toHaveBeenCalledWith(GOOGLE_ADS_REQUEST_TIMEOUT);
  });

  // ─── Choices and the trigger ───────────────────────────────────────────

  it.each([
    [
      'campaigns',
      getGoogleAdsCampaignAllowedValues,
      { campaign: { id: '11', name: 'Shoes', status: 'ENABLED' } },
      { value: '11', display_name: 'Shoes', desc: 'Status: ENABLED' },
    ],
    [
      'ad groups',
      getGoogleAdsAdGroupAllowedValues,
      { adGroup: { id: '22', name: 'Boots', status: 'PAUSED' }, campaign: { name: 'Shoes' } },
      { value: '22', display_name: 'Boots', desc: 'Campaign: Shoes\nStatus: PAUSED' },
    ],
    [
      'ads',
      getGoogleAdsAdAllowedValues,
      {
        adGroupAd: {
          ad: { id: '33', type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://example.com'] },
          status: 'ENABLED',
        },
        adGroup: { name: 'Boots' },
      },
      {
        value: '33',
        display_name: 'Ad 33 (RESPONSIVE_SEARCH_AD)',
        desc: 'Ad Group: Boots\nURLs: https://example.com\nStatus: ENABLED',
      },
    ],
    [
      'keywords',
      getGoogleAdsKeywordAllowedValues,
      { adGroupCriterion: { criterionId: '44', keyword: { text: 'boots', matchType: 'EXACT' } } },
      { value: '44', display_name: 'boots' },
    ],
    [
      'budgets',
      getGoogleAdsBudgetAllowedValues,
      { campaignBudget: { id: '55', amountMicros: '5000000', deliveryMethod: 'STANDARD' } },
      { value: '55', display_name: 'Budget 55', desc: 'Daily: $5.00\nDelivery: STANDARD' },
    ],
    [
      'bidding strategies',
      getGoogleAdsBiddingStrategyAllowedValues,
      { biddingStrategy: { id: '66', name: 'Per sale', type: 'TARGET_CPA', status: 'ENABLED' } },
      { value: '66', display_name: 'Per sale', desc: 'Type: TARGET_CPA\nStatus: ENABLED' },
    ],
    [
      'conversion actions',
      getGoogleAdsConversionActionAllowedValues,
      { conversionAction: { id: '77', name: 'Sale' } },
      { value: '77', display_name: 'Sale' },
    ],
    [
      'customer lists',
      getGoogleAdsCustomerListAllowedValues,
      { userList: { id: '88', name: 'Buyers', description: 'Once', sizeForDisplay: '120' } },
      { value: '88', display_name: 'Buyers', desc: 'Once\nDisplay size: 120' },
    ],
  ])('lists the %s of the account', async (_what, getValues, row, choice) => {
    for (const conn_opts of [connection, { token: 'made-up-token' }]) {
      sent.length = 0;
      answers.push(json({ results: [row] }));

      const values = await (getValues as (context: unknown) => Promise<unknown[]>)({
        conn_opts: { ...conn_opts, login_customer_id: '9876543210' },
        opts: { customer_id: '1234567890' },
      });

      expect(values).toEqual([expect.objectContaining(choice)]);
      expect(sent).toEqual([
        expect.objectContaining({
          method: 'POST',
          url: `${API}${ACCOUNT}/googleAds:search`,
          headers: expect.objectContaining({ 'login-customer-id': '9876543210' }),
        }),
      ]);
      expect(sent[0].headers['developer-token']).toBe((conn_opts as TBody).developer_token);
    }
  });

  it('lists the accounts of the connection', async () => {
    for (const conn_opts of [connection, { token: 'made-up-token' }]) {
      sent.length = 0;
      answers.push(json({ resourceNames: [ACCOUNT, 'customers/22'] }));

      const values = await (getGoogleAdsCustomerAllowedValues as any)({ conn_opts });

      expect(values).toEqual([
        { value: '1234567890', display_name: '1234567890' },
        { value: '22', display_name: '22' },
      ]);
      expect(sent).toEqual([
        expect.objectContaining({
          method: 'GET',
          url: `${API}customers:listAccessibleCustomers`,
        }),
      ]);
      expect(sent[0].headers['developer-token']).toBe((conn_opts as TBody).developer_token);
    }
    // before the connection is authorized, there is nothing to ask with
    await expect((getGoogleAdsCustomerAllowedValues as any)({ conn_opts: {} })).resolves.toEqual(
      []
    );
  });

  it('reads the submissions of lead forms', async () => {
    answers.push(
      json({
        results: [
          {
            leadFormSubmissionData: {
              resourceName: `${ACCOUNT}/leadFormSubmissionData/1~2`,
              id: '2',
              gclid: 'abc',
              submissionDateTime: '2026-12-01 12:00:00',
              leadFormSubmissionFields: [{ fieldType: 'EMAIL', fieldValue: 'made.up@example.com' }],
            },
            campaign: { id: '11', name: 'Shoes' },
            adGroup: { id: '22' },
          },
        ],
      })
    );

    const event = await (NewLeadFormSubmission as any).get_example_event_data({
      conn_opts: { token: 'made-up-token' },
      opts: { customer_id: '1234567890', campaign_id: '11' },
    });

    expect(event).toEqual({
      submission_id: '2',
      gclid: 'abc',
      submission_date_time: '2026-12-01 12:00:00',
      submission_fields: [{ field_type: 'EMAIL', field_value: 'made.up@example.com' }],
      campaign_id: '11',
      campaign_name: 'Shoes',
      ad_group_id: '22',
    });
    expect(queryText(sent[0])).toContain(
      'FROM lead_form_submission_data WHERE campaign.id = 11 ORDER BY'
    );
  });

  it.each(['11 OR campaign.id > 0', "11'", 'abc'])(
    'does not read the submissions for the campaign %j',
    async (campaign_id) => {
      await expect(
        (NewLeadFormSubmission as any).get_example_event_data({
          conn_opts: connection,
          opts: { customer_id: '1234567890', campaign_id },
        })
      ).rejects.toThrow('The option "campaign_id" needs an ID');
      expect(sent).toEqual([]);
    }
  );
});
