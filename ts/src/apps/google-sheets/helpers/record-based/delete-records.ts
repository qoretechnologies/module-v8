import { TQoreDeleteRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { GoogleSheetsError } from '../../constants';
import { createGoogleSheetsClient } from '../constants';
import { extractRowIds, getGoogleSheetsRecordCallValues, getGoogleSheetsTableIdByName } from './constants';

export const deleteGoogleSheetsRecords: TQoreDeleteRecordsFunction = async (
  context,
  whereConditions,
  opts
) => {
  const { token, sheet_id } = getGoogleSheetsRecordCallValues(context, opts);

  const tableName = opts?.table;

  if (!tableName) {
    throw new GoogleSheetsError('Table name is required');
  }

  const spreadsheetId = await getGoogleSheetsTableIdByName(token, tableName);

  if (!spreadsheetId) {
    throw new GoogleSheetsError(`Spreadsheet with name ${tableName} not found`);
  }

  try {
    const rowIds = extractRowIds(whereConditions);
    const sheetsClient = createGoogleSheetsClient(token);

    if (rowIds.length === 0) {
      return 0;
    }

    const spreadsheet = await sheetsClient.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets.properties',
    });

    // the API takes a request without a valid ID as one for the sheet with the ID 0
    const sheetId = spreadsheet.data.sheets?.find(
      (s) => s.properties?.sheetId?.toString() === sheet_id
    )?.properties?.sheetId;

    if (typeof sheetId !== 'number') {
      throw new GoogleSheetsError(`Sheet with ID ${sheet_id} not found in spreadsheet`);
    }

    const sortedRowIds = [...rowIds].sort((a, b) => b - a);
    const requests = sortedRowIds.map((rowId) => ({
      deleteDimension: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: rowId - 1,
          endIndex: rowId,
        },
      },
    }));

    await sheetsClient.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests,
      },
    });

    return sortedRowIds.length;
  } catch (error) {
    if (error instanceof GoogleSheetsError) {
      throw error;
    }
    throw new GoogleSheetsError(`Failed to delete records: ${(error as Error).message}`);
  }
};
