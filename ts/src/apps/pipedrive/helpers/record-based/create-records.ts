// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { extractPipedriveError, PipedriveError } from '../../constants';
import { pipedriveApiClient } from '../client';
import { pipedriveRecordBody, pipedriveTablePath } from './constants';
import { omit } from 'lodash';
import { RecordCreation } from '../../../../global/helpers/record-creation';

/**
 * Creates records one after the other
 *
 * The first record that is not created ends the call with an error that says what became of each record (see
 * RecordCreation): a record is refused if Pipedrive answered with its error form; after any other error, or an answer
 * without an ID, it may exist.  The records after it are not sent.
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
      const response = await pipedriveApiClient<Record<string, any>>({
        token,
        method: 'POST',
        body: bodies[i],
        object: 'data',
        path,
      });
      const id = response?.id;
      if (typeof id === 'string' || typeof id === 'number') {
        creation.created(i + 1, id);
        created[i] = response;
      } else {
        creation.notConfirmed(i + 1, 'the answer does not give the ID of the record');
      }
    } catch (error) {
      const answer = parsePipedriveAnswer(error);
      // Pipedrive's own error form refuses the record; after any other error it may exist
      if (answer?.success === false && typeof answer.error === 'string') {
        creation.refused(
          i + 1,
          [answer.error, answer.error_info]
            .filter((part) => typeof part === 'string' && part)
            .join(': ')
        );
      } else {
        creation.notConfirmed(i + 1, extractPipedriveError(error));
      }
    }
  }

  creation.finish(PipedriveError);

  return mapObjectToColumnFormat(
    created.map((data) => ({
      ...omit(data, 'custom_fields'),
      ...data.custom_fields,
    }))
  );
};

/** Pipedrive's answer in the error of a request, whose text is the answer */
const parsePipedriveAnswer = (error: any): any => {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!message.startsWith('{')) {
    return undefined;
  }
  try {
    return JSON.parse(message);
  } catch {
    return undefined;
  }
};
