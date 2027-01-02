import {
  EQoreRecordBasedAppErrorCodes,
  TQoreCreateRecordsFunction,
} from '@qoretechnologies/ts-toolkit';
import { omit, pick } from 'lodash';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import { ZendeskError } from '../../constants';
import { fetchZendeskPaginatedRecords, zendeskApiClient } from '../constants';
import { formatZendeskRecordsResponse, isCustomZendeskObject, pollZendeskJob } from './constants';
import { TZendeskTable } from './get-table-list';

type TZendeskCreateResponse = {
  id: string;
  status: string;
  job_type: string;
};

const isCustomField = (fieldId: string): boolean => {
  return fieldId.startsWith('custom_field_');
};

const getCustomFieldId = (fieldId: string): number | null => {
  if (!isCustomField(fieldId)) {
    return null;
  }

  const parts = fieldId.split('_');
  const idPart = parts[2];
  const id = parseInt(idPart, 10);
  return isNaN(id) ? null : id;
};

const prepareSingleRecordForCreate = (options: {
  record: Record<string, any>;
  tableName: TZendeskTable;
}): Record<string, any> => {
  const { record, tableName } = options;
  const prepared: Record<string, any> = { ...record };
  const formattedRecord: Record<string, any> = {};
  const isCustomObject = isCustomZendeskObject(tableName);

  if (isCustomObject) {
    const defaultFields = ['name', 'external_id'];

    return {
      ...pick(record, defaultFields),
      custom_object_fields: {
        ...omit(record, defaultFields),
      },
    };
  }

  const [customFields, standardFields] = Object.entries(prepared).reduce(
    (acc, [key, value]) => {
      if (isCustomField(key)) {
        acc[0].push([key, value]);
      } else {
        acc[1].push([key, value]);
      }
      return acc;
    },
    [[] as [string, any][], [] as [string, any][]]
  );

  // Process standard fields
  for (const [key, value] of standardFields) {
    formattedRecord[key as string] = value;
  }

  // Process custom fields
  if (customFields.length > 0) {
    formattedRecord['custom_fields'] = customFields.map(([key, value]) => {
      const fieldId = getCustomFieldId(key);
      return {
        id: fieldId,
        value,
      };
    });
  }

  if (tableName === 'tickets') {
    if (prepared.description && !prepared.comment) {
      formattedRecord.comment = { body: prepared.description };
      delete prepared.description;
    }
  }

  return formattedRecord;
};

const prepareRecordsForCreate = (options: {
  token: string;
  url: string;
  records: Record<string, any>[];
  tableName: TZendeskTable;
}): Record<string, any>[] => {
  const { records, tableName } = options;

  return records.map((record) => prepareSingleRecordForCreate({ record, tableName }));
};

/** The greatest number of records of one request of create_many */
const BATCH_SIZE = 100;

