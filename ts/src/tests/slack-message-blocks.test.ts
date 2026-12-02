// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import slack from '../apps/slack';

const actions = slack('en').actions;
const call = (name: string, opts: Record<string, unknown>) => {
  const action = actions.find((a) => a.action === name) as IQoreAppActionWithFunction;
  return action.api_function(opts, undefined, { conn_opts: { token: 'fixture' } });
};
const channel = 'C123';
const openDm = 'https://slack.com/api/conversations.open';
const submit = 'https://slack.com/api/chat.postMessage';
const fallback = 'Owner: &lt;@U999&gt; &amp; team';
const authored = [
  {
    type: 'section',
    text: { type: 'mrkdwn', text: '*Owner*: &lt;@U999&gt; &amp; team', verbatim: true },
  },
  { type: 'header', text: { type: 'plain_text', text: '<@U999>', emoji: false } },
];
const requests: { url: string; body: Record<string, unknown> }[] = [];

describe('Slack message blocks on the wire', () => {
  beforeEach(() => {
    requests.length = 0;
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      expect(init?.method).toBe('POST');
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json(
        String(url) === openDm ? { ok: true, channel: { id: channel } } : { ok: true, ts: '1.0' }
      );
    });
  });
  afterEach(() => jest.restoreAllMocks());

  describe.each(['send_message', 'send_direct_message'])('%s', (name) => {
    const dm = name === 'send_direct_message';
    const dest = dm ? { userId: 'U123' } : { channel };
    it.each([
      {},
      { unfurl_links: false },
      { unfurl_media: false },
      { unfurl_links: true, unfurl_media: false },
      { unfurl_links: false, unfurl_media: true },
    ])('preserves authored text and switches %j', async (flags) => {
      await call(name, { ...dest, text: fallback, blocks: authored, ...flags });
      expect(requests).toEqual([
        ...(dm ? [{ url: openDm, body: { users: 'U123' } }] : []),
        {
          url: submit,
          body: { channel, text: 'Owner: &lt;@U999&gt; &amp; team', blocks: authored, ...flags },
        },
      ]);
    });
    it('rejects invalid blocks before opening or sending', async () => {
      await expect(
        call(name, { ...dest, text: fallback, blocks: [{ type: 'header', text: 'bad' }] })
      ).rejects.toThrow(/blocks\[0\]/);
      expect(requests).toHaveLength(0);
    });
  });

  const advanced = [
    {
      type: 'rich_text',
      elements: [{ type: 'rich_text_section', elements: [{ type: 'user', user_id: 'U99' }] }],
    },
    { type: 'context', elements: [{ type: 'mrkdwn', text: '*formatted*' }] },
    { type: 'section', fields: [{ type: 'mrkdwn', text: '<@U99>' }], expand: true },
    { type: 'image', alt_text: 'photo', slack_file: { id: 'F123' } },
    {
      type: 'actions',
      elements: [{ type: 'button', text: { type: 'plain_text', text: 'Go' }, action_id: 'go' }],
    },
    { type: 'future_block', custom: { values: [1, 2] } },
  ];
  it('preserves advanced fields and intentional mentions on send and update', async () => {
    const text = '*Hello* <@U99>';
    await call('send_message', {
      channel,
      text,
      blocks: advanced,
      username: 'Display',
      threadTs: '1234567890.123456',
    });
    await call('update_message', {
      channel,
      text,
      blocks: advanced,
      timestamp: '1234567890.123456',
    });
    expect(requests).toEqual([
      {
        url: submit,
        body: {
          channel,
          text,
          blocks: advanced,
          username: 'Display',
          thread_ts: '1234567890.123456',
        },
      },
      {
        url: 'https://slack.com/api/chat.update',
        body: { channel, text, blocks: advanced, ts: '1234567890.123456' },
      },
    ]);
  });
  it('accepts the maximum list and counts Unicode characters in a header', async () => {
    const blocks = [
      { type: 'header', text: { type: 'plain_text', text: '📨'.repeat(150) } },
      ...Array(49).fill({ type: 'divider' }),
    ];
    await call('send_message', { channel, text: fallback, blocks });
    expect(requests[0].body.blocks).toEqual(blocks);
  });
  it('allows an update to remove the blocks', async () => {
    await call('update_message', {
      channel,
      text: 'Plain',
      timestamp: '1234567890.123456',
      blocks: [],
    });
    expect(requests[0].body.blocks).toEqual([]);
  });
  it.each([
    { blocks: '[]' },
    { blocks: [null] },
    { blocks: [{}] },
    { blocks: Array(51).fill({ type: 'divider' }) },
    { blocks: [{ type: 'rich_text', elements: [] }] },
    { blocks: [{ type: 'image', alt_text: 'Photo', slack_file: { id: 123 } }] },
    { blocks: [{ type: 'section' }] },
    { blocks: [{ type: 'section', fields: Array(11).fill({ type: 'plain_text', text: 'a' }) }] },
    { blocks: [{ type: 'header', text: { type: 'plain_text', text: '📨'.repeat(151) } }] },
    { blocks: [{ type: 'actions', elements: [] }] },
    { blocks: [{ type: 'context', elements: ['text'] }] },
    { blocks: [{ type: 'image', alt_text: 'a' }] },
    { blocks: [{ type: 'divider', block_id: 'a'.repeat(256) }] },
    { blocks: authored, text: '  ' },
  ])('rejects invalid updates before calling Slack %#', async (opts) => {
    await expect(
      call('update_message', { channel, timestamp: '1234567890.123456', text: fallback, ...opts })
    ).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });
});
