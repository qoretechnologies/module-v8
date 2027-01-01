// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { getGoogleDocsDocumentIdAllowedValues } from '../apps/google-docs/helpers/get-document-id-allowed-values';
import { inventedConnection } from './helpers/invented-values';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const mimeType = 'application/vnd.google-apps.document';

/** Reads the list from a service that has this number of documents and gives so many of them on a page */
const readList = async (documents: number, perPage: number) => {
  let reads = 0;
  const { result, error } = await service.run(
    {
      answer: (_method, url) => {
        // a list that reads a page again would not end
        if (++reads > documents / perPage + 1) {
          return { files: [] };
        }
        const first = Number(new URL(url, 'http://localhost').searchParams.get('pageToken') ?? 0);
        const next = first + perPage;
        return {
          files: Array.from({ length: Math.min(perPage, documents - first) }, (_value, index) => ({
            id: `d${first + index}`,
            name: `n${first + index}`,
            mimeType,
          })),
          ...(next < documents && { nextPageToken: `${next}` }),
        };
      },
    },
    () => getGoogleDocsDocumentIdAllowedValues({ conn_opts: inventedConnection } as any)
  );
  expect(error).toBeUndefined();
  return { ids: (result as { value: string }[]).map(({ value }) => value), reads };
};
const idsOf = (count: number) => Array.from({ length: count }, (_value, index) => `d${index}`);

describe('The list of the Google Docs documents', () => {
  it.each([
    [0, 100, 1],
    [70, 100, 1],
    [250, 100, 3],
    [1000, 100, 10],
  ])('has each of %d documents once, read in pages of %d', async (documents, perPage, reads) => {
    expect(await readList(documents, perPage)).toEqual({ ids: idsOf(documents), reads });
  });

  it('ends after 1000 documents', async () => {
    expect(await readList(5000, 300)).toEqual({ ids: idsOf(1000), reads: 4 });
  });
});
