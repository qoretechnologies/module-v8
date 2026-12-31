// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { SurveyMonkeyApiClient } from '../apps/survey-monkey/client';

describe('SurveyMonkey contacts', () => {
  it.each([
    [1, 120, 3],
    [2, 70, 2],
    [3, 20, 1],
    [4, 0, 1],
  ])('counts pages before page %i', async (page, length, calls) => {
    const client = new SurveyMonkeyApiClient();
    const contacts = Array.from({ length: 120 }, (_, id) => ({ id }));
    const get = jest.spyOn(client, 'get').mockRejectedValue(new Error('past the last page'));
    for (let n = page; n < page + calls; n++) {
      get.mockResolvedValueOnce({ data: contacts.slice((n - 1) * 50, n * 50), total: 120 });
    }
    const items = await client.fetchPaginated({
      path: 'contacts',
      params: { page, per_page: 50 },
      fetchDelay: 0,
    });
    expect(items).toEqual(contacts.slice((page - 1) * 50));
    expect(items).toHaveLength(length);
    expect(get).toHaveBeenCalledTimes(calls);
  });

  it('stops on an empty page even if the total suggests more', async () => {
    const client = new SurveyMonkeyApiClient();
    const get = jest
      .spyOn(client, 'get')
      .mockRejectedValue(new Error('unexpected request'))
      .mockResolvedValueOnce({ data: [], total: 500 });
    await expect(client.fetchPaginated({ path: 'contacts', fetchDelay: 0 })).resolves.toEqual([]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
