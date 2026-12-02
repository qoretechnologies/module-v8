// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAppActionWithFunction } from '@qoretechnologies/ts-toolkit';
import { execFileSync } from 'node:child_process';
import outlook from '../apps/outlook';

const send = outlook('en').actions.find(
  (action) => action.action === 'send-email'
) as IQoreAppActionWithFunction;
const context = { conn_opts: { token: 'fixture' } };
const text = 'Příliš žluťoučký 📨';
const html = '<b>Příliš žluťoučký 📨</b>';
const base = {
  subject: 'Pošta 📨',
  toRecipients: [{ name: 'Eva Nováková', address: 'eva@example.com' }],
  ccRecipients: [{ address: 'cc@example.com' }],
  bccRecipients: [{ address: 'blind@example.com' }],
  attachments: [
    { name: 'měření.bin', mime_type: 'application/octet-stream', content: 'AAD/' },
    { name: 'empty.txt', mime_type: 'text/plain', content: '' },
  ],
};
const submit = (opts: Record<string, unknown>) =>
  send.api_function({ ...base, body: text, ...opts }, undefined, context);

// Decode the complete MIME tree independently of the library that composed it.
const parseMime = (wire: string) =>
  JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        `
import base64, json, sys
from email import policy
from email.parser import BytesParser
mail = BytesParser(policy=policy.default).parsebytes(base64.b64decode(sys.stdin.buffer.read(), validate=True))
parts = list(mail.iter_parts())
print(json.dumps({
    'subject': str(mail['Subject']),
    'recipients': [[[a.display_name, a.addr_spec] for a in mail[h].addresses] for h in ('To','Cc','Bcc')],
    'types': [p.get_content_type() for p in parts],
    'bodies': [[p.get_content_type(), p.get_content()] for p in parts[0].iter_parts()],
    'files': [[p.get_filename(), p.get_content_type(), base64.b64encode(p.get_payload(decode=True)).decode()] for p in parts[1:]]
}))
`,
      ],
      { input: wire, encoding: 'utf8' }
    )
  );

describe('Outlook Graph sendMail body alternatives', () => {
  beforeEach(() => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(null, { status: 202 }));
  });
  afterEach(() => jest.restoreAllMocks());

  function request() {
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, opts] = jest.mocked(fetch).mock.calls[0];
    expect(String(url)).toBe('https://graph.microsoft.com/v1.0/me/sendMail');
    expect(opts?.method).toBe('POST');
    return {
      contentType: new Headers(opts?.headers).get('content-type'),
      body: String(opts?.body),
    };
  }

  it.each([{}, { saveToSentItems: true }])(
    'sends the declared HTML and plain form with options %j',
    async (options) => {
      const action = require('../apps/outlook/actions/send-email').default;
      const form = action.message_formats.default.html_with_plain;
      expect(form.eligible_when).toEqual({ option: 'saveToSentItems', equals: true });
      expect(action.options[form.eligible_when.option]).toMatchObject({
        type: 'bool',
        default_value: true,
        metadata: { message_role: 'eligibility' },
      });
      await submit({
        ...options,
        [form.content]: html,
        [form.selector]: form.selector_value,
        [form.fallback]: text,
      });
      expect(parseMime(request().body).bodies).toEqual([
        ['text/plain', text],
        ['text/html', html],
      ]);
    }
  );

  it.each(['Text', 'HTML'])('preserves the single %s JSON submission', async (bodyContentType) => {
    const body = bodyContentType === 'Text' ? text : html;
    await expect(submit({ body, bodyContentType, saveToSentItems: false })).resolves.toMatchObject({
      success: true,
    });
    const actual = request();
    expect(actual.contentType).toContain('application/json');
    const recipients = (entries: { address: string }[]) =>
      entries.map((emailAddress) => ({ emailAddress }));
    expect(JSON.parse(actual.body)).toEqual({
      message: {
        subject: base.subject,
        body: { contentType: bodyContentType, content: body },
        toRecipients: recipients(base.toRecipients),
        ccRecipients: recipients(base.ccRecipients),
        bccRecipients: recipients(base.bccRecipients),
        attachments: base.attachments.map((a) => ({
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: a.name,
          contentType: a.mime_type,
          contentBytes: a.content,
        })),
      },
      saveToSentItems: false,
    });
  });

  it.each(['Text', 'HTML'])(
    'submits one mixed message starting from %s and reports acceptance',
    async (type) => {
      expect(send.options?.alternativeBody).toMatchObject({ type: 'string', required: false });
      const opts =
        type === 'Text'
          ? { body: text, alternativeBody: html }
          : { bodyContentType: type, body: html, alternativeBody: text, saveToSentItems: true };
      await expect(submit(opts)).resolves.toEqual({
        success: true,
        message: `Email with subject "${base.subject}" was accepted for processing`,
      });
      const actual = request();
      expect(actual.contentType).toBe('text/plain');
      expect(parseMime(actual.body)).toEqual({
        subject: base.subject,
        recipients: [
          [['Eva Nováková', 'eva@example.com']],
          [['', 'cc@example.com']],
          [['', 'blind@example.com']],
        ],
        types: ['multipart/alternative', 'application/octet-stream', 'text/plain'],
        bodies: [
          ['text/plain', text],
          ['text/html', html],
        ],
        files: base.attachments.map((a) => [a.name, a.mime_type, a.content]),
      });
    }
  );

  it.each([
    [{ saveToSentItems: false }, /saveToSentItems/],
    [{ alternativeBody: '' }, /non-empty/],
    [{ bodyContentType: 'other' }, /bodyContentType/],
    [{ toRecipients: [] }, /toRecipients/],
    [{ bccRecipients: [{ address: '' }] }, /address/],
    [{ attachments: [{ ...base.attachments[0], content: '?' }] }, /base64/],
  ] as const)('validates before submitting (%j)', async (opts, expected) => {
    await expect(submit({ alternativeBody: html, ...opts })).rejects.toThrow(expected);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('surfaces a Graph rejection', async () => {
    jest
      .mocked(fetch)
      .mockResolvedValue(
        Response.json({ error: { code: 'BadRequest', message: 'Invalid MIME' } }, { status: 400 })
      );
    await expect(submit({ alternativeBody: html })).rejects.toThrow(/Invalid MIME/);
    request();
  });
});
