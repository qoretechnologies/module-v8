// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http from 'http';
import { AddressInfo } from 'net';
import UploadFile from '../apps/firebase/actions/upload-file.action';

/** What the service got: the raw request */
interface IUpload {
  url: URL;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const ALL_BYTES = Buffer.from(Array.from({ length: 256 }, (_value, index) => index));
const LARGE = Buffer.alloc(5_000_003, ALL_BYTES);

describe('Firebase "upload file"', () => {
  const originalFetch = global.fetch;
  let server: http.Server;
  let uploads: IUpload[];
  let answer: (response: http.ServerResponse, upload: IUpload) => void;

  const store = (response: http.ServerResponse, { url, headers, body }: IUpload) =>
    response.end(
      JSON.stringify({
        name: url.searchParams.get('name'),
        bucket: 'b',
        contentType: headers['content-type'],
        size: String(body.length),
      })
    );

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        const upload = {
          url: new URL(request.url!, 'http://service'),
          headers: request.headers,
          body: Buffer.concat(chunks),
        };
        uploads.push(upload);
        answer(response, upload);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    global.fetch = ((input: string, init: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe('https://storage.googleapis.com');
      return originalFetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
    }) as typeof fetch;
  });

  beforeEach(() => {
    uploads = [];
    answer = store;
  });

  afterAll(async () => {
    global.fetch = originalFetch;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const upload = (file: Record<string, unknown>, options: Record<string, unknown> = {}) =>
    (UploadFile as any).api_function(
      { project_id: 'p', bucket: 'b', file_path: 'dir/ä b.bin', file, ...options },
      undefined,
      { conn_opts: { token: 'made-up' } }
    );
  const fileOf = (content: Buffer, mime_type?: string) => ({
    name: 'a.bin',
    content: content.toString('base64'),
    ...(mime_type && { mime_type }),
  });

  it.each([
    ['an empty file', Buffer.alloc(0)],
    ['one byte', Buffer.from([0])],
    ['four bytes', Buffer.from('test')],
    ['4,000 bytes', Buffer.alloc(4000, 'a')],
    ['text with umlauts', Buffer.from('Grüße, Žluťoučký kůň, 日本\r\n', 'utf8')],
    ['each value of a byte', ALL_BYTES],
    ['five million bytes', LARGE],
  ])('stores the bytes of the file: %s', async (_title, content) => {
    const result = await upload(fileOf(content, 'image/png'));

    expect(uploads).toHaveLength(1);
    const [{ url, headers, body }] = uploads;
    expect(body.equals(content)).toBe(true);
    expect(headers['content-length']).toBe(String(content.length));
    expect(headers['content-type']).toBe('image/png');
    expect(headers.authorization).toBe('Bearer made-up');
    expect(url.pathname).toBe('/upload/storage/v1/b/b/o');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      uploadType: 'media',
      name: 'dir/ä b.bin',
    });
    expect(result).toMatchObject({
      file_path: 'dir/ä b.bin',
      bucket: 'b',
      content_type: 'image/png',
      size: content.length,
    });
  });

  it('gives a file without a type a general one', async () => {
    await upload(fileOf(ALL_BYTES));

    expect(uploads[0].headers['content-type']).toBe('application/octet-stream');
  });

  it.each([
    ['binary', ALL_BYTES],
    ['empty', Buffer.alloc(0)],
  ])(
    'sends metadata in a part of its own, and the bytes unchanged: %s',
    async (_title, content) => {
      await upload(fileOf(content, 'image/png'), {
        metadata: { owner: 'Jörg', count: 3, final: true, tags: ['a'], none: null },
      });

      const [{ url, headers, body }] = uploads;
      expect(url.searchParams.get('uploadType')).toBe('multipart');
      expect(headers['content-length']).toBe(String(body.length));
      const boundary = /^multipart\/related; boundary=(\S+)$/.exec(headers['content-type']!)![1];
      const start = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`;
      const middle = `\r\n--${boundary}\r\nContent-Type: image/png\r\n\r\n`;
      const end = `\r\n--${boundary}--\r\n`;
      const at = body.indexOf(middle);
      expect(body.subarray(0, start.length).toString()).toBe(start);
      expect(JSON.parse(body.subarray(start.length, at).toString('utf8'))).toEqual({
        name: 'dir/ä b.bin',
        metadata: { owner: 'Jörg', count: '3', final: 'true', tags: '["a"]' },
      });
      const rest = body.subarray(at + middle.length);
      expect(rest.subarray(0, content.length).equals(content)).toBe(true);
      expect(rest.subarray(content.length).toString()).toBe(end);
    }
  );

  it('sends the bytes alone if the metadata is empty', async () => {
    await upload(fileOf(ALL_BYTES), { metadata: {} });

    expect(uploads[0].url.searchParams.get('uploadType')).toBe('media');
    expect(uploads[0].body.equals(ALL_BYTES)).toBe(true);
  });

  it.each<[string, (response: http.ServerResponse) => void, RegExp]>([
    [
      'refuses the file',
      (response) =>
        response.writeHead(403).end(JSON.stringify({ error: { code: 403, message: 'No access' } })),
      /Failed to upload file: No access \(HTTP status 403\)/,
    ],
    [
      'answers with an error page',
      (response) => response.writeHead(502).end('<html>'),
      /the service refused the file \(HTTP status 502\)/,
    ],
    ['closes the connection', (response) => response.destroy(), /Failed to upload file: /],
    [
      'breaks off its answer',
      (response) => {
        response.writeHead(200, { 'Content-Length': '100' });
        response.write('{"name":', () => response.destroy());
      },
      /Failed to upload file: /,
    ],
    [
      'gives an answer that is not JSON',
      (response) => response.end('{"name":'),
      /does not describe the stored file/,
    ],
    ['describes no file', (response) => response.end('{}'), /does not describe the stored file/],
  ])(
    'ends with an error, and sends the file once, if the service %s',
    async (_title, end, text) => {
      answer = end;

      await expect(upload(fileOf(ALL_BYTES))).rejects.toThrow(text);
      expect(uploads).toHaveLength(1);
    }
  );

  it.each([
    ['has no content', { name: 'a.bin' }, /the file has no content/],
    [
      'has a type with a line break',
      { ...fileOf(ALL_BYTES), mime_type: 'text/plain\r\nX: y' },
      /MIME type/,
    ],
  ])('sends nothing if the file %s', async (_title, file, text) => {
    await expect(upload(file, { metadata: { a: 'b' } })).rejects.toThrow(text);
    expect(uploads).toHaveLength(0);
  });
});
