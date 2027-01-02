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
import {
  isUsableCreatedId,
  RecordCreation,
  startWrite,
} from '../../../../global/helpers/record-creation';
import { ATTIO_APP_API_URL, AttioError, extractAttioErrorMessage } from '../../constants';
import { apiPath } from '../../../../global/helpers/path-id';
import { sendWrite } from '../../../../global/helpers/send-write';
import { formatAttioResponse, TAttioRecordAttributes } from '../format-response';

/**
 * Creates records in Attio one at a time via POST /v2/objects/{table}/records or /v2/lists/{table}/entries.
 *
 * The first refused or unconfirmed record stops further requests and throws AttioError with `created` and
 * `not_created` via RecordCreation: a status below 500 other than 408 refuses a record; after a server error, also in
 * Attio's own form, or without an answer, it may exist (see sendWrite()). If formatting the created records via the
 * follow-up `/attributes` readback fails, RecordCreation.afterwards() preserves every created record ID in the thrown
 * error.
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
  const address = `${ATTIO_APP_API_URL}${
    target === 'objects'
      ? apiPath`/v2/objects/${table}/records`
      : apiPath`/v2/lists/${table}/entries`
  }`;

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
      // sent here, as the library's error loses the status of the answer
      const {
        response: answer,
        text,
        data,
      } = await startWrite(() =>
        sendWrite(address, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        })
      );
      if (!answer.ok) {
        // a status below 500 other than 408: Attio refused the record
        isDuplicate ||= data?.code === 'uniqueness_conflict';
        const reason = [data?.message, data?.code].find(
          (part) => typeof part === 'string' && part.trim()
        );
        creation.refused(place, reason?.trim() ?? (text.trim() || `HTTP status ${answer.status}`));
        break;
      }
      response = data?.data;
    } catch (error) {
      // a server error, also in Attio's own form, or no answer: the record may exist
      creation.sendFailed(place, error);
      break;
    }

    const id =
      target === 'lists'
        ? (response as unknown as { id?: { entry_id?: unknown } })?.id?.entry_id
        : response?.id?.record_id;
    if (!response || typeof id !== 'string' || !isUsableCreatedId(id)) {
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
