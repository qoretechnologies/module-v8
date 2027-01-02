// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { fetchConfirmed, fetchConfirmedAllowEmpty } from './redirected-write';
import { UnconfirmedRequestError, UNREADABLE } from './unconfirmed-request';

export interface IWriteAnswer {
  response: Response;
  text: string;
  /** the value of the JSON text; not given if the answer has no body, or for a refusal that is no JSON */
  data?: any;
}

export interface ISendWriteOptions {
  /** Allow an empty 2xx body even when Content-Type is JSON (e.g. HTTP 201 with Location); non-empty invalid JSON still fails */
  allowEmptyOk?: boolean;
}

/**
 * Sends a request that writes for a client library that has no way to give it a function that sends its requests.  The
 * rules are those of fetchConfirmed(); a refusal is an answer, and the caller makes the library's error of it.  A
 * success has JSON or no body: any other text, such as the page of a proxy, does not confirm the request.
 */
export const sendWrite = async (
  url: string,
  init: RequestInit,
  options?: ISendWriteOptions
): Promise<IWriteAnswer> => {
  const response = await (options?.allowEmptyOk ? fetchConfirmedAllowEmpty : fetchConfirmed)(
    url,
    init
  );
  let text: string;
  try {
    text = await response.text();
  } catch {
    if (response.ok) {
      throw new UnconfirmedRequestError(response.status, UNREADABLE);
    }
    text = '';
  }
  try {
    return { response, text, data: JSON.parse(text) };
  } catch {
    if (response.ok && text.trim()) {
      throw new UnconfirmedRequestError(response.status, UNREADABLE);
    }

    return { response, text };
  }
};
