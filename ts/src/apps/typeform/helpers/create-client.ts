// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createClient, Typeform } from '@typeform/api-client';
import { sendWrite } from '../../../global/helpers/send-write';
import { isReadMethod } from '../../../global/helpers/unconfirmed-request';

const TYPEFORM_API_URL = 'https://api.typeform.com';

/**
 * Creates the client of the library.  Its requests that write are sent here: once, and redirects are followed only to
 * the same host.
 */
export const createTypeformClient = ({ token }: { token: string }) => {
  const client = createClient({ token });
  // all parts of the client share this object
  const http: Typeform.HTTPClient = (client.forms as any)._http;
  const { request } = http;
  http.request = async (options: Typeform.Request): Promise<any> => {
    const { method = 'get', url, data, params, headers } = options;
    if (isReadMethod(method)) {
      return request(options);
    }
    const target = new URL(`${TYPEFORM_API_URL}${url}`);
    for (const [name, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== null) {
        target.searchParams.set(name, String(value));
      }
    }
    const answer = await sendWrite(target.href, {
      method: method.toUpperCase(),
      headers: {
        Accept: 'application/json, text/plain, */*',
        ...(data && { 'Content-Type': 'application/json' }),
        ...headers,
        Authorization: `bearer ${token}`,
      },
      ...(data && { body: JSON.stringify(data) }),
    });
    if (!answer.response.ok) {
      const { code, description = "Couldn't make request", details } = answer.data ?? {};
      throw Object.assign(new Error(description), { code, details });
    }

    return answer.data ?? answer.text;
  };

  return client;
};
