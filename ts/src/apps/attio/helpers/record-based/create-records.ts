// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  EQoreRecordBasedAppErrorCodes,
  TQoreCreateRecordsFunction,
} from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import { AttioError, extractAttioErrorMessage } from '../../constants';
import { attioApiClient } from '../client';
import { formatAttioResponse, TAttioRecordAttributes } from '../format-response';

const ATTIO_SERVER_TYPES = new Set(['server_error', 'internal_error']);
const ATTIO_SERVER_CODES = new Set([
  'internal_server_error',
  'service_unavailable',
  'bad_gateway',
  'gateway_timeout',
]);

/** Parses Attio's JSON error body from a QorusRequest error message, if present */
const parseAttioAnswer = (error: unknown): any => {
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
 * Classifies an Attio record creation error as either an explicit refusal (4xx Attio error payload)
 * or an unconfirmed outcome (5xx server error, non-JSON error page, timeout, or broken connection).
 */
const classifyAttioError = (
  error: unknown
): { refused: boolean; reason: string; duplicate: boolean } => {
  const transportStatus = (error as { statusCode?: unknown } | null)?.statusCode;
  const answer = parseAttioAnswer(error);
  if (answer && typeof answer === 'object') {
    const statusCode = typeof answer.status_code === 'number' ? answer.status_code : undefined;
    const type = typeof answer.type === 'string' ? answer.type : undefined;
    const code = typeof answer.code === 'string' ? answer.code : undefined;
    const message = typeof answer.message === 'string' ? answer.message.trim() : undefined;
    const reason = message || code || String(extractAttioErrorMessage(error));

    if (
      transportStatus === 0 ||
      (typeof transportStatus === 'number' && transportStatus >= 500) ||
      (statusCode !== undefined && statusCode >= 500) ||
      (type && ATTIO_SERVER_TYPES.has(type)) ||
      (code && ATTIO_SERVER_CODES.has(code))
    ) {
      return { refused: false, reason, duplicate: false };
    }
    const isClientTransportStatus =
      typeof transportStatus === 'number' && transportStatus >= 400 && transportStatus < 500;
    const isClientBodyStatus = statusCode !== undefined && statusCode >= 400 && statusCode < 500;
    const isDuplicate = code === 'uniqueness_conflict';
    if (isClientTransportStatus || isClientBodyStatus || isDuplicate || (code && message)) {
      return {
        refused: true,
        reason,
        duplicate: isDuplicate,
      };
    }
  }
  return {
    refused: false,
    reason: String(extractAttioErrorMessage(error)),
    duplicate: false,
  };
};

/**
 * Creates records in Attio one at a time via POST /v2/objects/{table}/records or /v2/lists/{table}/entries.
 *
 * The first refused or unconfirmed record stops further requests and throws AttioError with `created` and
 * `not_created` via RecordCreation. If formatting the created records via the follow-up `/attributes` readback fails,
 * RecordCreation.afterwards() preserves every created record ID in the thrown error.
 */
export const createAttioRecords: TQoreCreateRecordsFunction = async (context, records, opts) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: AttioError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new AttioError('Table name is required');
  }

  const recordsArray = mapColumnFormatToObject<Record<string, any>>(records);
  if (!recordsArray.length) {
    throw new AttioError(`No records were created in table ${tableName}`);
  }

  const table = tableName.includes(' [') ? tableName.split(' [')[0] : tableName;
  const target: 'lists' | 'objects' = tableName.includes(' [') ? 'lists' : 'objects';
  const path = target === 'objects' ? `objects/${table}/records` : `lists/${table}/entries`;

  const creation = new RecordCreation(tableName, recordsArray.length);
  const createdRecords: Array<TAttioRecordAttributes> = [];
  let isDuplicate = false;

  for (let i = 0; i < recordsArray.length && !creation.failed; ++i) {
    const place = i + 1;
    const requestBody = {
      data: {
        values: recordsArray[i],
      },
    };

    let response: TAttioRecordAttributes | undefined;
    try {
      response = await attioApiClient<TAttioRecordAttributes>({
        path,
        method: 'POST',
        object: 'data',
        token,
        body: requestBody,
      });
    } catch (error) {
      const { refused, reason, duplicate } = classifyAttioError(error);
      if (refused) {
        isDuplicate ||= duplicate;
        creation.refused(place, reason);
      } else {
        creation.notConfirmed(place, reason);
      }
      break;
    }

    const id =
      target === 'lists'
        ? (response as unknown as { id?: { entry_id?: unknown } })?.id?.entry_id
        : response?.id?.record_id;
    if (typeof id !== 'string' || !id) {
      creation.notConfirmed(place, 'the answer does not give the ID of the record');
      break;
    }

    creation.created(place, id);
    createdRecords.push(response);
  }

  let formattedRecords: Record<string, any>[] = [];
  if (!creation.failed) {
    try {
      formattedRecords = (await formatAttioResponse(
        {
          data: createdRecords,
        },
        target,
        table,
        token
      )) as Record<string, any>[];
    } catch (error) {
      creation.afterwards(
        `formatting the created records failed: ${extractAttioErrorMessage(error)}`
      );
    }
  }

  creation.finish(
    AttioError,
    isDuplicate ? EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD : undefined
  );

  return mapObjectToColumnFormat(formattedRecords);
};
