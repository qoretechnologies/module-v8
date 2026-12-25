import { WebflowClient, WebflowError, WebflowTimeoutError } from 'webflow-api';
import {
  getUnconfirmedError,
  isUnconfirmedStatus,
  sendWriteOnce,
  UnconfirmedRequestError,
  UNREADABLE,
} from '../../../global/helpers/unconfirmed-request';

/** Fails if the login cannot be sent: the library does not always tell that this was the reason of its error */
const checkToken = (token: string) => {
  try {
    new Headers({ Authorization: `Bearer ${token}` });
  } catch {
    throw new Error('The access token has a character that is not allowed in a request');
  }
};

export const createWebflowClient = (token: string) => {
  checkToken(token);

  return new WebflowClient({
    accessToken: token,
  });
};

/** The text of the host of a tenant's program that follows no further redirect; other errors do not tell of one */
const FOLLOWED_REDIRECT = /the server redirected|too many redirects/;

/**
 * Replaces the error of the library after a request that the service did not confirm.  The library has its own fetch(),
 * so that only its error tells what happened: it has the status, or it is about the answer, or about the connection.
 */
const getWriteError = (error: any): unknown => {
  if (error?.statusCode) {
    // fetch() does not tell if it changed the request to a GET request when it followed a redirect
    return error.rawResponse?.redirected || isUnconfirmedStatus(error.statusCode)
      ? new UnconfirmedRequestError(error.statusCode)
      : error;
  }
  // the library loses the status if it is 401, 404, 429 or 500 and the answer is not JSON
  if (error?.errors?.[0]?.path?.[0] === 'response') {
    return new UnconfirmedRequestError(undefined, UNREADABLE);
  }

  // every other error is one of the library's own checks before it sends the request
  return error instanceof WebflowError || error instanceof WebflowTimeoutError
    ? getUnconfirmedError(error, undefined, FOLLOWED_REDIRECT.test(error.message))
    : error;
};

/** Sends a request that writes: "send" passes the given request options to the library */
export const webflowWrite = <T>(
  send: (options: { maxRetries: number }) => Promise<T>
): Promise<T> =>
  sendWriteOnce(
    async () => {
      const result: any = await send({ maxRetries: 0 }).catch((error) => {
        throw getWriteError(error);
      });
      // the library gives this as the result of a request that worked, but whose answer is not JSON
      if (result?.ok === false && result.error?.reason === 'non-json') {
        throw new UnconfirmedRequestError(result.error.statusCode, UNREADABLE);
      }

      return result;
    },
    (error) => ({
      status: error?.statusCode,
      retryAfter: error?.rawResponse?.headers?.get?.('retry-after'),
    })
  );
