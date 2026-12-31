/**
 * Asana Delete Records
 *
 * Deletes tasks (records) from an Asana project that match the WHERE condition.
 * Asana does not support batch deletion, so tasks are deleted sequentially.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreDeleteRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { Debugger } from '../../../../utils/Debugger';
import { asanaClient } from '../../client';
import { buildAsanaFilter } from './apply-where-condition';
import { AsanaError, getAsanaCustomFields, getAsanaProjectByPath } from './constants';
import { getMatchingAsanaTasks } from './matching-tasks';

/**
 * Delete tasks (records) from an Asana project that match the WHERE condition.
 * Tasks are deleted sequentially since Asana does not support batch deletion.
 *
 * @returns The number of records deleted
 */
export const deleteAsanaRecords: TQoreDeleteRecordsFunction = async (context, where, options) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: AsanaError,
  });

  const tablePath = options?.table;

  if (!tablePath) {
    throw new AsanaError('Table path is required to delete records.');
  }

  if (!where) {
    throw new AsanaError(
      'WHERE condition is required to delete records. Please provide a filter to specify which records to delete (e.g., completed == true).'
    );
  }

  try {
    // Parse table path to get project GID
    const { projectGid, workspaceGid } = await getAsanaProjectByPath({ token, tablePath });

    // Get custom field mapping for filter processing
    const customFieldsMap = await getAsanaCustomFields({ token, workspaceGid });

    // Build filter params from WHERE condition
    const filterParams = buildAsanaFilter(where, customFieldsMap);

    // Find every matching task before the first one is deleted
    const matchingTasks = await getMatchingAsanaTasks({
      token,
      workspaceGid,
      projectGid,
      filterParams,
    });

    if (matchingTasks.length === 0) {
      return 0;
    }

    // Delete each task
    let deletedCount = 0;
    for (const task of matchingTasks) {
      try {
        await asanaClient.delete<{ data: Record<string, never> }>(
          `tasks/${task.gid}`,
          { token }
        );
        deletedCount++;
      } catch (error) {
        // Log but continue with other tasks
        Debugger.log(`Failed to delete task ${task.gid}: ${error}`);
      }
    }

    return deletedCount;
  } catch (error) {
    if (error instanceof AsanaError) {
      throw error;
    }

    throw new AsanaError(`Failed to delete records: ${error}`);
  }
};
