/**
 * Asana Create Records
 *
 * Creates tasks (records) in an Asana project.
 * Asana does not support batch creation, so tasks are created sequentially.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import { asanaClient } from '../../client';
import {
  AsanaError,
  CUSTOM_FIELD_PREFIX,
  getAsanaCustomFields,
  getAsanaProjectByPath,
  TAsanaTask,
  transformTaskToRecord,
} from './constants';

/** Parses Asana's JSON error body from a QoreApiClient/QorusRequest error message, if present */
const parseAsanaAnswer = (error: unknown): any => {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const jsonStart = raw.indexOf('{');
  if (jsonStart < 0) {
    return undefined;
  }
  try {
    return JSON.parse(raw.slice(jsonStart));
  } catch {
    return undefined;
  }
};

/**
 * Asana 500 server error entries carry a diagnostic `phrase` or generic Server Error message.
 */
const isAsanaServerErrorEntry = (entry: any): boolean =>
  typeof entry?.phrase === 'string' ||
  (typeof entry?.message === 'string' &&
    /^(?:server error|internal server error)$/i.test(entry.message.trim()));

/**
 * Classifies an Asana task creation error as either an explicit refusal (client error in Asana's `errors` array)
 * or an unconfirmed outcome (5xx server error, non-JSON error page, timeout, or broken connection).
 */
const classifyAsanaError = (error: unknown): { refused: boolean; reason: string } => {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  const isServerStatus = status === 0 || (typeof status === 'number' && status >= 500);
  const answer = parseAsanaAnswer(error);
  const errors = Array.isArray(answer?.errors) ? answer.errors : undefined;
  if (errors?.length) {
    const messages = errors
      .map((entry: any) => (typeof entry?.message === 'string' ? entry.message.trim() : ''))
      .filter(Boolean);
    const reason = messages.join('; ') || (error instanceof Error ? error.message : String(error));
    const isServerBody = errors.some(isAsanaServerErrorEntry);
    return {
      refused: Boolean(messages.length) && !isServerStatus && !isServerBody,
      reason,
    };
  }
  return {
    refused: false,
    reason: error instanceof Error ? error.message : String(error),
  };
};

/**
 * Transform a record to Asana task payload format
 */
const transformRecordToTaskPayload = (
  record: Record<string, unknown>,
  projectGid: string,
  customFieldMap: Map<string, { gid: string; type: string; enumOptions?: Array<{ gid: string; name: string }> }>
): Record<string, unknown> => {
  const payload: Record<string, unknown> = {
    projects: [projectGid],
  };
  const customFields: Record<string, unknown> = {};

  // Map standard fields
  if (record.name !== undefined) {
    payload.name = record.name;
  }

  if (record.notes !== undefined) {
    payload.notes = record.notes;
  }

  if (record.html_notes !== undefined) {
    payload.html_notes = record.html_notes;
  }

  if (record.completed !== undefined) {
    payload.completed = record.completed;
  }

  if (record.due_on !== undefined && record.due_on !== null) {
    // Ensure date format is YYYY-MM-DD
    const date = new Date(record.due_on as string);
    if (!isNaN(date.getTime())) {
      payload.due_on = date.toISOString().split('T')[0];
    }
  }

  if (record.due_at !== undefined && record.due_at !== null) {
    // Full datetime
    const date = new Date(record.due_at as string);
    if (!isNaN(date.getTime())) {
      payload.due_at = date.toISOString();
    }
  }

  if (record.start_on !== undefined && record.start_on !== null) {
    const date = new Date(record.start_on as string);
    if (!isNaN(date.getTime())) {
      payload.start_on = date.toISOString().split('T')[0];
    }
  }

  if (record.start_at !== undefined && record.start_at !== null) {
    const date = new Date(record.start_at as string);
    if (!isNaN(date.getTime())) {
      payload.start_at = date.toISOString();
    }
  }

  if (record.assignee !== undefined && record.assignee !== null) {
    payload.assignee = record.assignee;
  }

  if (record.followers !== undefined && Array.isArray(record.followers)) {
    payload.followers = record.followers;
  }

  if (record.tags !== undefined && Array.isArray(record.tags)) {
    payload.tags = record.tags;
  }

  if (record.parent !== undefined && record.parent !== null) {
    payload.parent = record.parent;
  }

  if (record.resource_subtype !== undefined) {
    payload.resource_subtype = record.resource_subtype;
  }

  // Handle custom fields (prefixed with cf_)
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith(CUSTOM_FIELD_PREFIX) && value !== undefined && value !== null) {
      const cfName = key.slice(CUSTOM_FIELD_PREFIX.length);
      const fieldInfo = customFieldMap.get(cfName);
      if (fieldInfo) {
        // Handle different custom field types
        switch (fieldInfo.type) {
          case 'enum':
            // For enum, we need to find the enum option GID by name
            if (fieldInfo.enumOptions && typeof value === 'string') {
              const enumOption = fieldInfo.enumOptions.find((opt) => opt.name === value);
              if (enumOption) {
                customFields[fieldInfo.gid] = enumOption.gid;
              }
            }
            break;
          case 'multi_enum':
            // For multi_enum, we need to find all enum option GIDs by names
            if (fieldInfo.enumOptions && Array.isArray(value)) {
              const enumGids = value
                .map((v) => fieldInfo.enumOptions?.find((opt) => opt.name === v)?.gid)
                .filter(Boolean);
              customFields[fieldInfo.gid] = enumGids;
            }
            break;
          case 'date':
            // For date, ensure proper format
            if (typeof value === 'string') {
              const date = new Date(value);
              if (!isNaN(date.getTime())) {
                customFields[fieldInfo.gid] = date.toISOString().split('T')[0];
              }
            }
            break;
          default:
            // For text, number, people, etc. - pass value directly
            customFields[fieldInfo.gid] = value;
        }
      }
    }
  }

  if (Object.keys(customFields).length > 0) {
    payload.custom_fields = customFields;
  }

  return payload;
};

