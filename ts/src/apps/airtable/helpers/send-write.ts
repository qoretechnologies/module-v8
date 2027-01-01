// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import getDelay from 'airtable/lib/exponential_backoff_with_jitter';
import toQueryString from 'airtable/lib/object_to_query_param_string';
import version from 'airtable/lib/package_version';
import { apiPath, rawPath } from '../../../global/helpers/path-id';
import { sendWrite } from '../../../global/helpers/send-write';
import { UnconfirmedRequestError, UNREADABLE } from '../../../global/helpers/unconfirmed-request';

const TOO_MANY_REQUESTS = 429;

/** The answer as the library gives it to its callers, and the value of its body */
type TAnswer = { response: Response & { statusCode: number }; data: any };

/**
 * Sends a request that writes as the library does, but follows redirects only to the same host.  As in the library, it
 * is sent again only after the status 429, and each attempt has the time limit of the client.
 */
export const sendAirtableWrite = async (
  base: any,
  method: string,
  path: string,
  params: unknown,
  body: unknown
): Promise<TAnswer> => {
  const {
    _endpointUrl,
    _apiVersionMajor,
    _apiVersion,
    _apiKey,
    _requestTimeout,
    _noRetryIfRateLimited,
  } = base._airtable;
  // the callers encode the base, and the library the rest of the path
  const url = apiPath`${rawPath(_endpointUrl)}/v${_apiVersionMajor}/${rawPath(base.getId())}${rawPath(path)}`;
  const query = toQueryString(params);
  const address = query ? `${url}?${query}` : url;
  for (let repeat = 0; ; ++repeat) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), _requestTimeout);
    try {
      const { response, data } = await sendWrite(address, {
        method,
        headers: {
          authorization: `Bearer ${_apiKey}`,
          'x-api-version': _apiVersion,
          'x-airtable-application-id': base.getId(),
          'content-type': 'application/json',
          'user-agent': `Airtable.js/${version}`,
        },
        ...(body !== null && { body: JSON.stringify(body) }),
        signal: controller.signal,
      });
      if (response.status !== TOO_MANY_REQUESTS || _noRetryIfRateLimited) {
        const error = base._checkStatusForError(response.status, data);
        if (error) {
          throw error;
        }
        if (!data || typeof data !== 'object') {
          throw new UnconfirmedRequestError(response.status, UNREADABLE);
        }

        return { response: Object.assign(response, { statusCode: response.status }), data };
      }
    } finally {
      clearTimeout(timeout);
    }
    await new Promise((resolve) => setTimeout(resolve, getDelay(repeat)));
  }
};
