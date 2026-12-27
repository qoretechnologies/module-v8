import * as brevoRequest from '@getbrevo/brevo/dist/requestCompat';
import axios, { AxiosResponse } from 'axios';

/** What Brevo's library reads of an answer: the status decides if the call was done, the body is the result */
interface IBrevoAnswer {
  statusCode: number;
  statusMessage: string;
  headers: AxiosResponse['headers'];
  body: any;
}

type TBrevoCallback = (error: any, response: IBrevoAnswer | null, body: any) => void;

const toAnswer = (response: AxiosResponse): IBrevoAnswer => ({
  statusCode: response.status,
  statusMessage: response.statusText,
  headers: response.headers,
  body: response.data,
});

/**
 * Sends a request of Brevo's library and gives it the answer as a plain object.
 *
 * The library's own function (dist/requestCompat.js) makes its answer from a class that extends Node's
 * http.IncomingMessage, with a made-up socket. The http module of a tenant's program has a class of that name for the
 * answers of its own requests only, so there each call failed after the service had done it (module-v8 #404).
 *
 * The clients of this app send JSON only: a form is refused here and not sent without its fields.
 *
 * If the callback throws, as the library's does for an answer that it cannot convert, it is called again with that
 * error, so that the library's call ends with it, as with the library's own function for an answer.
 */
export const sendBrevoRequest = (
  options: brevoRequest.RequestOptions,
  callback: TBrevoCallback
): void => {
  if (options.form || options.formData) {
    callback(new Error('A form cannot be sent to Brevo'), null, null);
    return;
  }

  axios({
    method: options.method,
    url: options.url || options.uri,
    params: options.params || options.qs,
    headers: options.json
      ? { ...options.headers, 'Content-Type': 'application/json' }
      : options.headers,
    data: options.data || options.body,
    auth: options.auth,
  })
    .then(
      (response) => callback(null, toAnswer(response), response.data),
      (error) =>
        error.response
          ? callback(error, toAnswer(error.response), error.response.data)
          : callback(error, null, null)
    )
    .catch((error) => callback(error, null, null));
};

/** Puts the function in place of the library's own one, for all its clients; look at it when the library is updated */
export const useOwnBrevoRequest = (): void => {
  (brevoRequest as { default: unknown }).default = sendBrevoRequest;
};
