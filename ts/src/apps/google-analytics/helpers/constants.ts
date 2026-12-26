import { AnalyticsAdminServiceClient } from '@google-analytics/admin';
import { BetaAnalyticsDataClient } from '@google-analytics/data';
import { createGoogleClient, isRestrictedProgram } from '../../../global/google-client';

/**
 * The options of a client of Google Analytics.
 *
 * Its libraries use gRPC, which makes connections of its own.  A restricted program refuses them, so the client makes
 * the same calls over HTTP there, with the program's own fetch().
 */
const getClientOptions = (token: string) => ({
  authClient: createGoogleClient(token),
  ...(isRestrictedProgram() && { fallback: true }),
});

export const createGoogleAnalyticsDataClient = (token: string) =>
  new BetaAnalyticsDataClient(getClientOptions(token));

export const createGoogleAnalyticsAdminClient = (token: string) =>
  new AnalyticsAdminServiceClient(getClientOptions(token));
