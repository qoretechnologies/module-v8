// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import { AirtableError } from '../../constants';
import { airtableApiClient, parseTableIdentifier } from './constants';

type TAirtableRecord = {
  id: string;
  createdTime: string;
  fields: Record<string, any>;
};

type TAirtableCreateRecordsResponse = {
  records?: TAirtableRecord[];
};

const AIRTABLE_BATCH_SIZE = 10;

const AIRTABLE_SERVER_ERROR_TYPES = new Set([
  'INTERNAL_SERVER_ERROR',
  'SERVICE_UNAVAILABLE',
  'BAD_GATEWAY',
  'GATEWAY_TIMEOUT',
  'SERVER_ERROR',
]);

/** Parses Airtable's JSON error body from a QorusRequest error message, if present */
const parseAirtableAnswer = (error: unknown): any => {
  const message = error instanceof Error ? error.message.trim() : '';
  if (!message.startsWith('{')) {
    return undefined;
  }
  try {
    return JSON.parse(message);
  } catch {
    return undefined;
  }
};

/**
 * Classifies an Airtable batch-create error as either an explicit batch refusal (non-server Airtable error payload)
 * or an unconfirmed outcome (server error, non-JSON error page, timeout, or broken connection).
 */
const classifyAirtableError = (error: unknown): { refused: boolean; reason: string } => {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  const isServerStatus = status === 0 || (typeof status === 'number' && status >= 500);
  const answer = parseAirtableAnswer(error);
  const err = answer?.error;
  if (typeof err === 'string' && err.trim()) {
    const type = err.trim();
    return {
      refused: !isServerStatus && !AIRTABLE_SERVER_ERROR_TYPES.has(type.toUpperCase()),
      reason: type,
    };
  }
  if (err && typeof err === 'object') {
    const type = typeof err.type === 'string' ? err.type.trim() : undefined;
    const message = typeof err.message === 'string' ? err.message.trim() : undefined;
    if (type || message) {
      const isServerType = Boolean(type && AIRTABLE_SERVER_ERROR_TYPES.has(type.toUpperCase()));
      return {
        refused: Boolean(type) && !isServerStatus && !isServerType,
        reason: message || type!,
      };
    }
  }
  return {
    refused: false,
    reason: error instanceof Error ? error.message : String(error),
  };
};

/**
 * Creates records in Airtable in atomic batches of up to 10 records.
 *
 * The first batch with a refusal or unconfirmed outcome stops further batches and throws AirtableError with
 * `created` and `not_created` via RecordCreation.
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
      const response = await airtableApiClient<TAirtableCreateRecordsResponse>({
        token,
        path: `/v0/${resolvedBaseId}/${tableId}`,
        method: 'POST',
        body: {
          records: batch,
          typecast: true,
        },
      });
      createdBatch = response?.records;
    } catch (batchError) {
      const { refused, reason } = classifyAirtableError(batchError);
      batch.forEach((_, i) =>
        refused
          ? creation.refused(start + i + 1, reason)
          : creation.notConfirmed(start + i + 1, reason)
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
      if (typeof record?.id !== 'string' || !record.id) {
        creation.notConfirmed(place, 'the answer does not give the ID of the record');
        return;
      }
      creation.created(place, record.id);
      allCreatedRecords[place - 1] = record;
    });
  }

  creation.finish(AirtableError);

  const flattenedRecords = allCreatedRecords.map((record) => ({
    id: record.id,
    createdTime: record.createdTime,
    ...record.fields,
  }));

  return mapObjectToColumnFormat(flattenedRecords);
};
