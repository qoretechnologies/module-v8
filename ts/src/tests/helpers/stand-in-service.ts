// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { AsyncLocalStorage } from 'async_hooks';
import http from 'http';
import https from 'https';
import { AddressInfo, Socket } from 'net';

/**
 * What the stand-in does with a request: a status, no answer at all, a connection that is never opened, the error that a
 * tenant's program gets if its host refuses the request, or an answer 200 that breaks off, that ends in the middle of
 * JSON, or that is empty, without or with a length of 0; "bare" is a status without a body and without its type; "break
 * 307" is a redirect whose answer breaks off, "gzip 307" one that is empty but declared as compressed, "long 307"
 * one whose body has LONG_BODY bytes
 */
export type TOutcome =
  | number
  | 'close'
  | 'refuse'
  | 'deny'
  | 'break'
  | 'garble'
  | 'empty'
  | 'length 0'
  | 'bare 202'
  | 'bare 204'
  | 'break 307'
  | 'gzip 307'
  | 'long 307';

export interface IRequest {
  /** method, path and body, and the content type of a new entry of Contentful: the same for a repeated request */
  key: string;
  write: boolean;
  /** the host that the request named; not given if the service did not get the request */
  host?: string;
  /** if the request had the header for a login */
  login?: boolean;
}

export interface IScenario {
  /** gives the outcome of the writing request with this number, counted from 1; default: 200 */
  write?: (count: number, host?: string) => TOutcome;
  /** gives the outcome of the reading request with this number, counted from 1; default: 200 */
  read?: (count: number) => TOutcome;
  headers?: Record<string, string>;
  /** the body of an answer; default: an empty object */
  answer?: (method: string, url: string, body: string) => unknown;
  /** the text that takes the place of the body of an answer with an error status; it is no JSON */
  errorPage?: string;
  /**
   * gives the status and the body of the answer to a writing request whose outcome is the default, so that the status
   * can depend on what the request asks for; nothing: the default
   */
  reply?: (
    method: string,
    url: string,
    body: string
  ) => { status: number; body: unknown } | undefined;
}

interface IRun extends IScenario {
  requests: IRequest[];
  /** for each long body: if the connection ended before all of it was taken */
  cut: Promise<boolean>[];
}

/** More than the buffers of a connection hold if the client reads nothing */
const LONG_BODY = 8 * 1024 * 1024;

