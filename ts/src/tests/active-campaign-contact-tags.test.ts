// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { getActiveCampaignContactTagAllowedValues } from '../apps/active-campaign/helpers/get-tag-allowed-values';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context: any = {
  conn_opts: { token: 'invented', instance_url: 'https://s.api-us1.com' },
  opts: { contact: '7' },
};

/** The tags of the account, and the assignments of tags to the contact: "id" is the one of the assignment */
const getTags = (assigned: { id: string; tag: string; contact: string }[]) =>
  service.run(
    {
      answer: (_method, url) =>
        url.includes('/contactTags')
          ? { contactTags: assigned }
          : {
              tags: [
                { id: '1', tag: 'Customer', description: '' },
                { id: '2', tag: 'Newsletter', description: '' },
              ],
              meta: { total: '2' },
            },
    },
    () => getActiveCampaignContactTagAllowedValues(context)
  );

describe('The tags of a contact in ActiveCampaign', () => {
  it('have the names of their tags, not of the tags with the IDs of the assignments', async () => {
    const { result, error } = await getTags([
      { id: '2', tag: '1', contact: '7' },
      { id: '1', tag: '2', contact: '7' },
      { id: '9', tag: '3', contact: '7' },
    ]);
    expect(error).toBeUndefined();
    expect(result).toEqual([
      { value: '2', display_name: 'Customer' },
      { value: '1', display_name: 'Newsletter' },
      // a tag that is not among the tags that were read has its ID
      { value: '9', display_name: '3' },
    ]);
  });

  it('are all in the list, as the service gives them in one answer', async () => {
    const assigned = Array.from({ length: 501 }, (_, i) => ({
      id: `${i + 1}`,
      tag: '1',
      contact: '7',
    }));
    expect((await getTags(assigned)).result).toHaveLength(501);
  });
});
