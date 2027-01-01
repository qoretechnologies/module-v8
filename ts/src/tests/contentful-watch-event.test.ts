// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// the webhook of a space sends the events of "master" only, if it has no filter with the ID of another environment
import WatchEvent from '../apps/contentful/triggers/watch-event.trigger';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

/** The body of the request that registers the webhook for this environment */
const registered = async (environment_id?: string | null) => {
  const context = {
    conn_opts: { token: 't' },
    opts: { space_id: 'space', environment_id, event_types: ['Entry.publish'] },
  };
  const { writes, error } = await service.run({ answer: () => ({ sys: { id: 'hook' } }) }, () =>
    (WatchEvent as any).webhook_register(context, 'https://example.com/hook')
  );
  expect(error).toBeUndefined();
  expect(writes).toHaveLength(1);
  const [method, path, ...body] = writes[0].split(' ');
  expect([method, path]).toEqual(['POST', '/spaces/space/webhook_definitions']);

  return JSON.parse(body.join(' '));
};

it('asks for the events of the environment that is chosen', async () => {
  const body = await registered('staging');
  expect(body.filters).toEqual([{ equals: [{ doc: 'sys.environment.sys.id' }, 'staging'] }]);
  expect(body.topics).toEqual(['Entry.publish.*']);
});

it.each([['master'], [undefined], [null], ['']])(
  'sends no filter for "master", which is the default: %p',
  async (environment) => {
    expect(await registered(environment)).not.toHaveProperty('filters');
  }
);
