// Copyright 2026 Qore Technologies, s.r.o.
import { TCustomConnOptions } from '@qoretechnologies/ts-toolkit';

export class GoogleAdsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleAdsError';
  }
}

export const GOOGLE_ADS_APP_NAME = 'GoogleAds';

/**
 * The version of the Google Ads API that the application's requests address.
 *
 * Google releases roughly quarterly and sunsets a version about a year after its release. A new version can rename or
 * remove fields: compare the queries and the changes of the actions with its release notes.
 */
export const GOOGLE_ADS_API_VERSION = 'v26';

/** The time allowed for a request and its answer, in milliseconds */
export const GOOGLE_ADS_REQUEST_TIMEOUT = 120_000;

export const GOOGLE_ADS_APP_LOGO =
  'PHN2ZyB2aWV3Qm94PSIwIDAgMTkyIDE5MiIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cGF0aCBkPSJNMTIuMiAxMTEuM0w2NS44IDE5LjZjNS42LTkuNiAxOC4xLTEyLjggMjcuNi03LjIgOS42IDUuNiAxMi44IDE4LjEgNy4yIDI3LjZMNDcuMSAxMzEuNmMtNS42IDkuNi0xOC4xIDEyLjgtMjcuNiA3LjItOS42LTUuNS0xMi45LTE3LjktNy4zLTI3LjV6IiBmaWxsPSIjRkJCQzA0Ii8+PHBhdGggZD0iTTEyNi4yIDExMS4zbDUzLjYtOTEuN2M1LjYtOS42IDIuNC0yMi03LjItMjcuNi05LjYtNS42LTIyLTIuNC0yNy42IDcuMmwtNTMuNiA5MS43Yy01LjYgOS42LTIuNCAyMiA3LjIgMjcuNiA5LjYgNS41IDIyIDIuNCAyNy42LTcuMnoiIGZpbGw9IiM0Mjg1RjQiLz48Y2lyY2xlIGN4PSIzNCIgY3k9IjE0NCIgcj0iMjgiIGZpbGw9IiMzNEE4NTMiLz48L3N2Zz4K';

export const GOOGLE_ADS_CONN_OPTIONS = {
  developer_token: {
    display_name: 'Developer token',
    short_desc: 'No longer needed: Google ignores developer tokens',
    desc: 'Not needed for a new connection: Google ended developer tokens in September 2026 and ignores them. A connection that has a token works as before.',
    type: 'string',
    sensitive: true,
  },
  login_customer_id: {
    display_name: 'Manager account ID',
    short_desc: 'Manager (MCC) account ID for accessing client accounts',
    desc: 'The Google Ads Manager Account ID (10 digits, without hyphens). Required only when using a manager account to access client accounts.',
    type: 'string',
  },
} satisfies TCustomConnOptions;
