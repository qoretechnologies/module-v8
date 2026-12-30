/**
 * Asana Search Records
 *
 * Implements iterator-based search for Asana tasks with filtering and pagination.
 * Tasks are the "records" in the Asana record-based context.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { asanaClient } from '../../client';
import { AsanaTaskPager } from './task-pager';
import { buildAsanaFilter, filterParamsToQueryParams } from './apply-where-condition';
import {
  AsanaError,
  getAsanaCustomFields,
  getAsanaProjectByPath,
  MAX_PAGE_SIZE,
  TAsanaTask,
  transformTaskToRecord,
} from './constants';

/**
 * Search for Asana tasks (records) with filtering and pagination.
 * Returns an iterator function that yields batches of records in column format.
 */
export const searchAsanaRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token'],
    ErrorClass: AsanaError,
  });

  const tablePath = opts?.table;
  // without a limit, all matching tasks are returned
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tablePath) {
    throw new AsanaError('Table path is required in opts.table');
  }

  try {
    // Parse table path to get workspace and project GIDs
    const { projectGid, workspaceGid } = await getAsanaProjectByPath({ token, tablePath });

    // Get custom field mapping for filter processing
    const customFieldsMap = await getAsanaCustomFields({ token, workspaceGid });

    // Build filter params from WHERE condition
    const filterParams = where ? buildAsanaFilter(where, customFieldsMap) : {};
    const baseQueryParams = filterParamsToQueryParams(filterParams);

    // Add project filter
    baseQueryParams['projects.any'] = projectGid;

    // Handle ordering
    const orderBy = opts?.orderBy as { field: string; direction?: string } | undefined;
    if (orderBy?.field) {
      baseQueryParams.sort_by = orderBy.field;
      if (orderBy.direction === 'desc') {
        baseQueryParams.sort_ascending = 'false';
      } else {
        baseQueryParams.sort_ascending = 'true';
      }
    }

    // Add opt_fields to get all needed data including custom fields
    const optFields = [
      'gid',
      'name',
      'notes',
      'html_notes',
      'completed',
      'completed_at',
      'due_on',
      'due_at',
      'start_on',
      'start_at',
      'assignee',
      'assignee.name',
      'followers',
      'followers.name',
      'projects',
      'projects.name',
      'tags',
      'tags.name',
      'parent',
      'created_at',
      'modified_at',
      'permalink_url',
      'resource_subtype',
      'num_subtasks',
      'liked',
      'num_likes',
      'custom_fields',
      'custom_fields.gid',
      'custom_fields.name',
      'custom_fields.resource_subtype',
      'custom_fields.display_value',
      'custom_fields.text_value',
      'custom_fields.number_value',
      'custom_fields.enum_value',
      'custom_fields.enum_value.name',
      'custom_fields.multi_enum_values',
      'custom_fields.multi_enum_values.name',
      'custom_fields.people_value',
      'custom_fields.people_value.name',
      'custom_fields.date_value',
    ].join(',');

    const fetchTasks = async (params: Record<string, string>): Promise<TAsanaTask[]> => {
      const response = await asanaClient.get<{ data: TAsanaTask[] }>(
        `workspaces/${workspaceGid}/tasks/search`,
        { token, params: { ...baseQueryParams, opt_fields: optFields, ...params } }
      );
      if (!Array.isArray(response?.data)) {
        throw new AsanaError('The answer has no list of tasks');
      }
      return response.data;
    };

    // Only the order by the creation time can be read in more than one page: see AsanaTaskPager
    const onePage =
      limit <= MAX_PAGE_SIZE || (orderBy?.field !== undefined && orderBy.field !== 'created_at');
    const pager = new AsanaTaskPager(
      fetchTasks,
      orderBy?.field === 'created_at' && orderBy.direction !== 'desc'
    );

    const readBlock = createBlockReader<TAsanaTask>(AsanaError, limit, async () => {
      if (!onePage) {
        const records = await pager.next();
        return { records, hasMore: !pager.done };
      }
      const records = await fetchTasks({ limit: String(Math.min(MAX_PAGE_SIZE, limit)) });
      // a full page can be all of the tasks, or only the first of them
      if (
        limit > MAX_PAGE_SIZE &&
        records.length >= MAX_PAGE_SIZE &&
        (await new AsanaTaskPager(fetchTasks, true).hasMoreThan(MAX_PAGE_SIZE))
      ) {
        throw new AsanaError(
          `Asana gives at most ${MAX_PAGE_SIZE} tasks sorted by "${orderBy?.field}", and more match: ` +
            `sort by "created_at", use a narrower filter, or set a limit of at most ${MAX_PAGE_SIZE}`
        );
      }
      return { records, hasMore: false };
    });

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const tasks = await readBlock(blockSize);
        return tasks && mapObjectToColumnFormat(tasks.map(transformTaskToRecord));
      } catch (error) {
        if (error instanceof AsanaError) {
          throw error;
        }
        throw new AsanaError(`Failed to search records: ${error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof AsanaError) {
      throw error;
    }
    throw new AsanaError(`Failed to initialize search for table ${tablePath}: ${error}`);
  }
};
