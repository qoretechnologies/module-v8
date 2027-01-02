/**
 * QuickBooks Create Records
 *
 * Creates records using the QuickBooks batch API (up to 25 per batch request).
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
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
import { isUnconfirmedRequest } from '../../../../global/helpers/unconfirmed-request';
import { QuickbooksError } from '../../constants';
import { createQuickbooksClient, getQuickbooksErrorMessage } from '../constants';
import {
  BATCH_SIZE,
  ENTITY_CAPABILITIES,
  QuickbooksRecordError,
  validateEntityType,
} from './constants';

/**
 * Inspects a QuickBooks Fault payload and determines whether it contains recognizable client-side
 * refusal evidence (at least one valid Error object with a non-empty Detail, Message, or code, and
 * not a SystemFault/SERVICE error). Malformed or system faults remain unconfirmed.
 */
const parseQuickbooksFault = (fault: unknown): { refused: boolean; detail: string } => {
  if (!fault || typeof fault !== 'object' || Array.isArray(fault)) {
    return { refused: false, detail: 'the answer has a malformed error' };
  }
  const record = fault as Record<string, unknown>;
  const faultType = typeof record.type === 'string' ? record.type.trim() : '';
  const errors = Array.isArray(record.Error)
    ? record.Error.filter(
        (entry): entry is Record<string, unknown> =>
          !!entry && typeof entry === 'object' && !Array.isArray(entry)
      )
    : [];
  const first = errors[0];
  const message =
    first && typeof first.Detail === 'string' && first.Detail.trim()
      ? first.Detail.trim()
      : first && typeof first.Message === 'string' && first.Message.trim()
        ? first.Message.trim()
        : '';
  const hasCode =
    first &&
    ((typeof first.code === 'string' && first.code.trim().length > 0) ||
      typeof first.code === 'number');
  if (!first || (!message && !hasCode)) {
    return { refused: false, detail: 'the answer has a malformed error' };
  }
  const detail = message || `QuickBooks error code ${first.code}`;
  if (faultType && /^(systemfault|service)$/i.test(faultType)) {
    return { refused: false, detail };
  }
  return { refused: true, detail };
};

/**
 * Classifies a whole-batch request error: only an explicit 4xx status (excluding 408) or a
 * recognizable non-SystemFault Fault error is a refusal; 5xx, 408, SystemFault, malformed faults,
 * lost connections, and unreadable answers leave the batch unconfirmed.
 */
const classifyBatchRequestError = (error: any): { refused: boolean; reason: string } => {
  if (isUnconfirmedRequest(error)) {
    return { refused: false, reason: getQuickbooksErrorMessage(error) };
  }
  if (
    error?.errorResponse &&
    typeof error.errorResponse === 'object' &&
    'Fault' in error.errorResponse
  ) {
    const { refused, detail } = parseQuickbooksFault(error.errorResponse.Fault);
    return { refused, reason: detail };
  }
  const status = error?.response?.status;
  const refused = typeof status === 'number' && status >= 400 && status < 500 && status !== 408;
  return { refused, reason: getQuickbooksErrorMessage(error) };
};

/**
 * Create QuickBooks records using the batch API.
 * Records are chunked into groups of 25 (QB batch limit).
 *
 * QuickBooks returns one BatchItemResponse entry per bId. The first batch with any record that was
 * not created ends the call with an error that says what became of each record (see RecordCreation);
 * no later batch is sent. Per-item Faults other than SystemFault and whole-request 4xx refusals
 * (excluding 408) are recorded as refused; SystemFaults, 5xx/408/network errors, malformed batch
 * responses, missing or duplicate bIds, and entities without an Id are recorded as notConfirmed.
 */
export const createQuickbooksRecords: TQoreCreateRecordsFunction = async (
  context,
  records,
  options
) => {
  const { token, realm_id, instance_type } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'realm_id', 'instance_type'],
    ErrorClass: QuickbooksError,
  });

  const tableName = options?.table;

  if (!tableName) {
    throw new QuickbooksRecordError('Table name is required to create records.');
  }

  const entityType = validateEntityType(tableName);
  const capabilities = ENTITY_CAPABILITIES[entityType];

  if (!capabilities.create) {
    throw new QuickbooksRecordError(`Entity type ${entityType} does not support creation`);
  }

  const client = createQuickbooksClient({ token, realm_id, instance_type });

  // Convert column format to array of records
  const recordsArray = mapColumnFormatToObject(records);
  const creation = new RecordCreation(tableName, recordsArray.length);
  const createdRecords: Record<string, unknown>[] = [];

  // Process in batches of 25
  for (let start = 0; start < recordsArray.length && !creation.failed; start += BATCH_SIZE) {
    const batch = recordsArray.slice(start, start + BATCH_SIZE);

    // Build batch request items
    const batchItems = batch.map((record, idx) => ({
      bId: `create_${start + idx}`,
      operation: 'create',
      [entityType]: record,
    }));

    let batchResponse: Record<string, unknown> | undefined;
    try {
      batchResponse = (await startWrite(() => {
        // the library makes the body after it has returned its promise
        JSON.stringify(batchItems);
        return client.batch(batchItems);
      })) as Record<string, unknown>;
    } catch (batchError) {
      const { refused, reason } = classifyBatchRequestError(batchError);
      batch.forEach((_, idx) => {
        const place = start + idx + 1;
        if (refused) {
          creation.refused(place, reason);
        } else {
          creation.sendFailed(place, batchError, reason);
        }
      });
      break;
    }

    const batchItemResponses = batchResponse?.BatchItemResponse;
    if (!Array.isArray(batchItemResponses)) {
      batch.forEach((_, idx) =>
        creation.notConfirmed(start + idx + 1, 'the answer does not have a result for each record')
      );
      break;
    }

    // Index batch response items by bId so order mismatches, missing items, or duplicates are caught
    const byBId = new Map<string, Record<string, unknown>[]>();
    for (const raw of batchItemResponses) {
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const item = raw as Record<string, unknown>;
        if (typeof item.bId === 'string') {
          const list = byBId.get(item.bId) ?? [];
          list.push(item);
          byBId.set(item.bId, list);
        }
      }
    }

    batchItems.forEach(({ bId }, idx) => {
      const place = start + idx + 1;
      const matches = byBId.get(bId);
      if (!matches || matches.length === 0) {
        creation.notConfirmed(place, 'the answer does not have a result for the record');
        return;
      }
      if (matches.length > 1) {
        creation.notConfirmed(place, 'the answer has more than one result for the record');
        return;
      }

      const item = matches[0];
      const entity = item[entityType];
      if (entity && typeof entity === 'object' && !Array.isArray(entity)) {
        const id = (entity as Record<string, unknown>).Id;
        if (isUsableCreatedId(id)) {
          creation.created(place, id);
          createdRecords[place - 1] = entity as Record<string, unknown>;
        } else {
          creation.notConfirmed(place, 'the answer does not give the ID of the record');
        }
        return;
      }

      if (item.Fault !== undefined) {
        const { refused, detail } = parseQuickbooksFault(item.Fault);
        if (refused) {
          creation.refused(place, detail);
        } else {
          creation.notConfirmed(place, detail);
        }
        return;
      }

      creation.notConfirmed(place, 'the answer does not say whether the record was created');
    });
  }

  creation.finish(QuickbooksRecordError);

  return mapObjectToColumnFormat(createdRecords);
};