export const CLOSED_PORT = 2;
const READS = ['GET', 'HEAD', 'OPTIONS'];
/** Services that take a search or a report as a POST request */
const READING_PATH = /\/(search|query|suiteql|reports\/custom)([/?]|$)/;
const READING_BODY = /^\{"query":"\s*(query\b|\{)/;

const isWrite = (method: string, url: string, body: string) =>
  !READS.includes(method) &&
  !(method === 'POST' && (READING_PATH.test(url) || READING_BODY.test(body)));

const runs = new AsyncLocalStorage<string>();

/**
 * A service on the loopback interface that gets the requests of every client library in the process, whatever host
 * they name.  Runs can overlap: each one gets only the requests of the code that it started.
 */
export class StandInService {
  private runs = new Map<string, IRun>();
  private server: http.Server;
  private count = 0;
  private original = {
    httpRequest: http.request,
    httpGet: http.get,
    httpsRequest: https.request,
    httpsGet: https.get,
    fetch: global.fetch,
  };

  async start() {
    this.server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => this.handle(request, response, Buffer.concat(chunks).toString()));
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));

    const send = (first: any, second?: any, third?: any) => {
      const named = typeof first === 'string' || first instanceof URL;
      const url = named ? new URL(first) : undefined;
      const options = named ? (typeof second === 'object' ? second : {}) : first;
      const callback = [first, second, third].find((value) => typeof value === 'function');
      const headers = Object.fromEntries(
        Object.entries(options.headers ?? {}).filter(([name]) => name.toLowerCase() !== 'host')
      );

      const method = String(options.method ?? 'GET').toUpperCase();
      const denied = this.denied(method);
      const request = this.original.httpRequest(
        {
          method: options.method,
          path: url ? url.pathname + url.search : options.path,
          headers: {
            ...headers,
            'x-run': runs.getStore() ?? '',
            'x-host': url?.host ?? options.hostname ?? options.host ?? '',
          } as http.OutgoingHttpHeaders,
          host: '127.0.0.1',
          port: this.port(method),
          agent: false,
          // the refusal comes from the connection, when the library already sends the body
          ...(denied && {
            agent: undefined,
            createConnection: () =>
              Object.assign(new Socket(), {
                _write: (_chunk: unknown, _encoding: unknown, done: (error: Error) => void) =>
                  done(denied),
                _writev: null,
              }),
          }),
        },
        callback
      );

      return request;
    };
    const get = (...args: [any, any?, any?]) => {
      const request = send(...args);
      request.end();
      return request;
    };
    http.request = https.request = send as typeof http.request;
    http.get = https.get = get as typeof http.get;
    global.fetch = (async (input: any, init: any = {}) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      const method = String(init.method ?? input.method ?? 'GET').toUpperCase();
      const denied = this.denied(method);
      if (denied) {
        throw denied;
      }
      const { agent: _agent, dispatcher: _dispatcher, ...options } = init;
      const headers = new Headers(options.headers ?? input.headers ?? {});
      headers.set('x-run', runs.getStore() ?? '');
      headers.set('x-host', url.host);

      const target = `http://127.0.0.1:${this.port(method)}${url.pathname}${url.search}`;

      const answer = await this.original.fetch(target, {
        method: input.method,
        ...options,
        headers,
      });
      // Microsoft's library compares it with the address of a redirect
      Object.defineProperty(answer, 'url', { value: url.href });

      return answer;
    }) as typeof fetch;
  }

  async stop() {
    http.request = this.original.httpRequest;
    http.get = this.original.httpGet;
    https.request = this.original.httpsRequest;
    https.get = this.original.httpsGet;
    global.fetch = this.original.fetch;
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** Runs the code against the service; gives its error, if any, and the requests that it sent */
  async run(scenario: IScenario, code: () => unknown) {
    const id = String(++this.count);
    const run: IRun = { ...scenario, requests: [], cut: [] };
    this.runs.set(id, run);
    const outcome = await runs.run(id, async () => {
      try {
        return { result: await code() };
      } catch (error) {
        return { error: error as Error };
      }
    });
    const writes = run.requests.filter(({ write }) => write);

    return {
      ...(outcome as { result?: any; error?: Error }),
      reads: run.requests.filter(({ write }) => !write).map(({ key }) => key),
      writes: writes.map(({ key }) => key),
      hosts: run.requests.map(({ host }) => host),
      logins: run.requests.map(({ login }) => login),
      cut: await Promise.all(run.cut),
    };
  }

  /**
   * The outcome of the next writing request of the run; none for a request that reads before the first one that writes.
   * A later one that reads can be a redirected write, which is sent on as GET.
   */
  private next(run: IRun | undefined, method: string) {
    const writes = run?.requests.filter(({ write }) => write).length ?? 0;

    return writes || !READS.includes(method) ? run?.write?.(writes + 1) : undefined;
  }

  /** The error of a request that the host of a tenant's program refuses */
  private denied(method: string) {
    const run = this.runs.get(runs.getStore() ?? '');
    if (this.next(run, method) !== 'deny') {
      return undefined;
    }
    run!.requests.push({ key: 'denied', write: true });
    return Object.assign(
      new Error("TS-TENANT-EGRESS-DENIED: the host's egress policy refused the request"),
      { code: 'TS-TENANT-EGRESS-DENIED' }
    );
  }

  /**
   * The port of the service, or one where nothing listens if the next request of the run is to be refused; fetch() does
   * not try some ports, such as 1
   */
  private port(method: string) {
    const run = this.runs.get(runs.getStore() ?? '');
    if (this.next(run, method) === 'refuse') {
      // the attempt is counted here, as the service cannot see it
      run!.requests.push({ key: 'refused', write: true });
      return CLOSED_PORT;
    }
    return (this.server.address() as AddressInfo).port;
  }

  private handle(request: http.IncomingMessage, response: http.ServerResponse, body: string) {
    const run = this.runs.get(String(request.headers['x-run']));
    const method = request.method!;
    const write = isWrite(method, request.url!, body);
    if (!run) {
      request.socket.destroy();
      return;
    }
    const host = String(request.headers['x-host']);
    // the library of Contentful sends this ID in a header
    const type = request.headers['x-contentful-content-type'];
    const more = type ? ` ${JSON.stringify(type)}` : '';
    run.requests.push({
      key: `${method} ${request.url} ${body}${more}`,
      write,
      host,
      login: !!request.headers.authorization,
    });
    const count = run.requests.filter((entry) => entry.write === write).length;
    const outcome = (write ? run.write?.(count, host) : run.read?.(count)) ?? 200;
    const reply = write && outcome === 200 ? run.reply?.(method, request.url!, body) : undefined;
    if (reply) {
      response.writeHead(reply.status, {
        'Content-Type': 'application/json',
        Connection: 'close',
        ...run.headers,
      });
      response.end(JSON.stringify(reply.body));
      return;
    }
    if (outcome === 'gzip 307') {
      response.writeHead(307, { Connection: 'close', ...run.headers, 'Content-Encoding': 'gzip' });
      response.end();
      return;
    }
    if (outcome === 'long 307') {
      response.writeHead(307, { Connection: 'close', ...run.headers, 'Content-Length': LONG_BODY });
      // only the callback of the write gets the error of a body that was cut
      run.cut.push(
        new Promise((resolve) =>
          response.write(Buffer.alloc(LONG_BODY), (error) => resolve(!!error))
        )
      );
      response.end();
      return;
    }
    if (outcome === 'break' || outcome === 'break 307' || outcome === 'garble') {
      const part = '{"id": "1", "da';
      response.writeHead(outcome === 'break 307' ? 307 : 200, {
        Connection: 'close',
        ...run.headers,
        'Content-Type': 'application/json',
        'Content-Length': outcome === 'garble' ? part.length : 1000,
      });
      response.end(part, outcome === 'garble' ? undefined : () => request.socket.destroy());
      return;
    }
    if (outcome === 'empty' || outcome === 'length 0') {
      response.writeHead(200, {
        Connection: 'close',
        ...run.headers,
        'Content-Type': 'application/json',
        ...(outcome === 'length 0' && { 'Content-Length': 0 }),
      });
      response.end();
      return;
    }
    if (outcome === 'bare 202' || outcome === 'bare 204') {
      response.writeHead(Number(outcome.slice(5)), { Connection: 'close', ...run.headers });
      response.end();
      return;
    }
    if (typeof outcome === 'string') {
      request.socket.destroy();
      return;
    }
    if (run.errorPage !== undefined && outcome >= 400) {
      response.writeHead(outcome, {
        Connection: 'close',
        ...run.headers,
        'Content-Type': 'text/html',
      });
      response.end(run.errorPage);
      return;
    }
    const answer = run.answer?.(method, request.url!, body) ?? {};
    const xml = typeof answer === 'string';
    response.writeHead(outcome, {
      'Content-Type': xml ? 'application/xml' : 'application/json',
      Connection: 'close',
      ...run.headers,
    });
    response.end(xml ? answer : JSON.stringify(answer));
  }
}
