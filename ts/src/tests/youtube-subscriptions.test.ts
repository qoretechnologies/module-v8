// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { getYouTubeUserSubscriptionsAllowedValues } from '../apps/youtube/helpers/get-user-subscriptions-allowed-values';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

describe('the choices of YouTube subscriptions', () => {
  it('give the channels that the user has subscribed to, and not the channel of the user', async () => {
    const subscription = (id: string) => ({
      id: `subscription ${id}`,
      snippet: { title: `Channel ${id}`, channelId: 'own', resourceId: { channelId: id } },
    });
    const { result, error } = await service.run(
      { answer: () => ({ items: ['a', 'b'].map(subscription) }) },
      () => getYouTubeUserSubscriptionsAllowedValues({ conn_opts: { token: 'made-up' } } as any)
    );
    expect(error).toBeUndefined();
    expect(result).toEqual([
      { value: 'a', display_name: 'Channel a' },
      { value: 'b', display_name: 'Channel b' },
    ]);
  });
});
