// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

const next = jest.fn();
const claudeLimits = jest.fn();

jest.mock('../apps/claude/helpers/constants', () => ({
  createClaudeClient: () => ({
    models: {
      list: async ({ after_id, limit }: { after_id?: string; limit?: number } = {}) => {
        claudeLimits(limit);
        const { ids, more, position } = next(after_id);
        return { data: ids.map((id: string) => ({ id })), has_more: more, last_id: position };
      },
    },
  }),
}));
jest.mock('../apps/google-drive/helpers/constants', () => ({
  createGoogleDriveClient: () => ({
    files: {
      list: async ({ pageToken }: { pageToken?: string }) => {
        const { ids, more, position } = next(pageToken);
        const mimeType = 'application/vnd.google-apps.document';
        const files = ids.map((id: string) => ({ id, mimeType }));
        return { data: { files, nextPageToken: more ? position : undefined } };
      },
    },
  }),
}));
jest.mock('../apps/notion/helpers/constants', () => ({
  createNotionClient: () => ({
    search: async ({ start_cursor }: { start_cursor?: string }) => {
      const { ids, more, position } = next(start_cursor);
      return { results: ids.map((id: string) => ({ id })), has_more: more, next_cursor: position };
    },
  }),
}));
jest.mock('../apps/shopify/helpers/constants', () => ({
  ShopifyError: Error,
  executeShopifyGraphQL: async (_context: unknown, query: string) => {
    const { ids, more, position } = next(/after: "([^"]*)"/.exec(query)?.[1]);
    const edges = ids.map((id: string) => ({ node: { id } }));
    const pageInfo = { hasNextPage: more, endCursor: position };
    return { data: { order: { transactions: { edges, pageInfo } } } };
  },
}));
jest.mock('../apps/facebook-pages/helpers/constants', () => ({ createFacebookClient: () => ({}) }));
jest.mock('facebook-nodejs-business-sdk', () => ({
  Page: class {
    async read() {
      return { _data: { access_token: 'made-up' } };
    }
    // like the cursor of the library: next() replaces its own content by the next page
    async getPosts(_fields: string[], { after }: { after?: string }) {
      const load = (from?: string) => {
        const { ids, more, position } = next(from);
        const paging = { cursors: { after: position }, next: more ? 'next' : undefined };
        cursor.splice(0, cursor.length, ...ids.map((id: string) => ({ id })));
        return Object.assign(cursor, { paging, hasNext: () => more });
      };
      const cursor: any = Object.assign([], {
        next: async () => load(cursor.paging.cursors.after),
      });
      return load(after);
    }
  },
}));

import listModels from '../apps/claude/actions/list-models.action';
import { getClaudeModelAllowedValues } from '../apps/claude/helpers/get-model-allowed-values';
import { getFacebookPostIdAllowedValues } from '../apps/facebook-pages/helpers/get-post-id-allowed-values';
import { getGoogleDocsDocumentIdAllowedValues } from '../apps/google-docs/helpers/get-document-id-allowed-values';
import { getNotionPageAllowedValues } from '../apps/notion/helpers/get-page-allowed-values';
import { getShopifyParentTransactionIdAllowedValues } from '../apps/shopify/helpers/get-parent-transaction-id-allowed-values';

const context: any = {
  conn_opts: { token: 'made-up', shop: 'made-up' },
  opts: { page_id: '1', orderId: '1' },
};
const values = (get: any) => async () => (await get(context)).map(({ value }: any) => value);

const lists: [string, () => Promise<string[]>][] = [
  [
    'Claude, list models',
    async () => (await (listModels as any).api_function({}, {}, context)).map(({ id }: any) => id),
  ],
  ['Claude, model', values(getClaudeModelAllowedValues)],
  ['Facebook Pages, post', values(getFacebookPostIdAllowedValues)],
  ['Google Docs, document', values(getGoogleDocsDocumentIdAllowedValues)],
  ['Notion, page', values(getNotionPageAllowedValues)],
  ['Shopify, transaction', values(getShopifyParentTransactionIdAllowedValues)],
];

describe.each(lists)('%s', (name, list) => {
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

  it('reads on after a page without entries', async () => {
    serve((position) =>
      position === 'q'
        ? { ids: ['b'], more: false }
        : { ids: position ? [] : ['a'], more: true, position: position ? 'q' : 'p' }
    );
    expect(await list()).toEqual(['a', 'b']);
    expect(positions()).toStrictEqual([undefined, 'p', 'q']);
  });

  it('ends with an error when pages without entries do not end', async () => {
    let page = 0;
    serve(() => ({ ids: [], more: true, position: `p${page++}` }), 100);
    await expect(list()).rejects.toThrow('incomplete');
    expect(next).toHaveBeenCalledTimes(100);
  }, 30_000);

  if (name.startsWith('Google Docs')) {
    it('has at most 1000 entries', async () => {
      const ids = (first: number) => [...Array(600).keys()].map((id) => `${first + id}`);
      serve((position) => ({
        ids: ids(position ? 600 : 0),
        more: true,
        position: position ?? 'p',
      }));
      expect(await list()).toEqual([...ids(0), ...ids(600)].slice(0, 1000));
      expect(positions()).toStrictEqual([undefined, 'p']);
    });
  }

  // Google's answer has more entries only if it has a position
  if (!name.startsWith('Google')) {
    it('ends with an error when a page gives no position', async () => {
      serve(() => ({ ids: ['a'], more: true, position: null }));
      await expect(list()).rejects.toThrow('The list is incomplete');
      expect(positions()).toStrictEqual([undefined]);
    });
  }

  if (name.startsWith('Claude')) {
    it('asks for the largest page every time', async () => {
      claudeLimits.mockReset();
      serve((position) => ({ ids: [position ?? 'a'], more: !position, position: 'p' }));
      expect(await list()).toEqual(['a', 'p']);
      expect(claudeLimits.mock.calls).toStrictEqual([[1000], [1000]]);
    });

    it('ends with an error after 100 pages', async () => {
      let page = 0;
      serve(() => ({ ids: [`m${page}`], more: true, position: `p${page++}` }), 100);
      await expect(list()).rejects.toThrow('cut after 100 pages');
      expect(next).toHaveBeenCalledTimes(100);
    });
  }
});
