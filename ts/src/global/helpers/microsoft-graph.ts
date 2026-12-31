// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  Client,
  Context,
  Middleware,
  MiddlewareFactory,
  RedirectHandler,
  RetryHandler,
  RetryHandlerOptions,
} from '@microsoft/microsoft-graph-client';
import {
  checkAnswer,
  checkRedirectedAnswer,
  getUnconfirmedError,
  isReadMethod,
  isRedirect,
  UnconfirmedRequestError,
  wasNeverSent,
  WriteError,
} from './unconfirmed-request';
import { getNextHop, isSameHost } from './redirected-write';

const getMethod = ({ request, options }: Pick<Context, 'request' | 'options'>) =>
  typeof request === 'string' ? options?.method : (request as Request).method;

const SEE_OTHER = 303;

/**
 * The address that the library sends the request after a redirect to.  It gives fetch() the text of the answer and does
 * not resolve it against the address of the last request, so it is read here in the same way: by itself.
 *
 * @return nothing if the text is no whole address with "://"
 */
const getRedirectTarget = (response: Response): URL | undefined => {
  const location = response.headers.get('location');
  try {
    return location?.includes('://') ? new URL(location) : undefined;
  } catch {
    return undefined;
  }
};

/** The headers that carry a login */
const LOGIN_HEADERS = ['authorization', 'cookie', 'proxy-authorization'];

const dropLogin = ({ request, options }: Context) => {
  if (typeof request !== 'string') {
    LOGIN_HEADERS.forEach((name) => request.headers.delete(name));
  }
  const headers = options?.headers;
  if (headers instanceof Headers) {
    LOGIN_HEADERS.forEach((name) => headers.delete(name));
  } else if (Array.isArray(headers)) {
    options!.headers = headers.filter(([name]) => !LOGIN_HEADERS.includes(name.toLowerCase()));
  } else if (headers) {
    Object.keys(headers)
      .filter((name) => LOGIN_HEADERS.includes(name.toLowerCase()))
      .forEach((name) => delete (headers as Record<string, string>)[name]);
  }
};

/**
 * Sees each answer before the library follows a redirect.  The library's handler for repetitions is outside of that one
 * for redirects, and would send a request again that was already redirected.
 *
 * The library follows a redirect to another host, too, without the login but with the body.  After 303 it sends a GET
 * request to the first address and not to that of the redirect: its answer says nothing about the request that writes.
 * Such redirects end here.  The address that is checked is the one that the next request is sent to.
 *
 * A request that only reads is redirected to another host without the login, whatever form the address has.
 */
class RedirectGuard implements Middleware {
  private next?: Middleware;
  private readonly redirected = new WeakSet<Context>();
  /** the address that a request was last sent to */
  private readonly sentTo = new WeakMap<Context, URL>();

  setNext(next: Middleware) {
    this.next = next;
  }

  /** if the service answered this request, which writes, with a redirect */
  wasRedirected(context: Context) {
    return this.redirected.has(context);
  }

  /** The library gives a request without the login only if it finds another host in the text of the address */
  private checkAddress(context: Context) {
    const { request } = context;
    let url: URL;
    try {
      url = new URL(typeof request === 'string' ? request : request.url);
    } catch {
      // fetch() refuses it
      return;
    }
    const last = this.sentTo.get(context);
    if (last && !isSameHost(last, url)) {
      dropLogin(context);
    }
    if (last && typeof request === 'string') {
      context.request = url.href;
    }
    this.sentTo.set(context, url);
  }

  async execute(context: Context) {
    this.checkAddress(context);
    await this.next!.execute(context);
    const { request, response, options } = context;
    const status = response?.status;
    const method = getMethod(context);
    if (this.redirected.has(context)) {
      checkRedirectedAnswer(status, method);
    }
    if (response && isRedirect(status) && !isReadMethod(method)) {
      const last = {
        url: new URL(typeof request === 'string' ? request : request.url),
        method: method!,
        headers: new Headers(),
        body: options?.body,
      };
      const next = getRedirectTarget(response);
      const headers = new Headers({ location: next?.href ?? '' });
      if (!next || status === SEE_OTHER || !getNextHop({ status: status!, headers }, last)) {
        throw new UnconfirmedRequestError(status);
      }
      this.redirected.add(context);
    }
  }
}

/** Replaces the outcome of a writing request that the service did not confirm with the error that says so */
class UnconfirmedRequestHandler implements Middleware {
  private next?: Middleware;

  constructor(private readonly redirects: RedirectGuard) {}

  setNext(next: Middleware) {
    this.next = next;
  }

  async execute(context: Context) {
    const read = isReadMethod(getMethod(context));
    try {
      await this.next!.execute(context);
    } catch (error) {
      const redirected = this.redirects.wasRedirected(context);
      if (error instanceof WriteError || read || (!redirected && wasNeverSent(error))) {
        throw error;
      }
      throw getUnconfirmedError(error, undefined, redirected);
    }
    if (!read && context.response) {
      await checkAnswer(context.response);
    }
  }
}

/**
 * Creates the client for the Microsoft Graph API of all apps that use it.
 *
 * The library's client repeats every request after the statuses 429, 503 and 504. This one repeats a request that
 * writes only after 429, as after the others the service may have carried it out.
 */
export const createMicrosoftGraphClient = (token: string): Client => {
  const retry = new RetryHandler(
    new RetryHandlerOptions(
      undefined,
      undefined,
      (_delay, _attempt, request, options, response) =>
        response.status === 429 || isReadMethod(getMethod({ request, options }))
    )
  );
  const redirects = new RedirectGuard();
  const middleware = MiddlewareFactory.getDefaultMiddlewareChain({
    getAccessToken: () => Promise.resolve(token),
  }).flatMap((handler) =>
    handler instanceof RetryHandler
      ? [new UnconfirmedRequestHandler(redirects), retry]
      : handler instanceof RedirectHandler
        ? [handler, redirects]
        : [handler]
  );

  return Client.initWithMiddleware({ middleware });
};
