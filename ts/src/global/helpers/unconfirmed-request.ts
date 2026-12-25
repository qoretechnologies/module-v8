// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];

/** Error codes of a name that has no address and of a connection that could not be opened in time */
const NEVER_CONNECTED_CODES = ['UND_ERR_CONNECT_TIMEOUT'];
const CONNECT_CALLS = ['connect', 'getaddrinfo'];

/** What an unconfirmed request ended with, if its answer is broken off or is no JSON */
export const UNREADABLE = "the answer can't be read";

/** An error whose text needs no name in front of it, as the apps add their errors to a text of their own */
class WriteError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
  }

  toString() {
    return this.message;
  }
}

/**
 * A request that writes was sent, and the service did not confirm it: it answered with a server error, the connection
 * closed without an answer, or the answer cannot be read. Such a request is not sent again, as it may have been carried
 * out.
 */
export class UnconfirmedRequestError extends WriteError {
  readonly status?: number;

  constructor(status?: number, detail = status ? `HTTP status ${status}` : 'no answer') {
    super(
      `The service didn't confirm the request. It may have been carried out: check before you send it again. (${detail})`
    );
    this.name = 'UnconfirmedRequestError';
    this.status = status;
  }
}

const LOCAL_FAILURE = /^(TS-TENANT-|QORE_TENANT_DENIED_|ReferenceError$)/;

/**
 * Gives the text of an error that does not come from the connection: the host of a tenant's program refused the
 * request, or a redirect of it, or the library failed by itself.  The errors of some client libraries have such an
 * error as their cause, and others only its text.
 */
const getLocalFailure = (error: any, depth = 0): string | undefined => {
  if (!error || depth > 5) {
    return undefined;
  }
  const values = [error.name, error.code, error.message];

  return values.some((value) => LOCAL_FAILURE.test(value))
    ? error.message
    : getLocalFailure(error.cause, depth + 1);
};

/** Codes of a request that Node.js does not send, as something in it is not allowed */
const NOT_SENDABLE_CODES = /^(ERR_INVALID_|ERR_HTTP_INVALID_|ERR_UNESCAPED_)/;
/** fetch() gives these texts to an error that comes after its own checks */
const FETCH_FAILURES = ['fetch failed', 'terminated'];
/** Codes of an error that comes after a redirect, whose address can be the invalid part */
const REDIRECT_CODES = /^ERR_FR_/;

/** The error was raised before anything was sent: the request has a value that no request can have */
const failedBeforeSending = (error: any, depth = 0): boolean => {
  if (!error || depth > 5 || REDIRECT_CODES.test(error.code)) {
    return false;
  }
  if (FETCH_FAILURES.includes(error.message)) {
    return error.cause?.code === 'UND_ERR_INVALID_ARG';
  }

  return (
    NOT_SENDABLE_CODES.test(error.code) ||
    (error.name === 'TypeError' && !error.cause && !error.code) ||
    failedBeforeSending(error.cause, depth + 1)
  );
};

/**
 * The error that takes the place of an outcome that the service did not confirm.  A client library repeats no request
 * after it.  An error that was raised before anything was sent is kept.
 *
 * @param error the error of the library, if there was no answer
 * @param status the status of the answer
 */
export const getUnconfirmedError = (error: any, status?: number): Error => {
  if (!status && failedBeforeSending(error)) {
    return error;
  }
  const failure = status ? undefined : getLocalFailure(error);

  return failure
    ? Object.assign(new WriteError(failure), { name: 'TS-TENANT-REFUSED' })
    : new UnconfirmedRequestError(status);
};

/** Client libraries wrap the errors of their transport; some keep only the name, as the code of their own error */
export const isUnconfirmedRequest = (error: any): boolean =>
  [error?.name, error?.code].includes('UnconfirmedRequestError');

export const isReadMethod = (method: string | undefined): boolean =>
  READ_METHODS.includes((method || 'GET').toUpperCase());

/** The service got the request, or a part of it, and its answer does not say what became of it */
export const isUnconfirmedStatus = (status: number | undefined): boolean =>
  status === 408 || (status !== undefined && status >= 500);

/** True only if the error proves that no connection was opened, so that the service cannot have the request */
export const wasNeverSent = (error: any, depth = 0): boolean => {
  if (!error || depth > 5) {
    return false;
  }
  // one error for each address of the host
  if (Array.isArray(error.errors) && error.errors.length) {
    return error.errors.every((e: unknown) => wasNeverSent(e, depth + 1));
  }

  return (
    CONNECT_CALLS.includes(error.syscall) ||
    // the same in an error of node-fetch, which Google's library uses
    CONNECT_CALLS.includes(error.erroredSysCall) ||
    NEVER_CONNECTED_CODES.includes(error.code) ||
    wasNeverSent(error.cause, depth + 1)
  );
};

/** Codes of Node.js, and those that the errors of a tenant's program have, whose requests Qore sends */
const NO_ANSWER =
  /^(ECONN|EPIPE|ETIMEDOUT|ERR_STREAM|UND_ERR|notionhq_client_request_timeout|SOCKET-|HTTP-|SSL-)/;

