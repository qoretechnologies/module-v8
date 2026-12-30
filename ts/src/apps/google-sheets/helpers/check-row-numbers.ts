// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { GoogleSheetsError } from '../constants';

/**
 * Checks the numbers of the rows that a request changes: whole numbers, starting from 1.
 *
 * A range without a usable start or end is not limited to a row for the Google Sheets API.
 */
export const checkRowNumbers = (rows: unknown[]): void => {
  for (const row of rows) {
    if (!Number.isSafeInteger(row) || (row as number) < 1) {
      throw new GoogleSheetsError(
        `A row number must be a whole number of at least 1; got ${JSON.stringify(row) ?? 'no value'}`
      );
    }
  }
};
