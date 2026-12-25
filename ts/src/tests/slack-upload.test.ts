// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http from 'http';
import { AddressInfo } from 'net';
import UploadFile from '../apps/slack/actions/upload-file.action';

const UPLOAD_URL = 'https://files.slack.com/upload/v1/ABC?key=1%2F2';
const GET_URL = '/api/files.getUploadURLExternal';
const COMPLETE = '/api/files.completeUploadExternal';

/** The raw request that the service got */
interface IRequest {
  host: string;
  url: URL;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const ALL_BYTES = Buffer.from(Array.from({ length: 256 }, (_value, index) => index));
const LARGE = Buffer.alloc(5_000_003, ALL_BYTES);

describe('Slack "upload file"', () => {
  const originalFetch = global.fetch;
  let server: http.Server;
  let requests: IRequest[];
  /** answers in place of the service, for the path of a request */
  let answers: Record<string, (response: http.ServerResponse) => void>;

  const json = (value: unknown) => (response: http.ServerResponse) =>
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        const url = new URL(request.url!, 'http://service');
        const body = Buffer.concat(chunks);
        requests.push({
          host: String(request.headers['x-host']),
          url,
          headers: request.headers,
          body,
        });
        (answers[url.pathname] ?? ((r) => r.end(`OK - ${body.length}`)))(response);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    global.fetch = ((input: string, init: RequestInit) => {
      const url = new URL(input);
      const headers = new Headers(init.headers);
      headers.set('x-host', url.host);
      return originalFetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
        ...init,
        headers,
      });
    }) as typeof fetch;
  });

  beforeEach(() => {
    requests = [];
    answers = {
      [GET_URL]: json({ ok: true, upload_url: UPLOAD_URL, file_id: 'F1' }),
      [COMPLETE]: json({ ok: true, files: [{ id: 'F1', title: 'a.bin' }] }),
    };
  });

  afterAll(async () => {
    global.fetch = originalFetch;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const upload = (file: Record<string, unknown>) =>
    (UploadFile as any).api_function({ channel: 'C1', file, comment: 'c' }, undefined, {
      conn_opts: { token: 'made-up' },
    });
  const fileOf = (content: Buffer, mime_type?: string) => ({
    name: 'ä b.bin',
    content: content.toString('base64'),
    ...(mime_type && { mime_type }),
  });
  const paths = () => requests.map(({ url }) => url.pathname);

  it.each([
    ['one byte', Buffer.from([0])],
    ['four bytes', Buffer.from('test')],
    ['4,000 bytes', Buffer.alloc(4000, 'a')],
    ['text with umlauts', Buffer.from('Grüße, Žluťoučký kůň, 日本\r\n', 'utf8')],
    ['each value of a byte', ALL_BYTES],
    ['five million bytes', LARGE],
  ])('sends the bytes of the file: %s', async (_title, content) => {
    const result = await upload(fileOf(content, 'image/png'));

    expect(paths()).toEqual([GET_URL, '/upload/v1/ABC', COMPLETE]);
    const [announced, sent, completed] = requests;
    expect(Object.fromEntries(announced.url.searchParams)).toEqual({
      filename: 'ä b.bin',
      length: String(content.length),
    });
    expect(sent.host).toBe('files.slack.com');
    expect(sent.url.search).toBe('?key=1%2F2');
    expect(sent.body.equals(content)).toBe(true);
    expect(sent.headers['content-length']).toBe(String(content.length));
    expect(sent.headers['content-type']).toBe('image/png');
    expect(sent.headers.authorization).toBeUndefined();
    expect(JSON.parse(completed.body.toString())).toEqual({
      files: [{ id: 'F1', title: 'ä b.bin' }],
      channel_id: 'C1',
      initial_comment: 'c',
    });
    expect(result).toEqual({ ok: true, files: [{ id: 'F1', title: 'a.bin' }] });
  });

  it('gives a file without a type a general one', async () => {
    await upload(fileOf(ALL_BYTES));

    expect(requests[1].headers['content-type']).toBe('application/octet-stream');
  });

  it.each<[string, (response: http.ServerResponse) => void, RegExp]>([
    ['an error', (r) => r.writeHead(500).end(), /did not accept the content.*HTTP status 500/],
    ['another status', (r) => r.writeHead(202).end(), /HTTP status 202/],
    ['a closed connection', (r) => r.destroy(), /Failed to upload file: /],
  ])('does not share the file if its content gets %s', async (_title, end, text) => {
    answers['/upload/v1/ABC'] = end;

    await expect(upload(fileOf(ALL_BYTES))).rejects.toThrow(text);
    expect(paths()).toEqual([GET_URL, '/upload/v1/ABC']);
  });

  it.each<[string, string, (response: http.ServerResponse) => void, RegExp, number]>([
    ['the upload', GET_URL, json({ ok: false, error: 'not_allowed' }), /not_allowed/, 1],
    ['the upload without a URL', GET_URL, json({ ok: true }), /Unknown error/, 1],
    ['the last step', COMPLETE, json({ ok: false, error: 'not_in_channel' }), /not_in_channel/, 3],
    [
      'the last step with an answer that breaks off',
      COMPLETE,
      (r) => {
        r.writeHead(200, { 'Content-Length': '100' });
        r.write('{"ok":true', () => r.destroy());
      },
      /Failed to upload file: /,
      3,
    ],
  ])('ends with an error if Slack refuses %s', async (_title, path, end, text, count) => {
    answers[path] = end;

    await expect(upload(fileOf(ALL_BYTES))).rejects.toThrow(text);
    expect(requests).toHaveLength(count);
  });

  it.each([
    ['has no content', { name: 'a.bin' }, /the file has no content/],
    ['is empty', fileOf(Buffer.alloc(0)), /does not accept an empty file/],
  ])('sends nothing if the file %s', async (_title, file, text) => {
    await expect(upload(file)).rejects.toThrow(text);
    expect(requests).toHaveLength(0);
  });
});
