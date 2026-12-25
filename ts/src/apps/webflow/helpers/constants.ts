import { WebflowClient } from 'webflow-api';
import { sendWriteOnce } from '../../../global/helpers/unconfirmed-request';

export const createWebflowClient = (token: string) => {
  return new WebflowClient({
    accessToken: token,
  });
};

/** Sends a request that writes: "send" passes the given request options to the library */
export const webflowWrite = <T>(
  send: (options: { maxRetries: number }) => Promise<T>
): Promise<T> =>
  sendWriteOnce(
    () => send({ maxRetries: 0 }),
    (error) => ({
      status: error?.statusCode,
      retryAfter: error?.rawResponse?.headers?.get?.('retry-after'),
    })
  );