/** Zendesk's answer in the error of a request, whose text is the answer */
const parseZendeskAnswer = (error: any): any => {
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

/** The text of an error of Zendesk: its code, description and details */
const getZendeskErrorText = (answer: any): string | undefined => {
  const parts = [answer?.error, answer?.description, answer?.details]
    .map((part) => (typeof part === 'string' ? part : part && JSON.stringify(part)))
    .filter((part) => part && part !== '{}');
  return parts.length ? parts.join(': ') : undefined;
};

/**
 * Tells what became of the records of a request that ended with an error: a refusal in Zendesk's error form (an
 * "error" code) refuses them; after any other error they may exist.  Returns if Zendesk refused them as duplicates.
 */
const tellRequestError = (creation: RecordCreation, places: number[], error: unknown): boolean => {
  const answer = parseZendeskAnswer(error);
  const text = typeof answer?.error === 'string' ? getZendeskErrorText(answer) : undefined;
  places.forEach((place) =>
    text
      ? creation.refused(place, text)
      : creation.notConfirmed(place, error instanceof Error ? error.message : error)
  );
  return !!text && isDuplicateError({ message: text });
};

/**
 * Creates records
 *
 * Tickets, users and organizations are created by jobs of create_many, 100 records each: the results of a job name each
 * record by its place in the request, with its ID or with the error of a refused record; a job that failed can also
 * have results.  The records of custom objects are created with a request each, all at the same time.  A record whose
 * request Zendesk refused with its error form is refused; after any other error, or without a result for it, it may
 * exist.  The first job with a record that was not created ends the call with an error that says what became of each
 * record (see RecordCreation); no other job is sent.  The created records are read back for the result.
 */
export const createZendeskRecords: TQoreCreateRecordsFunction = async (context, records, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: ZendeskError,
  });

  const tableName = opts?.table as TZendeskTable;

  if (!tableName) {
    throw new ZendeskError('Table name is required');
  }

  const isCustomObject = isCustomZendeskObject(tableName);
  const recordsArray = mapColumnFormatToObject<Record<string, any>>(records);
  const preparedRecords = prepareRecordsForCreate({
    records: recordsArray,
    tableName,
    token,
    url,
  });
  const creation = new RecordCreation(tableName, preparedRecords.length);
  /** the created records, as Zendesk gives them, by their places from 0 */
  const createdRecords: Record<string, any>[] = [];
  let isDuplicate = false;

  if (isCustomObject) {
    const outcomes = await Promise.allSettled(
      preparedRecords.map((record) =>
        zendeskApiClient<Record<string, any>>({
          path: `custom_objects/${tableName}/records`,
          method: 'POST',
          token,
          url,
          body: { custom_object_record: record },
          object: 'custom_object_record',
        })
      )
    );
    outcomes.forEach((outcome, i) => {
      if (outcome.status === 'rejected') {
        isDuplicate = tellRequestError(creation, [i + 1], outcome.reason) || isDuplicate;
        return;
      }
      const id = outcome.value?.id;
      if (typeof id === 'string' || typeof id === 'number') {
        creation.created(i + 1, id);
        createdRecords[i] = outcome.value;
      } else {
        creation.notConfirmed(i + 1, 'the answer does not give the ID of the record');
      }
    });
  } else {
    const ids: (string | number)[] = [];
    for (let start = 0; start < preparedRecords.length && !creation.failed; start += BATCH_SIZE) {
      const batch = preparedRecords.slice(start, start + BATCH_SIZE);
      const places = batch.map((_, i) => start + i + 1);

      let results: Awaited<ReturnType<typeof pollZendeskJob>>['results'];
      try {
        const job = await zendeskApiClient<TZendeskCreateResponse>({
          path: `${tableName}/create_many`,
          method: 'POST',
          token,
          url,
          body: { [tableName]: batch },
          object: 'job_status',
        });
        ({ results } = await pollZendeskJob({ token, url, jobId: job.id }));
      } catch (error) {
        // the job may have been started
        isDuplicate = tellRequestError(creation, places, error) || isDuplicate;
        break;
      }

      // the result of each record, by its place in the request
      const byIndex = new Map<number, (typeof results)[number]>();
      results.forEach((result, i) => {
        const index = Number.isInteger(result?.index) ? result.index! : i;
        if (index >= 0 && index < batch.length) {
          byIndex.set(index, result);
        }
      });
      places.forEach((place, i) => {
        const result = byIndex.get(i);
        const id = result?.id as unknown;
        if (result?.error || result?.success === false) {
          const text = getZendeskErrorText(result) ?? 'refused';
          isDuplicate ||= isDuplicateError({ message: text });
          creation.refused(place, text);
        } else if (typeof id === 'string' || typeof id === 'number') {
          creation.created(place, id);
          ids[place - 1] = id;
        } else {
          creation.notConfirmed(place, 'the result of the job does not give the ID of the record');
        }
      });
    }

    if (!creation.failed) {
      try {
        const read = await fetchZendeskPaginatedRecords<Record<string, any>[], Record<string, any>>(
          {
            token,
            url,
            path: `${tableName}/show_many.json`,
            params: { ids: ids.join(',') },
            object: tableName,
          }
        );
        const byId = new Map(read.map((record) => [String(record?.id), record]));
        ids.forEach((id, i) => {
          createdRecords[i] = byId.get(String(id))!;
        });
        if (ids.some((id) => !byId.has(String(id)))) {
          creation.afterwards('not all created records could be read back');
        }
      } catch (error) {
        creation.afterwards(
          `reading the created records back failed: ${error instanceof Error ? error.message : error}`
        );
      }
    }
  }

  creation.finish(
    ZendeskError,
    isDuplicate ? EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD : undefined
  );

  const formattedRecords = await formatZendeskRecordsResponse({
    records: createdRecords,
    tableName,
    token,
    url,
  });

  return mapObjectToColumnFormat(formattedRecords);
};

const isDuplicateError = (error: any): boolean => {
  const message = error?.message?.toLowerCase() || '';
  const errorDetails = error?.response?.data?.details || {};

  if (message.includes('duplicate') || message.includes('already exists')) {
    return true;
  }

  for (const field of Object.values(errorDetails)) {
    if (Array.isArray(field)) {
      for (const err of field) {
        if (err?.error === 'DuplicateValue' || err?.description?.includes('already exists')) {
          return true;
        }
      }
    }
  }

  return false;
};
