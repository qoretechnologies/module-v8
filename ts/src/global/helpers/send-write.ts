// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { fetchConfirmed } from './redirected-write';
import { UnconfirmedRequestError, UNREADABLE } from './unconfirmed-request';

export interface IWriteAnswer {
  response: Response;
  text: string;
  /** the value of the JSON text; not given if it is none */
  data?: any;
}

/**
 * Sends a request that writes for a client library that has no way to give it a function that sends its requests.  The
 * rules are those of fetchConfirmed(); a refusal is an answer, and the caller makes the library's error of it.
 */
export const sendWrite = async (url: string, init: RequestInit): Promise<IWriteAnswer> => {
  const response = await fetchConfirmed(url, init);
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
    return { response, text };
  }
};
