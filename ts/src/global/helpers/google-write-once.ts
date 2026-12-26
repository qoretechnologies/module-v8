// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { isReadMethod } from './unconfirmed-request';
import { sendAndFollow } from './redirected-write';

/**
 * Sends each request of the client.  Google's library repeats a PUT or DELETE request after a server error and after a
 * missing answer: here a request that writes is repeated only after the status 429, and one that the service did not
 * confirm ends with the error that says so.  A repeated deletion could be answered with "not found" although the first
 * one worked, and a repeated change could overwrite what somebody else changed in between.  Redirects are
 * followed here, as an error of the library does not tell if one came before it.
 */
export const sendConfirmed = async (
  request: any,
  send: (request: any) => Promise<any>
): Promise<any> => {
  if (isReadMethod(request.method)) {
    return send(request);
  }
  request.retryConfig ??= { statusCodesToRetry: [[429, 429]], noResponseRetries: 0 };

  return sendAndFollow(
    {
      url: new URL(request.url),
      method: request.method,
      headers: new Headers(request.headers),
      body: request.body,
    },
    (hop) => send({ ...request, ...hop, redirect: 'manual' })
  );
};
