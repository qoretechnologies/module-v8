// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import TelegramBot from 'node-telegram-bot-api';
import telegram from '../apps/telegram';
import * as clients from '../apps/telegram/helpers/constants';

describe('Telegram link previews on the wire', () => {
  const actions = telegram('en').actions;
  let server: Server;
  let requests: { method?: string; path?: string; form: URLSearchParams }[];

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push({
        method: req.method,
        path: req.url,
        form: new URLSearchParams(Buffer.concat(chunks).toString()),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: 123 } }));
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const baseApiUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    jest
      .spyOn(clients, 'createTelegramClient')
      .mockImplementation((token) => new TelegramBot(token, { baseApiUrl }));
  });
  beforeEach(() => {
    requests = [];
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeAllConnections();
    });
  });

  describe.each([
    ['send_message', 'sendMessage', 'disable_link_preview'],
    ['edit_message', 'editMessageText', 'disable_web_page_preview'],
  ])('%s', (name, method, previewOption) => {
    it.each([
      { preview: undefined, html: false, silent: true },
      { preview: false, html: true, silent: false },
      { preview: true, html: false, silent: false },
      { preview: true, html: true, silent: true },
    ])('preview=$preview, html=$html, silent=$silent', async ({ preview, html, silent }) => {
      const action = actions.find((entry) => entry.action === name) as IQoreAppActionWithFunction;
      expect(action.options).toHaveProperty(previewOption);
      const send = name === 'send_message';
      const text = html ? '<a href="https://example.com/a">Details</a>' : 'https://example.com/a';
      const opts = {
        chat: 42,
        ...(preview !== undefined && { [previewOption]: preview }),
        ...(send ? { message: text, disable_notification: silent } : { text, message_id: 123 }),
        ...(html && { [send ? 'format' : 'parse_mode']: 'HTML' }),
      };

      await expect(
        action.api_function(opts, undefined, { conn_opts: { token: 'fixture' } })
      ).resolves.toEqual({ message_id: 123 });
      expect(requests).toHaveLength(1);
      const [{ path, method: verb, form }] = requests;
      expect(verb).toBe('POST');
      expect(path).toBe('/botfixture/' + method);
      const previewJson = form.get('link_preview_options');
      if (preview === undefined) {
        expect(previewJson).toBeNull();
      } else {
        expect(JSON.parse(previewJson!)).toEqual({ is_disabled: preview });
      }
      form.delete('link_preview_options');
      expect(Object.fromEntries(form)).toEqual({
        chat_id: '42',
        text,
        ...(!send && { message_id: '123' }),
        ...(html && { parse_mode: 'HTML' }),
        ...(send && silent && { disable_notification: 'true' }),
      });
    });
  });
});
