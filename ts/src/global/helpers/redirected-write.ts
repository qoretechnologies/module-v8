// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  checkAnswer,
  checkRedirectedAnswer,
  getUnconfirmedError,
  isReadMethod,
  isRedirect,
  isUnconfirmedStatus,
  UnconfirmedRequestError,
  wasNeverSent,
} from './unconfirmed-request';

export const MAX_REDIRECTS = 5;

/** What a request for the address of a redirect consists of; the rest of it is the same as in the first request */
export interface IHop {
  url: URL;
  method: string;
  headers: Headers;
  body: unknown;
}

interface IAnswer {
  status: number;
  headers: { get: (name: string) => string | null };
}

/** The headers that describe a body, as in the standard of fetch() */
const BODY_HEADERS = [
  'content-encoding',
  'content-language',
  'content-length',
  'content-location',
  'content-type',
];

/** The same scheme, name and port; or a change from http to https, each with its default port */
export const isSameHost = (from: URL, to: URL): boolean =>
  !to.username &&
  !to.password &&
  (to.origin === from.origin ||
    (from.protocol === 'http:' &&
      to.protocol === 'https:' &&
      to.hostname === from.hostname &&
      !from.port &&
      !to.port));

const isStream = (body: any): boolean =>
  !!body &&
  typeof body === 'object' &&
  (typeof body.pipe === 'function' ||
    typeof body.getReader === 'function' ||
    typeof body[Symbol.asyncIterator] === 'function');

/**
 * Gives the request that follows a redirect, with the method and the body as in the standard of fetch().
 *
 * @return nothing if the redirect is not followed: it has no valid address, it leads to another host, which must get
 * neither the login nor the body, or the body is a stream that was already sent
 */
export const getNextHop = ({ status, headers }: IAnswer, last: IHop): IHop | undefined => {
  const location = headers.get('location');
  let url: URL;
  try {
    url = new URL(location ?? '', last.url);
  } catch {
    return undefined;
  }
  if (!location || !isSameHost(last.url, url)) {
    return undefined;
  }
  const method = last.method.toUpperCase();
  if (
    (status === 303 && !isReadMethod(method)) ||
    ([301, 302].includes(status) && method === 'POST')
  ) {
    const rest = new Headers(last.headers);
    BODY_HEADERS.forEach((name) => rest.delete(name));

    return { url, method: 'GET', headers: rest, body: undefined };
  }

  return isStream(last.body) ? undefined : { ...last, url };
};

/**
 * Sends a request that writes and follows redirects at the same host.  The libraries do not tell if an error came
 * after a redirect, that is, if the service had the request: here it is known, as each request is sent by itself.
 *
 * An error after the first answer always says that the request may have been carried out, as does a redirect that is
 * not followed.  The caller's time limit must be one for all requests.
 *
 * @param first the first request
 * @param send sends one request and follows no redirect
 */
export const sendAndFollow = async <T extends IAnswer>(
  first: IHop,
  send: (hop: IHop) => Promise<T>
): Promise<T> => {
  let hop = first;
  for (let redirects = 0; ; ++redirects) {
    let answer: T;
    try {
      answer = await send(hop);
    } catch (error) {
      if (!redirects && wasNeverSent(error)) {
        throw error;
      }
      throw getUnconfirmedError(error, undefined, redirects > 0);
    }
    const { status } = answer;
    if (isRedirect(status) && redirects < MAX_REDIRECTS) {
      const next = getNextHop(answer, hop);
      if (next) {
        hop = next;
        continue;
      }
    }
    if (isUnconfirmedStatus(status)) {
      throw new UnconfirmedRequestError(status);
    }
    if (redirects) {
      checkRedirectedAnswer(status, hop.method);
    }

    return answer;
  }
};

const fetchChecked = async (
  url: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
  onlyJson: boolean,
  allowEmptyOk = false
): Promise<Response> => {
  const request = url instanceof Request ? url : undefined;
  if (isReadMethod(init?.method ?? request?.method)) {
    return fetch(url, init);
  }
  if (request) {
    throw new TypeError(
      'a request that writes needs its address and options, not a Request object'
    );
  }
  const first = {
    url: new URL(url as string | URL),
    method: init!.method!,
    headers: new Headers(init!.headers),
    body: init!.body,
  };
  const response = await sendAndFollow(first, async ({ url: target, method, headers, body }) => {
    const answer = await fetch(target.href, {
      ...init,
      method,
      headers,
      body: body as BodyInit,
      redirect: 'manual',
    });
    if (isRedirect(answer.status)) {
      // frees the connection
      await answer.body?.cancel();
    }

    return answer;
  });
  await checkAnswer(response, onlyJson, allowEmptyOk);

  return response;
};

/**
 * fetch() for a client library: a request that writes and that the service did not confirm ends with the error that
 * says so.  Only here it is known if a request was sent, and what the status of its answer is: an error of a library
 * can also come from its own checks, or from an answer that it cannot read.
 *
 * A Request object that writes is refused: its body could be sent only once.
 */
export const fetchConfirmed: typeof fetch = (url, init) => fetchChecked(url, init, false);

/**
 * fetchConfirmed() for endpoints whose successful creation answer may have no body even with Content-Type: application/json
 * (e.g. HTTP 201 with Location header). Non-empty invalid JSON bodies are still rejected.
 */
export const fetchConfirmedAllowEmpty: typeof fetch = (url, init) =>
  fetchChecked(url, init, false, true);

/**
 * fetchConfirmed() for the library of a service whose every success is JSON or has the status 204.  Any other text,
 * such as the page of a proxy, does not confirm a request that writes, whatever its type: a library makes a result of
 * it, or an error that does not say that the request may have been carried out.
 *
 * Not for a service that answers such a request with the status 200 and no body, which is an error here, and not for an
 * answer that arrives as a stream of events: it would be read to its end first.
 */
export const fetchConfirmedJson: typeof fetch = (url, init) => fetchChecked(url, init, true);
