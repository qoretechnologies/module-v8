/**
 * Freshdesk Create Records
 *
 * Creates records in a Freshdesk entity type.
 * Freshdesk does not support batch creation, so records are created sequentially.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import { sendWrite } from '../../../../global/helpers/send-write';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { getFreshdeskBaseUrl } from '../../base-url';
import {
  ENTITY_CONFIG,
  FreshdeskRecordError,
  resolveEntity,
  transformEntityToRecord,
  transformRecordToPayload,
} from './constants';

/**
 * Create records in a Freshdesk entity type.
 * Records are created sequentially since Freshdesk has no batch create API.
 */
export const createFreshdeskRecords: TQoreCreateRecordsFunction = async (
  context,
  records,
  options
) => {
  const { token, subdomain } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'subdomain'],
    ErrorClass: FreshdeskRecordError,
  });

  const entity = resolveEntity(options?.table);
  const url = `${getFreshdeskBaseUrl(subdomain)}${ENTITY_CONFIG[entity].listPath}`;

  try {
    const recordsArray = mapColumnFormatToObject(records);
    const createdRecords: Record<string, unknown>[] = [];

    const creation = new RecordCreation(entity, recordsArray.length);
    for (const [index, record] of recordsArray.entries()) {
      const place = index + 1;
      let body: string;
      try {
        const payload = transformRecordToPayload(record, entity);
        body = JSON.stringify(payload);
      } catch (error) {
        creation.refused(place, error instanceof Error ? error.message : String(error));
        break;
      }
      let answer;
      try {
        answer = await sendWrite(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body,
        });
      } catch (error) {
        creation.notConfirmed(place, error instanceof Error ? error.message : String(error));
        break;
      }
      const { response, text } = answer;
      if (!response.ok) {
        const reason = text || `HTTP ${response.status}`;
        if (response.status >= 400 && response.status < 500) {
          creation.refused(place, reason);
        } else {
          creation.notConfirmed(place, reason);
        }
        break;
      }
      const created = answer.data;
      const id = created?.id;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
        creation.notConfirmed(place, 'the answer does not give a record ID');
        break;
      }
      creation.created(place, id);
      try {
        createdRecords.push(transformEntityToRecord(created, entity));
      } catch (error) {
        creation.afterwards(
          `converting the created record failed: ${error instanceof Error ? error.message : error}`
        );
        break;
      }
    }
    creation.finish(FreshdeskRecordError);

    return mapObjectToColumnFormat(createdRecords);
  } catch (error) {
    if (error instanceof FreshdeskRecordError) {
      throw error;
    }
    throw new FreshdeskRecordError(`Failed to create records: ${error}`);
  }
};
