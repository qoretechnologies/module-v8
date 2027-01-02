/**
 * Mailchimp Create Records
 *
 * Creates new members in a Mailchimp audience.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { isUsableCreatedId, RecordCreation } from '../../../../global/helpers/record-creation';
import { sendWrite } from '../../../../global/helpers/send-write';
import {
  getListIdByName,
  getMailchimpEndpoint,
  MailchimpError,
  TMailchimpMember,
  transformMemberToRecord,
  transformRecordToMemberPayload,
} from './constants';

/** Extracts Mailchimp's RFC 7807 error detail from a refusal response */
const getMailchimpErrorReason = (response: Response, data: any, text: string): string => {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const fieldErrors = Array.isArray(data.errors)
      ? data.errors
          .map((entry: any) =>
            entry?.field && entry?.message
              ? `${entry.field}: ${entry.message}`
              : entry?.message || ''
          )
          .filter(Boolean)
      : [];
    const detail = typeof data.detail === 'string' && data.detail.trim() ? data.detail.trim() : '';
    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : '';
    const combined = [detail || title, ...fieldErrors].filter(Boolean).join('; ');
    if (combined) {
      return combined;
    }
  }
  return text.trim() || response.statusText || `HTTP status ${response.status}`;
};

/**
 * Create new members in a Mailchimp audience.
 * Accepts records in column format, returns created records in column format.
 *
 * Mailchimp creates one member per request. The first record that is not created ends the call with
 * an error that says what became of each record (see RecordCreation); no later record is sent.
 * A record is refused when it fails local validation or Mailchimp answers with an error status
 * below 500 (excluding 408); after a server error, timeout, lost connection, or an answer without
 * the member ID, the record may exist.
 */
export const createMailchimpRecords: TQoreCreateRecordsFunction = async (ctx, records, opts) => {
  const { token, datacenter } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'datacenter'],
    ErrorClass: MailchimpError,
  });

  const tableName = opts?.table;
  if (!tableName) {
    throw new MailchimpError('Table name (audience) is required in opts.table');
  }

  const listId = await getListIdByName({ token, datacenter, listName: tableName });

  // Convert column format to array of objects
  const recordObjects = mapColumnFormatToObject(records as Record<string, {}[]>);
  const creation = new RecordCreation(tableName, recordObjects.length);
  const createdMembers: TMailchimpMember[] = [];
  const { url: baseUrl } = getMailchimpEndpoint(datacenter);

  for (let i = 0; i < recordObjects.length && !creation.failed; i++) {
    const place = i + 1;
    let body: string;
    try {
      const payload = transformRecordToMemberPayload(recordObjects[i] as Record<string, unknown>);

      if (!payload.email_address) {
        creation.refused(place, 'email_address is required to create a member');
        break;
      }

      // Default status to 'subscribed' if not provided
      if (!payload.status) {
        payload.status = 'subscribed';
      }

      body = JSON.stringify(payload);
    } catch (error) {
      creation.refused(place, error instanceof Error ? error.message : String(error));
      break;
    }

    try {
      const { response, text, data } = await sendWrite(`${baseUrl}/3.0/lists/${listId}/members`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body,
      });

      if (!response.ok) {
        const reason = getMailchimpErrorReason(response, data, text);
        if (response.status >= 400 && response.status < 500 && response.status !== 408) {
          creation.refused(place, reason);
        } else {
          creation.notConfirmed(place, reason);
        }
        break;
      }

      const id = data && typeof data === 'object' && !Array.isArray(data) ? data.id : undefined;
      if (!isUsableCreatedId(id)) {
        creation.notConfirmed(place, 'the answer does not give the ID of the record');
        break;
      }

      creation.created(place, id);
      createdMembers.push(data as TMailchimpMember);
    } catch (error) {
      creation.notConfirmed(place, error instanceof Error ? error.message : String(error));
      break;
    }
  }

  // the members are made records after the requests: a failure here does not hide what became of them
  const createdRecords: Record<string, unknown>[] = [];
  try {
    for (const member of createdMembers) {
      createdRecords.push(transformMemberToRecord(member));
    }
  } catch (error) {
    creation.afterwards(
      `making records of the created members failed: ${error instanceof Error ? error.message : error}`
    );
  }

  creation.finish(MailchimpError);

  return mapObjectToColumnFormat(createdRecords);
};
