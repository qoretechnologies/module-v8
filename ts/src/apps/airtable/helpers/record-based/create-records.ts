// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { isUsableCreatedId, RecordCreation } from '../../../../global/helpers/record-creation';
import { AirtableError } from '../../constants';
import { apiPath } from '../../../../global/helpers/path-id';
import { sendWrite } from '../../../../global/helpers/send-write';
import { AIRTABLE_API_URL, parseTableIdentifier } from './constants';

type TAirtableRecord = {
  id: string;
  createdTime: string;
  fields: Record<string, any>;
};

type TAirtableCreateRecordsResponse = {
  records?: TAirtableRecord[];
};

const AIRTABLE_BATCH_SIZE = 10;

/** The text of Airtable's error: its message or its type; Airtable also gives the type alone */
const getAirtableErrorText = (answer: any): string | undefined => {
  const error = answer?.error;
  if (typeof error === 'string') {
    return error.trim() || undefined;
  }
  const text = [error?.message, error?.type].find(
    (part) => typeof part === 'string' && part.trim()
  );
  return text?.trim();
};

/**
 * Creates records in Airtable in atomic batches of up to 10 records.
 *
 * The first batch with a refusal or unconfirmed outcome stops further batches and throws AirtableError with
 * `created` and `not_created` via RecordCreation.  A status below 500 other than 408 refuses a batch; after a server
 * error, also in Airtable's own form, or without an answer, its records may exist (see sendWrite()).
 */
export const createAirtableRecords: TQoreCreateRecordsFunction = async (
  context,
  records,
  options
) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: AirtableError,
  });

  const table = options?.table;
  const baseId = (options?.baseId || options?.base_id) as string | undefined;

  if (!table) {
    throw new AirtableError('Table name is required to create records.');
  }

  let resolvedBaseId: string;
  let tableId: string;
  try {
    ({ baseId: resolvedBaseId, tableId } = await parseTableIdentifier({
      token,
      tableName: table,
      baseId,
    }));
  } catch (error) {
    if (error instanceof AirtableError) {
      throw error;
    }

    throw new AirtableError(`Failed to create records: ${error}`);
  }

  const recordObjects = mapColumnFormatToObject(records);

  const recordsToCreate = recordObjects.map((record) => {
    const { id, createdTime, ...fields } = record;
    return { fields };
  });

  const creation = new RecordCreation(table, recordsToCreate.length);
  const allCreatedRecords: TAirtableRecord[] = [];

  for (
    let start = 0;
    start < recordsToCreate.length && !creation.failed;
    start += AIRTABLE_BATCH_SIZE
  ) {
    const batch = recordsToCreate.slice(start, start + AIRTABLE_BATCH_SIZE);

    let createdBatch: TAirtableRecord[] | undefined;
    try {
      // sent here, as the library's error loses the status of the answer
      const { response, text, data } = await sendWrite(
        `${AIRTABLE_API_URL}${apiPath`/v0/${resolvedBaseId}/${tableId}`}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: batch, typecast: true }),
        }
      );
      if (!response.ok) {
        // a status below 500 other than 408: Airtable refused the batch
        const reason =
          getAirtableErrorText(data) ?? (text.trim() || `HTTP status ${response.status}`);
        batch.forEach((_, i) => creation.refused(start + i + 1, reason));
        break;
      }
      createdBatch = (data as TAirtableCreateRecordsResponse | undefined)?.records;
    } catch (error) {
      // a server error, also in Airtable's own form, or no answer: the records may exist
      batch.forEach((_, i) =>
        creation.notConfirmed(start + i + 1, error instanceof Error ? error.message : error)
      );
      break;
    }

    if (!Array.isArray(createdBatch) || createdBatch.length !== batch.length) {
      batch.forEach((_, i) =>
        creation.notConfirmed(start + i + 1, 'the answer does not have a result for each record')
      );
      break;
    }

    createdBatch.forEach((record, i) => {
      const place = start + i + 1;
      if (typeof record?.id !== 'string' || !isUsableCreatedId(record.id)) {
        creation.notConfirmed(place, 'the answer does not give the ID of the record');
        return;
      }
      creation.created(place, record.id);
      allCreatedRecords[place - 1] = record;
    });
  }

  let columnData: Record<string, any[]> | undefined;
  if (!creation.failed) {
    try {
      const flattenedRecords = allCreatedRecords.map((record) => ({
        id: record.id,
        createdTime: record.createdTime,
        ...record.fields,
      }));
      columnData = mapObjectToColumnFormat(flattenedRecords);
    } catch (error) {
      creation.afterwards(
        `formatting the created records failed: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  creation.finish(AirtableError);

  return columnData!;
};
