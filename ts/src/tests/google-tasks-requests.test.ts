// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** What the actions of Google Tasks send. The library runs as it is; a stand-in answers its requests. */

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import googleTasks from '../apps/google-tasks';

type TValues = Record<string, unknown>;

describe('Google Tasks "Create task"', () => {
  let requests: { method?: string; path: string; params: TValues; body: TValues }[];

  beforeEach(() => {
    requests = [];
    const answer = async (address: string | URL, init: RequestInit) => {
      const url = new URL(address);
      const body = JSON.parse(String(init.body));
      const params = Object.fromEntries(url.searchParams);
      requests.push({ method: init.method, path: url.pathname, params, body });
      return Response.json({ kind: 'tasks#task', etag: 'e', id: 't-3', ...body });
    };
    // the library takes the function of a browser window; without one, it imports its own
    Object.assign(global, { window: { fetch: answer } });
  });

  afterEach(() => {
    delete (global as { window?: unknown }).window;
  });

  const create = (values: TValues) => {
    const action = googleTasks('en').actions.find(
      ({ action }) => action === 'create_task'
    ) as IQoreAppActionWithFunction;
    return action.api_function({ taskList: 'l-1', title: 'New', ...values } as never, undefined, {
      conn_opts: { token: 'fixture' },
    } as never);
  };

  // Google ignores the parent in the body: "Output only"
  it.each([[{}], [{ parent: 't-1' }], [{ previous: 't-2' }], [{ parent: 't-1', previous: 't-2' }]])(
    'sends the place %j as parameters of the address',
    async (place) => {
      await expect(create({ notes: 'Text', ...place })).resolves.toEqual({
        id: 't-3',
        title: 'New',
        notes: 'Text',
      });
      expect(requests).toEqual([
        {
          method: 'POST',
          path: '/tasks/v1/lists/l-1/tasks',
          params: place,
          body: { title: 'New', notes: 'Text' },
        },
      ]);
    }
  );
});