/**
 * Create tasks (records) in an Asana project.
 * Tasks are created sequentially since Asana does not support batch creation.
 */
export const createAsanaRecords: TQoreCreateRecordsFunction = async (context, records, options) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: AsanaError,
  });

  const tablePath = options?.table;

  if (!tablePath) {
    throw new AsanaError('Table path is required to create records.');
  }

  let projectGid: string;
  let workspaceGid: string;
  let customFieldMap: Map<
    string,
    { gid: string; type: string; enumOptions?: Array<{ gid: string; name: string }> }
  >;
  try {
    // Parse table path to get project GID
    ({ projectGid, workspaceGid } = await getAsanaProjectByPath({ token, tablePath }));

    // Get custom field mapping
    const customFieldsMap = await getAsanaCustomFields({ token, workspaceGid });

    // Convert Map to format needed for transformation
    customFieldMap = new Map();
    for (const [name, info] of customFieldsMap.entries()) {
      customFieldMap.set(name, {
        gid: info.gid,
        type: info.type,
        enumOptions: info.enumOptions?.map((opt) => ({ gid: opt.gid, name: opt.name })),
      });
    }
  } catch (error) {
    if (error instanceof AsanaError) {
      throw error;
    }

    throw new AsanaError(`Failed to create records: ${error}`);
  }

  // Convert column format to array of records
  const recordsArray = mapColumnFormatToObject(records);
  const creation = new RecordCreation(tablePath, recordsArray.length);
  const createdRecords: Record<string, unknown>[] = [];

  // Create each task sequentially (Asana has no batch create API)
  for (let i = 0; i < recordsArray.length && !creation.failed; ++i) {
    const place = i + 1;
    let taskPayload: Record<string, unknown>;
    try {
      taskPayload = transformRecordToTaskPayload(recordsArray[i], projectGid, customFieldMap);
    } catch (error) {
      creation.refused(place, error instanceof Error ? error.message : error);
      break;
    }

    // Ensure task has a name (required by Asana)
    if (!taskPayload.name) {
      creation.refused(place, 'Task name is required');
      break;
    }

    let createdTask: { data?: TAsanaTask } | undefined;
    try {
      createdTask = await asanaClient.post<{ data?: TAsanaTask }>(
        'tasks',
        { data: taskPayload },
        { token }
      );
    } catch (error) {
      const { refused, reason } = classifyAsanaError(error);
      if (refused) {
        creation.refused(place, reason);
      } else {
        creation.notConfirmed(place, reason);
      }
      break;
    }

    const task = createdTask?.data;
    if (typeof task?.gid !== 'string' || !task.gid) {
      creation.notConfirmed(place, 'the answer does not give the ID of the record');
      break;
    }

    creation.created(place, task.gid);
    try {
      createdRecords.push(transformTaskToRecord(task));
    } catch (error) {
      creation.afterwards(
        `formatting created task ${task.gid} failed: ${error instanceof Error ? error.message : error}`
      );
      break;
    }
  }

  creation.finish(AsanaError);

  return mapObjectToColumnFormat(createdRecords);
};
