import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { mapObjectToColumnFormat } from '../../../../global/helpers';
import { GoogleSheetsError } from '../../constants';
import { quoteSheetTitle } from '../../actions/constants';
import { createGoogleSheetsClient } from '../constants';
import {
  columnIndexToLetter,
  extractRowIds,
  getGoogleSheetsRecordCallValues,
  getGoogleSheetsTableIdByName,
} from './constants';

export const searchGoogleSheetsRecords: TQoreSearchRecordsFunction = async (
  ctx,
  whereConditions,
  opts
) => {
  const { token, sheet_id } = getGoogleSheetsRecordCallValues(ctx, opts);

  const tableName = opts?.table;

  if (!tableName) {
    throw new GoogleSheetsError('Table name is required in opts.table');
  }

  const spreadsheetId = await getGoogleSheetsTableIdByName(token, tableName);

  if (!spreadsheetId) {
    throw new GoogleSheetsError(`Spreadsheet with name ${tableName} not found`);
  }

  try {
    const rowIds = extractRowIds(whereConditions);
    const sheetsClient = createGoogleSheetsClient(token);

    const spreadsheet = await sheetsClient.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets.properties',
    });

    const sheets = spreadsheet.data.sheets || [];
    const targetSheet = sheets.find((s) => s.properties?.sheetId?.toString() === sheet_id);

    if (!targetSheet || !targetSheet.properties?.title) {
      throw new GoogleSheetsError(`Sheet with ID ${sheet_id} not found or has no title`);
    }

    const sheetTitle = targetSheet.properties.title;

    const headerResponse = await sheetsClient.spreadsheets.values.get({
      spreadsheetId,
      range: `${quoteSheetTitle(sheetTitle)}!1:1`,
    });

    const headers = headerResponse.data.values?.[0] || [];

    if (headers.length === 0) {
      throw new GoogleSheetsError('No headers found in the first row of the sheet');
    }

    const lastColumn = columnIndexToLetter(headers.length - 1);
    const ranges = rowIds.map((rowId) => `${quoteSheetTitle(sheetTitle)}!A${rowId}:${lastColumn}${rowId}`);

    const batchResponse = await sheetsClient.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges,
      majorDimension: 'ROWS',
    });

    const allRows: Record<string, any>[] = [];

    batchResponse.data.valueRanges?.forEach((valueRange, index) => {
      const rowId = rowIds[index];
      const values = valueRange.values;

      if (values && values.length > 0) {
        // fromEntries() makes a field of every name, also of "__proto__"
        allRows.push(
          Object.fromEntries([
            ['_rowId', rowId],
            ...headers.map((header, colIndex) => [header, values[0][colIndex] || '']),
          ])
        );
      }
    });

    const maxLimit = opts.limit as number | undefined;
    let currentIndex = 0;
    let recordsReturned = 0;

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      if (currentIndex >= allRows.length) {
        return null;
      }

      if (maxLimit !== undefined && recordsReturned >= maxLimit) {
        return null;
      }

      const effectiveBlockSize = maxLimit !== undefined
        ? Math.min(blockSize, maxLimit - recordsReturned)
        : blockSize;

      const endIndex = Math.min(currentIndex + effectiveBlockSize, allRows.length);
      const chunk = allRows.slice(currentIndex, endIndex);

      currentIndex = endIndex;
      recordsReturned += chunk.length;

      if (chunk.length === 0) {
        return null;
      }

      return mapObjectToColumnFormat(chunk);
    };

    return get_records;
  } catch (error) {
    if (error instanceof GoogleSheetsError) {
      throw error;
    }
    throw new GoogleSheetsError(
      `Failed to search records in spreadsheet ${tableName}: ${error.message || error}`
    );
  }
};
