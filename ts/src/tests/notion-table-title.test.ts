/**
 * The data source that a table of Notion stands for
 *
 * The title search of the stand-in returns what it is told to, in any order, as the search of Notion also finds
 * similar titles.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

jest.mock('../global/helpers', () => ({
  ...jest.requireActual('../global/helpers'),
  delay: jest.fn().mockResolvedValue(undefined),
}));

import * as notionConstants from '../apps/notion/helpers/constants';
import { createNotionRecords } from '../apps/notion/helpers/record-based/create-records';
import { deleteNotionRecords } from '../apps/notion/helpers/record-based/delete-records';
import { getNotionRecordType } from '../apps/notion/helpers/record-based/get-record-type';
import { getNotionTableList } from '../apps/notion/helpers/record-based/get-table-list';
import { searchNotionRecords } from '../apps/notion/helpers/record-based/search-records';
import { updateNotionRecords } from '../apps/notion/helpers/record-based/update-records';

const context = { conn_opts: { token: 'token' } } as any;
const options = { table: 'Tasks' } as any;

/** A data source with an own column, so that its record type tells it from the others */
const source = (id: string, ...parts: string[]) => ({
  id,
  title: parts.map((plain_text) => ({ plain_text })),
  properties: { [`Name ${id}`]: { id: 't', name: `Name ${id}`, type: 'title' } },
});

/** The pages of the title search */
let pages: any[][];
/** The requests of the title search, and the data sources that were read or got a new record */
let searches: any[];
let used: string[];

beforeEach(() => {
  searches = [];
  used = [];
  jest.spyOn(notionConstants, 'createNotionClient').mockReturnValue({
    search: async (params: any) => {
      searches.push(params);
      const page = Number(params.start_cursor ?? 0);
      const more = page + 1 < pages.length;
      return { results: pages[page], has_more: more, next_cursor: more ? String(page + 1) : null };
    },
    dataSources: {
      query: async ({ data_source_id, start_cursor, page_size }: any) => {
        used.push(data_source_id);
        // an update and a delete wait a second after three records
        if (!page_size) {
          return { results: [{ id: '0', properties: {} }], has_more: false, next_cursor: null };
        }
        const first = Number(start_cursor ?? 0);
        return {
          results: Array.from({ length: 100 }, (_, i) => ({ id: String(first + i), properties: {} })),
          has_more: first < 200,
          next_cursor: first < 200 ? String(first + 100) : null,
        };
      },
    },
    pages: {
      create: async ({ parent }: any) => {
        used.push(parent.data_source_id);
        return { id: 'new', properties: {} };
      },
      update: async () => {
        used.push('update');
        return {};
      },
    },
  } as any);
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Every function that finds a table by its title; returns the ID of the data source that it used */
const CALLS: Record<string, () => Promise<string | undefined>> = {
  search: async () => {
    const next = (await searchNotionRecords(context, undefined, options)) as any;
    await next(context, 100);
    return used[0];
  },
  create: async () => {
    await createNotionRecords(context, { [`Name right`]: ['x'] } as any, options);
    return used[0];
  },
  'record type': async () =>
    /^Name (\w+)$/.exec(Object.keys(((await getNotionRecordType(context, 'Tasks')) as any).fields)[0])?.[1],
  // the module refuses both before it calls them
  update: async () => {
    await updateNotionRecords(context, {} as any, undefined as any, options);
    return used[0];
  },
  delete: async () => {
    await deleteNotionRecords(context, undefined as any, options);
    return used[0];
  },
};

describe.each(Object.entries(CALLS))('the table of %s', (_name, call) => {
  it.each<[string, any[][]]>([
    ['only this title', [[source('right', 'Tasks')]]],
    ['a similar title first', [[source('old', 'Old Tasks'), source('right', 'Tasks')]]],
    ['the title in other letters first', [[source('small', 'tasks'), source('right', 'Tasks')]]],
    ['a longer title first', [[source('more', 'Tasks 2026'), source('space', 'Tasks '), source('right', 'Tasks')]]],
    ['the title on the second page', [[source('old', 'Old Tasks')], [source('right', 'Tasks')]]],
    ['the title after an empty page', [[], [], [source('right', 'Tasks')]]],
    ['the same data source twice', [[source('right', 'Tasks')], [source('right', 'Tasks')]]],
    ['a data source without a title', [[source('none')], [source('right', 'Tasks')]]],
  ])('is the data source with the title, with %s', async (_title, found) => {
    pages = found;
    expect(await call()).toBe('right');
    // every page is read once: a second data source can have the title
    expect(searches.map(({ start_cursor }) => start_cursor)).toEqual(
      found.map((_page, i) => (i ? String(i) : undefined))
    );
    expect(searches[0]).toMatchObject({ query: 'Tasks', filter: { property: 'object', value: 'data_source' } });
  });

  it.each<[string, any[][], string]>([
    ['no result', [[]], 'Data source "Tasks" not found'],
    ['only a similar title', [[source('old', 'Old Tasks')]], 'Data source "Tasks" not found'],
    ['only similar titles on two pages', [[source('a', 'tasks')], [source('b', 'Tasks 2')]], 'Data source "Tasks" not found'],
    ['two with the title', [[source('a', 'Tasks'), source('b', 'Tasks')]], 'More than one data source has the title "Tasks"'],
    ['two with the title on two pages', [[source('a', 'Tasks')], [source('b', 'Tasks')]], 'More than one data source has the title "Tasks"'],
  ])('is refused with %s', async (_title, found, message) => {
    pages = found;
    await expect(call()).rejects.toThrow(message);
    expect(used).toEqual([]);
  });

  it('is refused if the search does not end', async () => {
    pages = [[source('a', 'Tasks')]];
    jest.spyOn(notionConstants, 'createNotionClient').mockReturnValue({
      search: async () => ({ results: pages[0], has_more: true, next_cursor: 'same' }),
    } as any);
    await expect(call()).rejects.toThrow('The service names the same page as the next one again');
    expect(used).toEqual([]);
  });
});

it('finds each table by the name that the list of tables has', async () => {
  const all = [source('a', 'Old Tasks'), source('b', 'Old', 'Tasks'), source('c', 'Tasks'), source('d', ' Tasks')];
  pages = [all.slice(0, 2), all.slice(2)];
  const names = (await getNotionTableList(context)) as string[];
  expect(names).toEqual(['Old Tasks', 'Old Tasks', 'Tasks', ' Tasks']);
  for (const [name, id] of [['Tasks', 'c'], [' Tasks', 'd']]) {
    expect((await notionConstants.getNotionDataSourceByTitle({ token: 't', titleQuery: name })).id).toBe(id);
  }
  await expect(notionConstants.getNotionDataSourceByTitle({ token: 't', titleQuery: 'Old Tasks' })).rejects.toThrow(
    'More than one'
  );
});

it('looks up the table once for a search of several pages', async () => {
  pages = [[source('right', 'Tasks')]];
  const next = (await searchNotionRecords(context, undefined, options)) as any;
  await next(context, 100);
  // the title belongs to another data source now
  pages = [[source('other', 'Tasks')]];
  await next(context, 100);
  await next(context, 100);
  expect(used).toEqual(['right', 'right', 'right']);
  expect(searches).toHaveLength(1);
});
