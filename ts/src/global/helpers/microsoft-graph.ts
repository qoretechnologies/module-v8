// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  Client,
  Context,
  Middleware,
  MiddlewareFactory,
  RetryHandler,
  RetryHandlerOptions,
} from '@microsoft/microsoft-graph-client';
import {
  getUnconfirmedError,
  isReadMethod,
  isUnconfirmedStatus,
  UnconfirmedRequestError,
  wasNeverSent,
} from './unconfirmed-request';

const getMethod = ({ request, options }: Pick<Context, 'request' | 'options'>) =>
  typeof request === 'string' ? options?.method : (request as Request).method;

/** Replaces the outcome of a writing request that the service did not confirm with the error that says so */
class UnconfirmedRequestHandler implements Middleware {
  private next?: Middleware;

  setNext(next: Middleware) {
    this.next = next;
  }

  async execute(context: Context) {
    const read = isReadMethod(getMethod(context));
    try {
      await this.next!.execute(context);
    } catch (error) {
      if (read || wasNeverSent(error)) {
        throw error;
      }
      throw getUnconfirmedError(error);
    }
    const status = context.response?.status;
    if (!read && isUnconfirmedStatus(status)) {
      throw new UnconfirmedRequestError(status);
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
  const middleware = MiddlewareFactory.getDefaultMiddlewareChain({
    getAccessToken: () => Promise.resolve(token),
  }).flatMap((handler) =>
    handler instanceof RetryHandler ? [new UnconfirmedRequestHandler(), retry] : [handler]
  );

  return Client.initWithMiddleware({ middleware });
};
