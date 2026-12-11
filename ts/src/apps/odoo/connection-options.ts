// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { getOdooEndpoint, TOdooConnection } from './client';

/** The REST connection options that an Odoo connection's own options determine */
export type TOdooRestOptions = {
  url: string;
  ping_path: string;
  ping_body: Record<string, unknown>;
  headers?: Record<string, string>;
  ping_headers?: Record<string, string>;
};

/**
 * Returns the URL and connection test of an Odoo REST connection: with an API key, a JSON-2 call that needs it
 * (the user's context); otherwise a JSON-RPC login
 *
 * The ping path is absolute (the REST client sends a path that starts with "/" to the URL's host), so it includes the
 * path of a server published under one, as "https://example.com/erp".
 *
 * @param connection the Odoo options of the connection
 * @param headers the connection's own "headers" option, which the API key's headers are added to
 *
 * @throws OdooError when an option is missing or invalid
 */
export const getOdooConnectionOptions = (
  connection: TOdooConnection,
  headers?: Record<string, string>
): TOdooRestOptions => {
  const { url, database, api } = getOdooEndpoint(connection);
  const basePath = new URL(url).pathname.replace(/\/+$/, '');
  if (api === 'json2') {
    const apiHeaders: Record<string, string> = {
      ...(headers ?? {}),
      Authorization: `bearer ${connection.api_key?.trim()}`,
    };
    if (database) {
      apiHeaders['X-Odoo-Database'] = database;
    }
    return {
      url,
      ping_path: `${basePath}/json/2/res.users/context_get`,
      ping_body: {},
      headers: apiHeaders,
      ping_headers: apiHeaders,
    };
  }
  return {
    url,
    ping_path: `${basePath}/jsonrpc`,
    ping_body: {
      jsonrpc: '2.0',
      method: 'call',
      params: {
        service: 'common',
        method: 'login',
        args: [database, connection.username?.trim(), connection.password],
      },
      id: 1,
    },
  };
};
