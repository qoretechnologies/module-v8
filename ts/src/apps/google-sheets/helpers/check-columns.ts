// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { GoogleSheetsError } from '../constants';

/**
 * Refuses rows that have a value for a column that the sheet doesn't have: the value would be lost.  Call it before
 * anything is written.
 *
 * @param rows the rows to write; a key without a value is accepted, as nothing is lost
 * @param headers the columns of the sheet
 * @param sheetTitle the title of the sheet, for the error
 * @param ignored keys that are not meant as columns
 */
export const checkGoogleSheetsColumns = (
  rows: Record<string, any>[],
  headers: string[],
  sheetTitle: string,
  ignored: string[] = []
): void => {
  const known = new Set([...headers, ...ignored]);
  const unknown = new Set<string>();

  rows.forEach((row) => {
    Object.entries(row).forEach(([column, value]) => {
      if (value !== undefined && value !== null && !known.has(column)) {
        unknown.add(column);
      }
    });
  });

  if (unknown.size > 0) {
    const names = [...unknown].map((column) => `"${column}"`).join(', ');
    throw new GoogleSheetsError(
      `The sheet "${sheetTitle}" has no column ${names}; nothing was written. ` +
        `Available columns: ${headers.join(', ')}`
    );
  }
};
