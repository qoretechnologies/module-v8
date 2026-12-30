// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The apps of the shipped catalogue whose client secret the operator of a server can set as `<NAME>_CLIENT_SECRET` in
 * the environment of the server's process, by the app's name as the app declares it
 */
const PLATFORM_SECRET_APPS: ReadonlySet<string> = new Set([
  'DocusignESignature',
  'Hubspot',
  'Jira',
  'NetSuite',
  'Pipedrive',
  'Zoom',
]);

/** The value of an app's client secret that names no secret */
const NO_SECRET = 'auto';

/**
 * True in a restricted program (src/restricted-bootstrap.js), which runs the code of a workspace
 */
const isRestrictedProgram = (): boolean => Symbol.for('qore.restricted.control') in globalThis;

/**
 * Returns the operator's OAuth2 client secret of an app of the shipped catalogue
 *
 * The value is read from the environment of the process, as `<NAME>_CLIENT_SECRET`, only for the apps that have one
 * (PLATFORM_SECRET_APPS) and only by the host: any other name, and every call in a restricted program, gets "auto".
 *
 * @param appName the name of the app, as the app declares it (for example "Jira")
 *
 * @returns the client secret, or "auto" if the app has none or the caller may not read it
 */
export const getOauth2ClientSecret = (appName: string): string => {
  if (isRestrictedProgram() || typeof appName !== 'string' || !PLATFORM_SECRET_APPS.has(appName)) {
    return NO_SECRET;
  }
  return process.env[`${appName.toUpperCase()}_CLIENT_SECRET`] ?? NO_SECRET;
};
