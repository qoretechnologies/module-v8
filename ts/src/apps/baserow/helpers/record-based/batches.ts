// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { chunk } from 'lodash';
import { apiPath } from '../../../../global/helpers/path-id';
import { baserowClient } from '../../client';
import { BaserowError } from '../../constants';

/** The number of rows that Baserow takes in a request, and gives in a page, at most */
export const BASEROW_BATCH_SIZE = 200;

/** The time for reading all rows that match a condition */
const READ_TIMEOUT = 600_000;

/** Returns the IDs of all rows of a table that match the filter; an error is raised if a page cannot be read */
export const getBaserowRowIds = async (options: {
  token: string;
  url: string;
  tableId: number;
  params: Record<string, string>;
}): Promise<number[]> => {
  const { token, url, tableId, params } = options;
  const rows = await baserowClient.fetchPaginated<{ id: number }>({
    path: apiPath`database/rows/table/${tableId}`,
    token,
    connectionOptions: { url },
    params,
    itemsPath: 'results',
    limit: BASEROW_BATCH_SIZE,
    maxResults: Number.MAX_SAFE_INTEGER,
    fetchDelay: 0,
    timeout: READ_TIMEOUT,
  });

  return rows.map(({ id }) => id);
};

/**
 * Sends rows in as many requests as Baserow needs for them, one after the other.
 *
 * An error of a later request says how many rows the earlier ones have changed, as those stay changed.
 *
 * @param rows the rows, or their IDs
 * @param done what the request does with the rows, such as "updated", for the error
 * @param send sends one batch
 * @returns the answers in the order of the rows
 */
export const inBaserowBatches = async <Row, Answer>(
  rows: Row[],
  done: string,
  send: (batch: Row[]) => Promise<Answer>
): Promise<Answer[]> => {
  const answers: Answer[] = [];

  for (const batch of chunk(rows, BASEROW_BATCH_SIZE)) {
    try {
      answers.push(await send(batch));
    } catch (error) {
      if (!answers.length) {
        throw error;
      }

      const count = answers.length * BASEROW_BATCH_SIZE;
      throw new BaserowError(
        `${count} of ${rows.length} rows were ${done} before the error: ${error}`
      );
    }
  }

  return answers;
};
