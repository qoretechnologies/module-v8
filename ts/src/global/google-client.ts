// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { OAuth2Client } from 'google-auth-library';

/**
 * The control object of a restricted program (src/restricted-bootstrap.js), which runs an app for a workspace.
 */
export const isRestrictedProgram = (): boolean =>
  Symbol.for('qore.restricted.control') in globalThis;

/**
 * Creates the client that makes the requests of one of Google's API libraries with an access token.
 *
 * The HTTP client of these libraries (gaxios) loads node-fetch with import() if it has no fetch implementation. A
 * restricted program refuses import(), so the client gets the program's own fetch() there. Anywhere else gaxios keeps
 * its own, which uses the proxy of the environment.
 *
 * Each call has a client of its own: a client keeps its token, and is never shared.
 *
 * The scan of the apps knows this file by its path and gaxios by its version (TenantActionRunner::GoogleClientFile and
 * GaxiosVersion in the module's qlib): an API library must get its client from here, and nothing else.
 */
export const createGoogleClient = (token: string): OAuth2Client => {
  const client = new OAuth2Client(
    isRestrictedProgram()
      ? { transporterOptions: { fetchImplementation: globalThis.fetch } }
      : undefined
  );
  client.setCredentials({ access_token: token });

  return client;
};
