// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { MondayError } from '../constants';

/** The most characters of Monday's reason that an error gives */
const MAX_REASON_LENGTH = 200;

/**
 * Monday's answer to a request that changes one item
 *
 * A refusal has HTTP status 200 too: with a list of errors, and data that can be partial or an empty list, or with the
 * error at the top of the answer in the older form.
 */
type TMondayMutationAnswer = {
  data?: Record<string, { id?: string | number; name?: string } | null | undefined> | null;
  errors?: { message?: string }[];
  error_message?: string;
};

/** Returns Monday's reason on one line, without the login */
const getReason = (answer: TMondayMutationAnswer, token: string): string => {
  const messages = Array.isArray(answer.errors) ? answer.errors.map((err) => err?.message) : [];
  const text = [...messages, answer.error_message]
    .filter((message) => typeof message === 'string' && message.trim())
    .join('; ')
    .split(token)
    .join('***')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) {
    return 'the service gave no reason';
  }
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 3)}...` : text;
};

/**
 * Returns the item that Monday has changed, or raises an error if its answer does not confirm the change
 *
 * @param answer Monday's answer
 * @param action the name of the action, for the error; ex: "delete record"
 * @param field the name of the mutation in the request
 * @param change what was asked for, for the error; ex: "deleted"
 * @param token the login of the connection: the error never gives it
 */
export const getMondayMutationResult = (
  answer: unknown,
  action: string,
  field: string,
  change: string,
  token: string
): { id?: string | number; name?: string } => {
  const mutationAnswer = answer as TMondayMutationAnswer;
  const item = mutationAnswer.data?.[field];
  if (!item?.id) {
    throw new MondayError(
      `Action "${action}": Monday did not confirm that the item was ${change}: ` +
        getReason(mutationAnswer, token)
    );
  }
  return item;
};
