// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { apiPath } from '../../../../global/helpers/path-id';
import { asanaClient } from '../../client';
import { filterParamsToQueryParams } from './apply-where-condition';
import { AsanaError } from './constants';
import { AsanaTaskPager } from './task-pager';

type TTask = {
  gid: string;
  name: string;
  created_at?: string;
};

/**
 * Gives every task of a project that matches the filter, for an update or a delete.  A list that cannot be read to its
 * end is an error, so nothing is changed then.
 */
export const getMatchingAsanaTasks = async (options: {
  token: string;
  workspaceGid: string;
  projectGid: string;
  filterParams: Parameters<typeof filterParamsToQueryParams>[0];
}): Promise<TTask[]> => {
  const { token, workspaceGid, projectGid, filterParams } = options;
  const queryParams = {
    ...filterParamsToQueryParams(filterParams),
    'projects.any': projectGid,
    opt_fields: 'gid,name,created_at',
  };
  const pager = new AsanaTaskPager<TTask>(async (params) => {
    const response = await asanaClient.get<{ data: TTask[] }>(
      apiPath`workspaces/${workspaceGid}/tasks/search`,
      { token, params: { ...queryParams, ...params } }
    );
    if (!Array.isArray(response?.data)) {
      throw new AsanaError('The answer has no list of tasks');
    }
    return response.data;
  }, true);

  const tasks: TTask[] = [];
  while (!pager.done) {
    tasks.push(...(await pager.next()));
  }

  return tasks;
};
