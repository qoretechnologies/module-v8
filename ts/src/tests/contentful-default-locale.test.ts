// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// each environment of a space has its own default locale, and it can be changed: the actions take it from the service
import * as contentful from '../apps/contentful/client';
import createAsset from '../apps/contentful/actions/assets/create-asset.action';
import getAsset from '../apps/contentful/actions/assets/get-asset.action';
import updateAsset from '../apps/contentful/actions/assets/update-asset.action';
import createEntry from '../apps/contentful/actions/entries/create-entry.action';
import getEntry from '../apps/contentful/actions/entries/get-entry.action';
import updateEntry from '../apps/contentful/actions/entries/update-entry.action';

/** The default locale of each environment of the space */
let defaults: Record<string, string>;
/** The environment, and the locales of the title that it got */
let written: [string, string[]][];

const sys = { id: 'x', version: 1, createdAt: '', updatedAt: '' };
/** Every environment has both locales, so that the service refuses neither of them */
const title = { 'en-US': 'English', 'de-DE': 'Deutsch' };
const file = { 'en-US': { url: '//u' }, 'de-DE': { url: '//u' } };

beforeEach(() => {
  defaults = { master: 'en-US', test: 'de-DE' };
  written = [];
  jest.spyOn(contentful, 'getContentfulScopedClient').mockImplementation(((_context: any, _space: string, environment: string) => {
    const write = async (data: any) => {
      written.push([environment, Object.keys(data.fields.title)]);
      return { sys, fields: { ...data.fields, file } };
    };
    const item = {
      get: async () => ({ sys, fields: { title, file } }),
      create: async (_params: any, data: any) => write(data),
      update: async (_params: any, data: any) => write(data),
    };
    return {
      locale: {
        getMany: async () => ({
          items: Object.keys(title).map((code) => ({ code, default: code === defaults[environment] })),
        }),
      },
      entry: item,
      asset: item,
    };
  }) as any);
});

afterEach(() => jest.restoreAllMocks());

const run = (action: any, environment_id: string): Promise<any> => {
  const input = {
    space_id: 'space', environment_id, content_type_id: 'type', entry_id: 'x', asset_id: 'x', fields: { title: 'new' },
    title: 'new', file_name: 'f', file_url: 'https://example.invalid/f', content_type: 'text/plain',
  };
  return action.api_function(input, undefined, { conn_opts: { token: 't' }, opts: input });
};

it.each([
  ['create entry', createEntry],
  ['update entry', updateEntry],
  ['create asset', createAsset],
  ['update asset', updateAsset],
])('%s writes in the default locale of the environment', async (_name, action) => {
  await run(action, 'master');
  await run(action, 'test');
  // the default locale is changed
  defaults.test = 'en-US';
  await run(action, 'test');
  expect(written).toEqual([
    ['master', ['en-US']],
    ['test', ['de-DE']],
    ['test', ['en-US']],
  ]);
});

it.each([
  ['entry', getEntry],
  ['asset', getAsset],
])('get %s returns the default locale of the environment', async (_name, action) => {
  expect((await run(action, 'master')).title).toBe('English');
  expect((await run(action, 'test')).title).toBe('Deutsch');
});
