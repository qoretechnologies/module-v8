// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import type { WebApi } from 'azure-devops-node-api';
import {
  getNextHop,
  IHop,
  isSameHost,
  MAX_REDIRECTS,
} from '../../../global/helpers/redirected-write';
import {
  checkRedirectedAnswer,
  getUnconfirmedError,
  isReadMethod,
  isRedirect,
  UnconfirmedRequestError,
} from '../../../global/helpers/unconfirmed-request';

type THttpClient = WebApi['rest']['client'];
type TAnswer = Awaited<ReturnType<THttpClient['request']>>;

/** As in fetch() */
const MAX_READ_REDIRECTS = 20;

const getLocation = ({ message }: TAnswer) => message.headers.location;

/**
 * Ends the connection of an answer whose body is not needed: nothing in it, nor its end, can fail the request, and no
 * more of it is read, however long it is.  Each request has a connection of its own
 */
const discard = ({ message }: TAnswer): void => {
  message.on('error', () => undefined).destroy();
};

/** Gives the address that a request that only reads is redirected to; none if it can't be followed */
const getReadTarget = (location: string, last: URL): URL | undefined => {
  let url: URL;
  try {
    url = new URL(location, last);
  } catch {
    return undefined;
  }
  // the library does not leave https, either
  const allowed = last.protocol === 'https:' ? ['https:'] : ['http:', 'https:'];

  return allowed.includes(url.protocol) ? url : undefined;
};

/**
 * Follows the redirects of this client, whose own ones must be switched off.  The library repeats each request at any
 * host with its body, and with the login at another port of the same host.
 *
 * A request that writes is redirected only at the same host.  One that reads gets no login at another host, also if a
 * later redirect leads back.
 */
export const followRedirects = (http: THttpClient): void => {
  const send = http.request.bind(http);
  http.request = async (verb, requestUrl, data, headers) => {
    const read = isReadMethod(verb);
    const { requestOptions, userAgent } = http;
    let request = send;
    let hop: IHop = {
      url: new URL(requestUrl),
      method: verb,
      headers: new Headers(headers as Record<string, string> | undefined),
      body: data,
    };
    let answer = await send(verb, requestUrl, data, headers);
    for (let redirects = 0; isRedirect(answer.message.statusCode); ++redirects) {
      const status = answer.message.statusCode!;
      const location = getLocation(answer);
      if (read) {
        const url = location ? getReadTarget(location, hop.url) : undefined;
        if (!url || redirects === MAX_READ_REDIRECTS) {
          // the library makes an error of the status
          return answer;
        }
        if (!isSameHost(hop.url, url)) {
          // a client without the handler that adds the login
          const other: THttpClient = new (http.constructor as any)(userAgent, [], requestOptions);
          request = other.request.bind(other);
        }
        hop = { ...hop, url };
      } else {
        const next =
          redirects < MAX_REDIRECTS
            ? getNextHop({ status, headers: new Headers({ location: location ?? '' }) }, hop)
            : undefined;
        if (!next) {
          discard(answer);
          throw new UnconfirmedRequestError(status);
        }
        hop = next;
      }
      discard(answer);
      const sent: Record<string, string> = {};
      hop.headers.forEach((value, name) => {
        sent[name] = value;
      });
      try {
        answer = await request(hop.method, hop.url.href, hop.body as string, sent);
      } catch (error) {
        throw read ? error : getUnconfirmedError(error, undefined, true);
      }
      if (!read) {
        checkRedirectedAnswer(answer.message.statusCode, hop.method);
      }
    }

    return answer;
  };
};
