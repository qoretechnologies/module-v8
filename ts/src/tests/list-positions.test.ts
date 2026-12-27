// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

const next = jest.fn();

jest.mock('../apps/claude/helpers/constants', () => ({
  createClaudeClient: () => ({
    models: {
      list: async ({ after_id }: { after_id?: string } = {}) => {
        const { ids, more, position } = next(after_id);
        return { data: ids.map((id: string) => ({ id })), has_more: more, last_id: position };
      },
    },
  }),
}));

import listModels from '../apps/claude/actions/list-models.action';
import { getClaudeModelAllowedValues } from '../apps/claude/helpers/get-model-allowed-values';

const context: any = { conn_opts: { token: 'made-up' }, opts: {} };
const values = (get: any) => async () => (await get(context)).map(({ value }: any) => value);

const lists: [string, () => Promise<string[]>][] = [
  [
    'Claude, list models',
    async () => (await (listModels as any).api_function({}, {}, context)).map(({ id }: any) => id),
  ],
  ['Claude, model', values(getClaudeModelAllowedValues)],
];

describe.each(lists)('%s', (_name, list) => {
  /** The service's pages by position; a list that goes on after its end gets an error, so that the test ends */
  const serve = (page: (position?: string) => object, limit = 10) => {
    next.mockReset().mockImplementation((position?: string) => {
      if (next.mock.calls.length > limit) {
        throw new Error('too many requests');
      }
      return page(position);
    });
  };
  const positions = () => next.mock.calls.map(([position]) => position);

  it('reads every page once', async () => {
    serve((position) =>
      position === 'q'
        ? { ids: ['e'], more: false, position: 'r' }
        : position === 'p'
          ? { ids: ['c', 'd'], more: true, position: 'q' }
          : { ids: ['a', 'b'], more: true, position: 'p' }
    );
    expect(await list()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(positions()).toStrictEqual([undefined, 'p', 'q']);
  });

  it('ends with an error when a page gives the same position again', async () => {
    serve(() => ({ ids: ['a'], more: true, position: 'p' }));
    await expect(list()).rejects.toThrow('The list is incomplete');
    expect(positions()).toStrictEqual([undefined, 'p']);
  });

  it('ends with an error when a page gives no position', async () => {
    serve(() => ({ ids: ['a'], more: true, position: null }));
    await expect(list()).rejects.toThrow('The list is incomplete');
    expect(positions()).toStrictEqual([undefined]);
  });

  it('ends with an error after 100 pages', async () => {
    let page = 0;
    serve(() => ({ ids: [`m${page}`], more: true, position: `p${page++}` }), 100);
    await expect(list()).rejects.toThrow('cut after 100 pages');
    expect(next).toHaveBeenCalledTimes(100);
  });
});
