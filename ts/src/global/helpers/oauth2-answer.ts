// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { ConnectionOptionError } from './connection-option-error';

/**
 * Returns a value that the provider names with its OAuth2 answer, for a post-auth function
 * (`set_options_post_auth`, `set_options_post_auth_code`).
 *
 * The value of the answer is taken before the connection option of the same name: `conn_opts` holds the options of the
 * connection, in whose place no value of the answer is given.  The caller checks the form of the value.
 *
 * @param context the context of the post-auth function
 * @param name the name of the value
 */
export const getOAuth2AnswerValue = (context: unknown, name: string): unknown => {
  const { oauth2_answer, conn_opts } = (context ?? {}) as {
    oauth2_answer?: Record<string, unknown>;
    conn_opts?: Record<string, unknown>;
  };
  return oauth2_answer?.[name] ?? conn_opts?.[name];
};

/**
 * Returns the ID of an account that the provider names with its OAuth2 answer; see getOAuth2AnswerValue()
 *
 * @param context the context of the post-auth function
 * @param name the name of the value
 * @param pattern the form of the ID, for the complete value
 *
 * @returns the ID, or undefined if there is none
 *
 * @throws ConnectionOptionError the value does not have the form of an ID
 */
export const getOAuth2AnswerId = (
  context: unknown,
  name: string,
  pattern: RegExp
): string | undefined => {
  const value = getOAuth2AnswerValue(context, name);
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const id = typeof value === 'number' ? String(value) : value;
  if (typeof id !== 'string' || !pattern.test(id)) {
    throw new ConnectionOptionError(
      `connection option "${name}" has the value ${JSON.stringify(value)}, which is not an account ID`,
      name
    );
  }
  return id;
};
