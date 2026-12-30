// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

const post = jest.fn();
const api = jest.fn(() => ({ post }));
const request = jest.fn();
const sendMessage = jest.fn();
jest.doMock('@microsoft/microsoft-graph-client', () => ({
  ...jest.requireActual('@microsoft/microsoft-graph-client'),
  Client: { initWithMiddleware: () => ({ api }) },
}));
jest.doMock('../apps/slack/client', () => ({ slackClient: { post } }));
jest.doMock('../apps/sendgrid/helpers/constants', () => ({
  createSendGridClient: () => ({ request }),
}));
jest.doMock('../apps/telegram/helpers/constants', () => ({
  ...jest.requireActual('../apps/telegram/helpers/constants'),
  createTelegramClient: () => ({ sendMessage }),
}));

const context = { conn_opts: { token: 'fixture' } };
beforeEach(() => {
  jest.clearAllMocks();
  post.mockResolvedValue({ id: '1' });
});

test.each([
  ['channel', { teamId: 'T', channelId: 'C' }, '/teams/T/channels/C/messages'],
  ['chat', { chatId: 'C' }, '/chats/C/messages'],
])(
  'Teams %s submits the declared selector to the selected destination',
  async (variant, route, path) => {
    const action = require(`../apps/teams/actions/send-${variant}-message`).default;
    const form = action.message_formats[String(variant)].html;
    expect(form.plain_alternative).toBe(false);
    await action.api_function(
      {
        ...(route as object),
        [form.content]: '<p>Hello</p>',
        [form.selector]: form.selector_value,
      },
      {},
      context
    );
    expect(api).toHaveBeenCalledWith(path);
    expect(post.mock.calls).toEqual([[{ body: { content: '<p>Hello</p>', contentType: 'html' } }]]);
  }
);

test.each([
  ['plain', undefined],
  ['markdown', 'Markdown'],
  ['markdown_v2', 'MarkdownV2'],
  ['html', 'HTML'],
])('Telegram bot submits %s with its verified link preview control', async (format, expected) => {
  const action = require('../apps/telegram/actions/send-message.action').default;
  const form = action.message_formats.bot[format!];
  await action.api_function(
    {
      chat: 12,
      [form.content]: 'Hello',
      [form.selector]: form.selector_value,
      [form.link_preview]: form.link_preview_value,
    },
    {},
    context
  );
  expect(sendMessage.mock.calls).toEqual([
    [
      12,
      'Hello',
      {
        ...(expected && { parse_mode: expected }),
        link_preview_options: JSON.stringify({ is_disabled: true }),
      },
    ],
  ]);
});

test('SendGrid submits both email alternatives once', async () => {
  request.mockResolvedValue([{ statusCode: 202 }]);
  const action = require('../apps/sendgrid/actions/send-email.action').default;
  const form = action.message_formats.default.html;
  expect(form.plain_alternative).toBe(true);
  await action.api_function(
    {
      fromEmail: 'sender@example.org',
      toEmail: 'reader@example.org',
      [form.subject]: 'Subject',
      [form.content]: '<p>Hello</p>',
      [form.fallback]: 'Hello',
    },
    {},
    context
  );
  expect(request.mock.calls).toEqual([
    [
      {
        method: 'POST',
        url: '/v3/mail/send',
        body: {
          personalizations: [{ to: [{ email: 'reader@example.org' }] }],
          from: { email: 'sender@example.org' },
          subject: 'Subject',
          content: [
            { type: 'text/plain', value: 'Hello' },
            { type: 'text/html', value: '<p>Hello</p>' },
          ],
        },
      },
    ],
  ]);
});

test('Slack submits blocks with accessible text in the same request', async () => {
  const action = require('../apps/slack/actions/send-message.action').default;
  const form = action.message_formats.default.blocks;
  expect(form.native).toBe('slack-block-kit');
  const blocks = [{ type: 'divider' }];
  await action.api_function(
    { channel: 'C', [form.content]: blocks, [form.fallback]: 'Hello' },
    {},
    context
  );
  expect(post.mock.calls).toEqual([
    ['chat.postMessage', { channel: 'C', text: 'Hello', blocks }, { token: 'fixture' }],
  ]);
});
