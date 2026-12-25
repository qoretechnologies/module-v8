// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  getUnconfirmedError,
  isReadMethod,
  isUnconfirmedStatus,
  UnconfirmedRequestError,
  wasNeverSent,
} from './unconfirmed-request';

/**
 * Sends each request of the client.  Google's library repeats a PUT or DELETE request after a server error and after a
 * missing answer: here a request that writes is repeated only after the status 429, and one that the service did not
 * confirm ends with the error that says so.  A repeated deletion could be answered with "not found" although the first
 * one worked, and a repeated change could overwrite what somebody else changed in between.
 */
export const sendConfirmed = async (
  request: any,
  send: (request: any) => Promise<any>
): Promise<any> => {
  if (isReadMethod(request.method)) {
    return send(request);
  }
  request.retryConfig ??= { statusCodesToRetry: [[429, 429]], noResponseRetries: 0 };
  let response: any;
  try {
    response = await send(request);
  } catch (error) {
    throw wasNeverSent(error) ? error : getUnconfirmedError(error);
  }
  if (isUnconfirmedStatus(response.status)) {
    throw new UnconfirmedRequestError(response.status);
  }

  return response;
};
