import {
  TQoreUpsertRecordsFunction,
  TQoreUpsertRecordsResultCode,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapColumnFormatToObject } from '../../../../global/helpers';
import {
  getRecordPlaces,
  NotSentError,
  startWrite,
} from '../../../../global/helpers/record-creation';
import { ZohoCrmError } from '../../constants';
import { sendZohoCrmWrite } from '../constants';
import { getEntryText } from '../extract-error';
import {
  isZohoCrmRefusedEntry,
  isZohoCrmStatus,
  readZohoCrmWriteAnswer,
  TZohoCrmEntry,
} from './answer-entries';

/** The greatest number of records in one request */
const BATCH_SIZE = 100;
const MAX_REASON_LENGTH = 200;

const upsertActionToStatus: Record<string, TQoreUpsertRecordsResultCode> = {
  insert: 'inserted',
  update: 'updated',
};

const upsertMessageToStatus: Record<string, TQoreUpsertRecordsResultCode> = {
  'record added': 'inserted',
  'record updated': 'updated',
};

/** The result of a written record: "verified" if the entry does not say whether the record is new */
const getResultCode = (entry: TZohoCrmEntry): TQoreUpsertRecordsResultCode =>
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

const getRange = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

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
    const fail = (reason: string, outcome: string[], lastSent = end): never => {
      const parts = [cleanReason(reason), ...outcome];
      if (start) {
        parts.push(`written before: ${getRecordPlaces(getRange(1, start))}`);
      }
      if (lastSent < total) {
        parts.push(`not sent: ${getRecordPlaces(getRange(lastSent + 1, total))}`);
      }
      throw new ZohoCrmError(
        `Not all records were written in table ${tableName}: ${parts.join('; ')}`
      );
    };

    let entries: TZohoCrmEntry[] | undefined;
    let answer: ReturnType<typeof readZohoCrmWriteAnswer>;
    try {
      answer = readZohoCrmWriteAnswer(
        await startWrite(() =>
          sendZohoCrmWrite({
            path: `${tableName}/upsert`,
            token,
            url,
            body: {
              data: batch,
              ...(duplicateCheckFields && { duplicate_check_fields: duplicateCheckFields }),
            },
          })
        ),
        batch.length
      );
    } catch (error) {
      if (error instanceof NotSentError) {
        return fail(error.message, [], start);
      }
      // a server error, also in Zoho CRM's own form, or no answer: the records may have been written
      return fail(error instanceof Error ? error.message : String(error), [
        `${getRecordPlaces(getRange(start + 1, end))}: none of them was confirmed as written`,
      ]);
    }
    if (answer.refusal !== undefined) {
      return fail(answer.refusal, [`refused: ${getRecordPlaces(getRange(start + 1, end))}`]);
    }
    if (answer.unclear !== undefined) {
      return fail(answer.unclear, [
        `${getRecordPlaces(getRange(start + 1, end))}: none of them was confirmed as written`,
      ]);
    }
    entries = answer.entries;

    if (!Array.isArray(entries) || entries.length !== batch.length) {
      return fail('the answer does not have a result for each record', [
        `${getRecordPlaces(getRange(start + 1, end))}: none of them was confirmed as written`,
      ]);
    }

    const refused: number[] = [];
    const written: number[] = [];
    const unclear: number[] = [];
    let firstReason: string | undefined;
    entries.forEach((entry, i) => {
      if (isZohoCrmStatus(entry, 'success')) {
        written.push(start + i + 1);
        results.push(getResultCode(entry));
      } else if (isZohoCrmRefusedEntry(entry)) {
        refused.push(start + i + 1);
        firstReason ??= `record ${start + i + 1}: ${getEntryText(entry) ?? 'refused'}`;
      } else {
        // an internal error of Zoho CRM does not say whether the record was written
        unclear.push(start + i + 1);
        firstReason ??= `record ${start + i + 1}: ${
          (isZohoCrmStatus(entry, 'error') && getEntryText(entry)) ||
          'the answer does not say whether it was written'
        }`;
      }
    });

    if (refused.length || unclear.length) {
      fail(firstReason!, [
        ...(refused.length ? [`refused: ${getRecordPlaces(refused)}`] : []),
        ...(unclear.length ? [`not confirmed as written: ${getRecordPlaces(unclear)}`] : []),
        ...(written.length ? [`written: ${getRecordPlaces(written)}`] : []),
      ]);
    }
  }

  return results;
};
