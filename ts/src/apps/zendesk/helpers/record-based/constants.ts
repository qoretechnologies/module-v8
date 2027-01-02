import { omit } from 'lodash';
import { getZendeskFieldToIdToNameMap } from '../get-object-custom-fields';
import { isCustomZendeskObject, TZendeskTable } from './get-table-list';
import { ZendeskError } from '../../constants';
import { zendeskApiClient } from '../constants';

export { isCustomZendeskObject };

export const formatZendeskRecordsResponse = async (options: {
  records: Record<string, any>[];
  token: string;
  url: string;
  tableName: TZendeskTable;
  /** the names of the custom fields by their IDs; read from Zendesk if not given */
  fieldIdToNameMap?: Record<number, string>;
}): Promise<Record<string, any>[]> => {
  const { records, tableName, token, url } = options;
  const isCustomObject = isCustomZendeskObject(tableName);

  const fieldIdToNameMap =
    options.fieldIdToNameMap ??
    (await getZendeskFieldToIdToNameMap({
      token,
      url,
      object: tableName,
    }));

  return records.map((record) => {
    const formattedRecord: Record<string, any> = omit(record, [
      'custom_fields',
      'fields',
      'url',
      'custom_object_fields',
    ]);
    const customFields: { id: number; value: any }[] = isCustomObject
      ? record['custom_object_fields']
      : record['custom_fields'];

    if (isCustomObject) {
      return {
        ...formattedRecord,
        ...customFields,
      };
    }

    if (customFields?.length) {
      for (const { id, value } of customFields) {
        const fieldName = fieldIdToNameMap[id];
        if (fieldName) {
          formattedRecord[fieldName] = value;
        }
      }
    }
    return formattedRecord;
  });
};

type TZendeskResultItem = {
  id: string;
  success?: boolean;
  status?: string;
  /** the place of the item in the request, from 0 */
  index?: number;
  /** the code and the text of the error of a refused item */
  error?: string;
  details?: unknown;
};

/**
 * Waits for a job of Zendesk and gives its status and the results of its items; a job that failed can have results
 * as well.  Throws if the job does not end within 5 minutes or its status cannot be read.
 */
export const pollZendeskJob = async (options: {
  token: string;
  url: string;
  jobId: string;
}): Promise<{ status: 'completed' | 'failed'; results: TZendeskResultItem[] }> => {
  const { token, url, jobId } = options;

  try {
    // max wait time is 5 minutes
    const maxAttempts = 30;
    const delayBetweenAttemptsMs = 10 * 1000;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const response = await zendeskApiClient<{ status: string; results: TZendeskResultItem[] }>({
        token,
        url,
        path: `job_statuses/${jobId}.json`,
        object: 'job_status',
      });

      if (response.status === 'completed' || response.status === 'failed') {
        return {
          status: response.status,
          results: Array.isArray(response.results) ? response.results : [],
        };
      }

      await new Promise((resolve) => setTimeout(resolve, delayBetweenAttemptsMs));
    }

    throw new ZendeskError(`Zendesk job ${jobId} did not complete within the expected time frame`);
  } catch (error) {
    if (error instanceof ZendeskError) {
      throw error;
    }

    throw new ZendeskError(`Failed to poll Zendesk job ${jobId} results: ${error}`);
  }
};

export const pollZendeskJobResults = async (options: {
  token: string;
  url: string;
  jobId: string;
}): Promise<TZendeskResultItem[]> => {
  const { status, results } = await pollZendeskJob(options);
  if (status === 'failed') {
    throw new ZendeskError(`Zendesk job ${options.jobId} failed`);
  }

  return results;
};
