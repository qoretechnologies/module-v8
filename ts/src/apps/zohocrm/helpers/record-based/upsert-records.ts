import {
  TQoreUpsertRecordsFunction,
  TQoreUpsertRecordsResultCode,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapColumnFormatToObject } from '../../../../global/helpers';
import { ZohoCrmError } from '../../constants';
import { zohoCrmApiClient } from '../constants';
import { extractZohoCrmErrorMessage, getEntryText } from '../extract-error';

/** The greatest number of records in one request */
const BATCH_SIZE = 100;
const MAX_REASON_LENGTH = 200;

/** Zoho CRM's result for one record of a request; an entry with the status "error" is a refused record */
type TUpsertEntry = {
  code?: string;
  action?: string;
  message?: string;
  status?: string;
  details?: unknown;
};

type TUpsertRecordResponse = {
  data?: TUpsertEntry[];
};

const upsertActionToStatus: Record<string, TQoreUpsertRecordsResultCode> = {
  insert: 'inserted',
  update: 'updated',
};

const upsertMessageToStatus: Record<string, TQoreUpsertRecordsResultCode> = {
  'record added': 'inserted',
  'record updated': 'updated',
};

const isStatus = (entry: TUpsertEntry | undefined, status: string) =>
  typeof entry?.status === 'string' && entry.status.toLowerCase() === status;

/** The result of a written record: "verified" if the entry does not say whether the record is new */
const getResultCode = (entry: TUpsertEntry): TQoreUpsertRecordsResultCode =>
  (typeof entry.action === 'string' && Object.hasOwn(upsertActionToStatus, entry.action)
    ? upsertActionToStatus[entry.action]
    : undefined) ??
  (typeof entry.message === 'string' && Object.hasOwn(upsertMessageToStatus, entry.message)
    ? upsertMessageToStatus[entry.message]
    : undefined) ??
  'verified';

/** The reason as one short line */
const cleanReason = (text: unknown): string => {
  const line = String(text).replace(/\s+/g, ' ').trim();

  return line.length > MAX_REASON_LENGTH ? `${line.slice(0, MAX_REASON_LENGTH - 3)}...` : line;
};

/** The places of records, from 1, with ranges: "1-3, 5" */
const getPlaces = (places: number[]): string => {
  const parts: string[] = [];
  for (let i = 0; i < places.length; ) {
    let end = i;
    while (end + 1 < places.length && places[end + 1] === places[end] + 1) {
      ++end;
    }
    parts.push(end === i ? `${places[i]}` : `${places[i]}-${places[end]}`);
    i = end + 1;
  }

  return parts.join(', ');
};

const getRange = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * The entries of an answer with an error status that has an entry for each record of the request: Zoho CRM answers so
 * when it refused every record
 */
const getRefusalEntries = (error: any, size: number): TUpsertEntry[] | undefined => {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!/^[[{]/.test(message)) {
    return undefined;
  }
  try {
    const data = JSON.parse(message)?.data;

    return Array.isArray(data) &&
      data.length === size &&
      data.every((entry) => isStatus(entry, 'error'))
      ? data
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Writes records with Zoho CRM's "upsert" in batches of 100
 *
 * Zoho CRM gives an entry for each record of a request, in the order of the records; a refused record has the status
 * "error".  The first batch with a refused record, or whose answer has no entry for each record, ends the call with an
 * error that gives Zoho CRM's reason and says what became of each record; no other batch is sent.
 */
export const upsertZohoCrmRecords: TQoreUpsertRecordsFunction = async (context, records, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: ZohoCrmError,
  });

  const tableName = opts?.table;
  const duplicateCheckFields = opts?.duplicate_check_fields as string[] | undefined;

  if (!tableName) {
    throw new ZohoCrmError('Table name is required');
  }

  const recordsArray = mapColumnFormatToObject<Record<string, any>>(records);
  const total = recordsArray.length;
  if (!total) {
    throw new ZohoCrmError(`No records were upserted in table ${tableName}`);
  }
  const results: TQoreUpsertRecordsResultCode[] = [];

  for (let start = 0; start < total; start += BATCH_SIZE) {
    const batch = recordsArray.slice(start, start + BATCH_SIZE);
    const end = start + batch.length;

    /** Ends the call: the records before this batch were written, those after it were not sent */
    const fail = (reason: string, outcome: string[]): never => {
      const parts = [cleanReason(reason), ...outcome];
      if (start) {
        parts.push(`written before: ${getPlaces(getRange(1, start))}`);
      }
      if (end < total) {
        parts.push(`not sent: ${getPlaces(getRange(end + 1, total))}`);
      }
      throw new ZohoCrmError(
        `Not all records were written in table ${tableName}: ${parts.join('; ')}`
      );
    };

    let entries: TUpsertEntry[] | undefined;
    try {
      const response = await zohoCrmApiClient<TUpsertRecordResponse>({
        path: `${tableName}/upsert`,
        method: 'POST',
        token,
        url,
        body: {
          data: batch,
          ...(duplicateCheckFields && { duplicate_check_fields: duplicateCheckFields }),
        },
      });
      entries = response?.data;
    } catch (batchError) {
      entries = getRefusalEntries(batchError, batch.length);
      if (!entries) {
        fail(extractZohoCrmErrorMessage(batchError), [
          `${getPlaces(getRange(start + 1, end))}: none of them was confirmed as written`,
        ]);
      }
    }

    if (!Array.isArray(entries) || entries.length !== batch.length) {
      return fail('the answer does not have a result for each record', [
        `${getPlaces(getRange(start + 1, end))}: none of them was confirmed as written`,
      ]);
    }

    const refused: number[] = [];
    const written: number[] = [];
    const unclear: number[] = [];
    let firstReason: string | undefined;
    entries.forEach((entry, i) => {
      if (isStatus(entry, 'success')) {
        written.push(start + i + 1);
        results.push(getResultCode(entry));
      } else if (isStatus(entry, 'error')) {
        refused.push(start + i + 1);
        firstReason ??= `record ${start + i + 1}: ${getEntryText(entry) ?? 'refused'}`;
      } else {
        unclear.push(start + i + 1);
      }
    });

    if (refused.length || unclear.length) {
      fail(firstReason ?? `record ${unclear[0]}: the answer does not say whether it was written`, [
        ...(refused.length ? [`refused: ${getPlaces(refused)}`] : []),
        ...(unclear.length ? [`not confirmed as written: ${getPlaces(unclear)}`] : []),
        ...(written.length ? [`written: ${getPlaces(written)}`] : []),
      ]);
    }
  }

  return results;
};