/** The error comes from the connection: the request was sent, or a part of it, and no answer arrived */
const hasNoAnswer = (error: any, depth = 0): boolean =>
  !!error &&
  depth <= 5 &&
  // the network error of QorusRequest has the status 0
  (error.statusCode === 0 || NO_ANSWER.test(error.code) || hasNoAnswer(error.cause, depth + 1));

/** QorusRequest gives this name to the error of an answer whose status it does not keep */
const UNKNOWN_STATUS = 'INTERNAL-ERROR';

/** The status and the code of an error of a client library, for an error that takes its place; nothing else is kept */
export const getOutcome = (error: any): { statusCode?: number; code?: string } => {
  const statusCode = [error?.status, error?.statusCode, error?.response?.status, error?.code].find(
    (value) => typeof value === 'number'
  );
  const code =
    [error?.code, error?.cause?.code].find((value) => typeof value === 'string') ??
    (error?.name === UNKNOWN_STATUS && statusCode === undefined ? UNKNOWN_STATUS : undefined);

  return { ...(statusCode !== undefined && { statusCode }), ...(code && { code }) };
};

/** Runs the next writing step of an action; if it fails, the error also says what was done before it */
export const writeAfter = async <T>(done: string, step: () => Promise<T>): Promise<T> => {
  try {
    return await step();
  } catch (error) {
    throw new WriteError(`${done}, but the next step failed: ${error}`);
  }
};

/**
 * For an action that goes on after a write that the service refused: ends the action if the outcome of the write is
 * unknown, or if the error does not tell whether it is.
 *
 * @param done what was done before the write
 */
export const stopIfUnconfirmed = (error: any, done: string): void => {
  const { statusCode, code } = getOutcome(error);
  let reason = error;
  if (
    !isUnconfirmedRequest(error) &&
    !wasNeverSent(error) &&
    !getLocalFailure(error) &&
    code !== UNKNOWN_STATUS
  ) {
    if (statusCode ? !isUnconfirmedStatus(statusCode) : !hasNoAnswer(error)) {
      return;
    }
    reason = new UnconfirmedRequestError(statusCode);
  }
  throw new WriteError(
    `${reason.message}. Done before this request: ${done}`,
    'UnconfirmedRequestError'
  );
};

/** Fails if the answer to a request that writes does not say what became of it: libraries make a result of some */
export const checkAnswer = async (response: Response): Promise<void> => {
  if (isUnconfirmedStatus(response.status)) {
    throw new UnconfirmedRequestError(response.status);
  }
  if (response.ok && /json/i.test(response.headers.get('content-type') ?? '')) {
    try {
      const text = await response.clone().text();
      if (text) {
        JSON.parse(text);
      }
    } catch {
      throw new UnconfirmedRequestError(response.status, UNREADABLE);
    }
  }
};

/**
 * fetch() for a client library: a request that writes and that the service did not confirm ends with the error that
 * says so.  Only here it is known if a request was sent, and what the status of its answer is: an error of a library
 * can also come from its own checks, or from an answer that it cannot read.
 */
export const fetchConfirmed: typeof fetch = async (url, init) => {
  if (isReadMethod(init?.method)) {
    return fetch(url, init);
  }
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw wasNeverSent(error) ? error : getUnconfirmedError(error);
  }
  await checkAnswer(response);

  return response;
};

/** Finds the error that this file puts in the place of another one, also if a library wrapped it */
const findWriteError = (error: any, depth = 0): WriteError | undefined =>
  !error || depth > 5
    ? undefined
    : error instanceof WriteError
      ? error
      : findWriteError(error.cause, depth + 1);

const MAX_REPEATS = 2;
const MAX_DELAY_MS = 60000;

const getDelay = (retryAfter: string | null | undefined, repeat: number): number => {
  const seconds = Number(retryAfter);
  const wanted = !retryAfter
    ? 1000 * 2 ** repeat
    : Number.isNaN(seconds)
      ? new Date(retryAfter).getTime() - Date.now()
      : seconds * 1000;

  return Math.min(Math.max(wanted || 0, 0), MAX_DELAY_MS);
};

/**
 * Sends a request that writes with a library that repeats either every failed request or none.  Every other error than
 * a refusal with the status 429 is given to the caller.
 *
 * @param send sends the request once: with the repetition of the library switched off, and with an error of this file
 * if the service did not confirm it
 * @param inspect gives the status and the "retry-after" value of an error of the library
 */
export const sendWriteOnce = async <T>(
  send: () => Promise<T>,
  inspect: (error: any) => { status?: number; retryAfter?: string | null }
): Promise<T> => {
  for (let repeat = 0; ; ++repeat) {
    try {
      return await send();
    } catch (error) {
      const { status, retryAfter } = inspect(error);
      if (status === 429 && repeat < MAX_REPEATS) {
        await new Promise((resolve) => setTimeout(resolve, getDelay(retryAfter, repeat)));
        continue;
      }
      throw findWriteError(error) ?? error;
    }
  }
};
