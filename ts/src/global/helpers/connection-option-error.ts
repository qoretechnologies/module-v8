// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The error of a connection option that is missing or cannot be used, as a post-auth function
 * (`set_options_post_auth`, `set_options_post_auth_code`) finds it.
 *
 * The connection raises it as `CONNECTION-OPTION-ERROR` with its message and the app's name: its `err` property,
 * which reaches Qore with the exception, tells it from a failure of the function (qore#8493).  The message names the
 * option and says what to enter, as "connection option "base_url" has the value "ftp://x", which is not ...".
 */
export class ConnectionOptionError extends Error {
  /** The Qore error code of the exception */
  readonly err = 'CONNECTION-OPTION-ERROR';

  /**
   * @param message the error, naming the option and what to enter
   * @param option the name of the connection option, if the error concerns one
   */
  constructor(
    message: string,
    readonly option?: string
  ) {
    super(message);
    this.name = 'ConnectionOptionError';
  }
}
