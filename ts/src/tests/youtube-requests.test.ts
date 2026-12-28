// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** What the actions of YouTube send. The library runs as it is; a stand-in answers its requests. */

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import youtube from '../apps/youtube';

type TValues = Record<string, unknown>;

describe('YouTube "Create playlist"', () => {
  const action = youtube('en').actions.find(
    ({ action }) => action === 'create_playlist'
  ) as IQoreAppActionWithFunction;
  let requests: { method?: string; path: string; body: TValues }[];

  beforeEach(() => {
    requests = [];
    const answer = async (address: string | URL, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      requests.push({ method: init.method, path: new URL(address).pathname, body });
      return Response.json({ kind: 'youtube#playlist', id: 'p-1', ...body });
    };
    // the library takes the function of a browser window; without one, it imports its own
    Object.assign(global, { window: { fetch: answer } });
  });

  afterEach(() => {
    delete (global as { window?: unknown }).window;
  });

  const create = (values: TValues) =>
    action.api_function({ title: 'New', privacy: 'private', ...values } as never, undefined, {
      conn_opts: { token: 'fixture' },
    } as never);

  it('sends the text, the language and the privacy status', async () => {
    const snippet = { title: 'New', description: 'Text', defaultLanguage: 'en' };
    await expect(create({ description: 'Text', defaultLanguage: 'en' })).resolves.toMatchObject({
      id: 'p-1',
      snippet,
    });
    expect(requests).toEqual([
      {
        method: 'POST',
        path: '/youtube/v3/playlists',
        body: { snippet, status: { privacyStatus: 'private' } },
      },
    ]);
  });

  it('takes the tags of a saved action, and does not send them', async () => {
    expect(action.options?.tags).toMatchObject({ required: false });
    await expect(create({ tags: ['a', 'b'] })).resolves.toMatchObject({ id: 'p-1' });
    expect(requests.map(({ body }) => body)).toEqual([
      { snippet: { title: 'New' }, status: { privacyStatus: 'private' } },
    ]);
  });
});
