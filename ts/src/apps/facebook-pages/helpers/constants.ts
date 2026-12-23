import { FacebookAdsApi } from 'facebook-nodejs-business-sdk';

/**
 * Makes the client that the SDK's objects use by default; every call of the app must make its client here. The SDK's crash
 * reporter is not enabled: it listens for the uncaught exceptions of the whole program for good and throws each one again,
 * which ends the program, also for the errors of other apps, and it sends reports to Facebook.
 */
export const createFacebookClient = (token: string) => {
  // the locale keeps its default
  return FacebookAdsApi.init(token, undefined, false);
};
