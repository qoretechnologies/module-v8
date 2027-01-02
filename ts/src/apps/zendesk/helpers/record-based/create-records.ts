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
import { isUsableCreatedId, RecordCreation } from '../../../../global/helpers/record-creation';
import { ZendeskError } from '../../constants';
import { fetchZendeskPaginatedRecords, sendZendeskWrite } from '../constants';
import { getZendeskFieldToIdToNameMap } from '../get-object-custom-fields';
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
/** The greatest number of IDs of one request of show_many */
const SHOW_MANY_BATCH_SIZE = 100;

/**
 * Sends a request that creates records and gives Zendesk's answer; for a refused request, or one that Zendesk did not
 * confirm, it tells what became of its records and gives nothing.  A status below 500 other than 408 is a refusal;
 * after a server error, also in Zendesk's own form, or without an answer, the records may exist (see sendWrite()).
 */
const sendCreation = async (
  creation: RecordCreation,
  places: number[],
  options: { token: string; url: string; path: string; body: unknown }
): Promise<{ data?: any; refusal?: string }> => {
  try {
    const { response, text, data } = await sendZendeskWrite(options);
    if (response.ok) {
      if (data === undefined) {
        places.forEach((place) => creation.notConfirmed(place, 'the answer has no body'));
        return {};
      }
      return { data };
    }
    const refusal = getZendeskErrorText(data) ?? (text.trim() || `HTTP status ${response.status}`);
    places.forEach((place) => creation.refused(place, refusal));
    return { refusal };
  } catch (error) {
    places.forEach((place) =>
      creation.notConfirmed(place, error instanceof Error ? error.message : error)
    );
    return {};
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
 * Creates records
 *
 * Tickets, users and organizations are created by jobs of create_many, 100 records each: the results of a job name each
 * record by its place in the request, with its ID or with the error of a refused record; a job that failed can also
 * have results.  The records of custom objects are created with a request each, all at the same time.  A record whose
 * request Zendesk answered with a status below 500 other than 408 is refused; after a server error, also in Zendesk's
 * own form, without an answer, or without a result for it, it may exist (see sendCreation()).  The first job with a
 * record that was not created ends the call with an error that says what became of each record (see RecordCreation);
 * no other job is sent.  The fields of the table are read before a record is sent, and the created records are read
 * back for the result.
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
  // the names of the custom fields of the result are read before a record is sent: after it, a failure would hide
  // what became of the records
  let fieldIdToNameMap: Record<number, string>;
  try {
    fieldIdToNameMap = await getZendeskFieldToIdToNameMap({ token, url, object: tableName });
  } catch (error) {
    throw new ZendeskError(
      `No records were created in table ${tableName}: reading the fields of the table failed: ${
        error instanceof Error ? error.message : error
      }`
    );
  }
  const creation = new RecordCreation(tableName, preparedRecords.length);
  /** the created records, as Zendesk gives them, by their places from 0 */
  const createdRecords: Record<string, any>[] = [];
  let isDuplicate = false;

  if (isCustomObject) {
    const outcomes = await Promise.all(
      preparedRecords.map((record, i) =>
        sendCreation(creation, [i + 1], {
          token,
          url,
          path: `custom_objects/${tableName}/records`,
          body: { custom_object_record: record },
        })
      )
    );
    outcomes.forEach(({ data, refusal }, i) => {
      if (refusal !== undefined) {
        isDuplicate ||= isDuplicateError({ message: refusal });
        return;
      }
      const record = data?.custom_object_record;
      const id = record?.id;
      if (isUsableCreatedId(id)) {
        creation.created(i + 1, id);
        createdRecords[i] = record;
      } else if (data !== undefined) {
        creation.notConfirmed(i + 1, 'the answer does not give the ID of the record');
      }
    });
  } else {
    const ids: (string | number)[] = [];
    for (let start = 0; start < preparedRecords.length && !creation.failed; start += BATCH_SIZE) {
      const batch = preparedRecords.slice(start, start + BATCH_SIZE);
      const places = batch.map((_, i) => start + i + 1);

      const { data, refusal } = await sendCreation(creation, places, {
        token,
        url,
        path: `${tableName}/create_many`,
        body: { [tableName]: batch },
      });
      if (refusal !== undefined) {
        isDuplicate ||= isDuplicateError({ message: refusal });
        break;
      }
      if (data === undefined) {
        break;
      }
      const job: Partial<TZendeskCreateResponse> | undefined = data?.job_status;
      let results: Awaited<ReturnType<typeof pollZendeskJob>>['results'];
      try {
        if (!isUsableCreatedId(job?.id)) {
          throw new Error('the answer does not give the job that creates the records');
        }
        ({ results } = await pollZendeskJob({ token, url, jobId: String(job.id) }));
      } catch (error) {
        // the job may have been started
        places.forEach((place) =>
          creation.notConfirmed(place, error instanceof Error ? error.message : error)
        );
        break;
      }

      // the result of each record, by its place in the request; match by position only for a complete, wholly unindexed list
      const usePosition =
        results.length === batch.length &&
        results.every(
          (result) => result !== null && typeof result === 'object' && !('index' in result)
        );
      const byIndex = new Map<number, (typeof results)[number]>();
      const duplicateIndexes = new Set<number>();
      results.forEach((result, i) => {
        const index = usePosition ? i : Number.isInteger(result?.index) ? result.index! : -1;
        if (index >= 0 && index < batch.length) {
          if (byIndex.has(index)) {
            duplicateIndexes.add(index);
          } else {
            byIndex.set(index, result);
          }
        }
      });
      places.forEach((place, i) => {
        if (duplicateIndexes.has(i)) {
          creation.notConfirmed(place, 'the answer has more than one result for the record');
          return;
        }
        const result = byIndex.get(i);
        const id = result?.id as unknown;
        if (result?.error || result?.success === false) {
          const text = getZendeskErrorText(result) ?? 'refused';
          isDuplicate ||= isDuplicateError({ message: text });
          creation.refused(place, text);
        } else if (isUsableCreatedId(id)) {
          creation.created(place, id);
          ids[place - 1] = id;
        } else {
          creation.notConfirmed(place, 'the result of the job does not give the ID of the record');
        }
      });
    }

    if (!creation.failed) {
      try {
        const byId = new Map<string, Record<string, any>>();
        for (let start = 0; start < ids.length; start += SHOW_MANY_BATCH_SIZE) {
          const chunk = ids.slice(start, start + SHOW_MANY_BATCH_SIZE);
          const read = await fetchZendeskPaginatedRecords<
            Record<string, any>[],
            Record<string, any>
          >({
            token,
            url,
            path: `${tableName}/show_many.json`,
            params: { ids: chunk.join(',') },
            object: tableName,
            maxResults: chunk.length,
          });
          for (const record of read) {
            byId.set(String(record?.id), record);
          }
        }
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

  let columnData: Record<string, any[]> | undefined;
  if (!creation.failed) {
    try {
      const formattedRecords = await formatZendeskRecordsResponse({
        records: createdRecords,
        tableName,
        token,
        url,
        fieldIdToNameMap,
      });
      columnData = mapObjectToColumnFormat(formattedRecords);
    } catch (error) {
      creation.afterwards(
        `formatting the created records failed: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  creation.finish(
    ZendeskError,
    isDuplicate ? EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD : undefined
  );

  return columnData!;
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
