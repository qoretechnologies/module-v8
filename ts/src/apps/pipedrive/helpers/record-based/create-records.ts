// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { extractPipedriveError, PipedriveError } from '../../constants';
import { sendPipedriveWrite } from '../client';
import { pipedriveRecordBody, pipedriveTablePath } from './constants';
import { omit } from 'lodash';
import {
  isUsableCreatedId,
  RecordCreation,
  startWrite,
} from '../../../../global/helpers/record-creation';

/**
 * Creates records one after the other
 *
 * The first record that is not created ends the call with an error that says what became of each record (see
 * RecordCreation): a record is refused if Pipedrive answered with a status below 500 other than 408; after a server
 * error, also in Pipedrive's own form, no answer, or an answer without an ID, it may exist (see sendWrite()).  The
 * records after it are not sent.
 */
export const createPipedriveRecords: TQoreCreateRecordsFunction = async (
  context,
  records,
  opts
) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: PipedriveError,
  });

  const table = opts?.table;
  const recordsArray = mapColumnFormatToObject(records);

  if (!table) {
    throw new PipedriveError('The table is required to create Pipedrive records');
  }

  const path = pipedriveTablePath(table);
  // Validate every record before the first request, so that an invalid record cannot leave a partial batch.
  const bodies = recordsArray.map((record) => pipedriveRecordBody(table, record, 'create'));
  const creation = new RecordCreation(table, bodies.length);
  const created: Record<string, any>[] = [];

  // one record after the other: the first one that is not created ends the call
  for (let i = 0; i < bodies.length && !creation.failed; ++i) {
    try {
      const { response, text, data } = await startWrite(() =>
        sendPipedriveWrite({ token, path, body: bodies[i] })
      );
      if (!response.ok) {
        // a status below 500 other than 408: Pipedrive refused the record
        const reason = [data?.error, data?.error_info]
          .filter((part) => typeof part === 'string' && part)
          .join(': ');
        creation.refused(i + 1, reason || text.trim() || `HTTP status ${response.status}`);
        continue;
      }
      const record = data?.data;
      const id = record?.id;
      if (isUsableCreatedId(id)) {
        creation.created(i + 1, id);
        created[i] = record;
      } else {
        creation.notConfirmed(i + 1, 'the answer does not give the ID of the record');
      }
    } catch (error) {
      // a server error, also in Pipedrive's own form, or no answer: the record may exist
      creation.sendFailed(i + 1, error, extractPipedriveError(error));
    }
  }

  let columnData: Record<string, any[]> | undefined;
  if (!creation.failed) {
    try {
      columnData = mapObjectToColumnFormat(
        created.map((data) => ({
          ...omit(data, 'custom_fields'),
          ...data.custom_fields,
        }))
      );
    } catch (error) {
      creation.afterwards(
        `formatting the created records failed: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  creation.finish(PipedriveError);

  return columnData!;
};
