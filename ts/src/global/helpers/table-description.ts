/**
 * The request for what a table has, such as its columns, that a search makes before it reads more than one page
 *
 * The search can do without it, but its pages then have no order that decides between all records.  So it goes on
 * without it only if the service refuses the request for good.  A failure that can pass by itself ends the block of
 * records with an error, and the next call for the block tries again.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { Debugger } from '../../utils/Debugger';

/** The statuses below 500 of a failure that can pass by itself */
const PASSING_STATUSES = [408, 425, 429];

/** A character that a header can't have */
const NOT_ALLOWED = /[^\t\x20-\x7e\x80-\xff]/;

/**
 * Fails if a header has a value that no request can have; the error names the reason in fixed words
 */
const checkHeaders = (
  ErrorClass: new (message: string) => Error,
  headers: Record<string, string>
): void => {
  // fetch() removes white space at both ends, also line breaks
  if (Object.values(headers).some((value) => NOT_ALLOWED.test(value.trim()))) {
    throw new ErrorClass(
      'The login of the connection holds a character that is not allowed in a request'
    );
  }
};

/**
 * Sends the request, and returns the answer; undefined if the service refuses the request for good, or if the answer is
 * no JSON
 *
 * A login that no request can have ends the block of records too: the search would fail with it as well.
 *
 * QorusRequest does not give the status of an answer with an error, so it is not used here.
 *
 * @param ErrorClass the error class of the app
 * @param what what is read, for the text of an error, such as 'description of the table "orders"'
 * @param server the address of the service, without a slash at its end
 * @param path the path and the parameters, which hold no value of a caller
 */
export const requestTableDescription = async (
  ErrorClass: new (message: string) => Error,
  what: string,
  server: string,
  path: string,
  options: RequestInit & { headers: Record<string, string> }
): Promise<any> => {
  const fail = (reason: string, cause?: unknown): Error =>
    Object.assign(
      new ErrorClass(
        `The ${what} could not be read (${reason}). It is needed to read more than one page of records: try again, or use a limit within one page`
      ),
      { cause }
    );

  checkHeaders(ErrorClass, options.headers);

  let response: Response;
  let text: string;
  try {
    response = await fetch(server + path, options);
    text = await response.text();
  } catch (error) {
    // no answer, a broken connection, or a call that was stopped
    throw fail(error?.message ?? String(error), error);
  }

  if (response.status >= 500 || PASSING_STATUSES.includes(response.status)) {
    throw fail(`HTTP status ${response.status}`);
  }
  if (response.ok) {
    try {
      return JSON.parse(text);
    } catch {
      // handled below
    }
  }
  Debugger.log(`The ${what} could not be read (HTTP status ${response.status})`);
  return undefined;
};
