// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { ConnectionOptionError } from '../../global/helpers/connection-option-error';
import type { IEsignatureUserInfoAccount } from './index';

// a host name with an optional port, as TypeScriptActionInterface::processUrl() accepts it for the option `base_uri`
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?$/i;

/**
 * Returns the URL of the API of an account, or nothing if the connection does not have the account or its server.
 *
 * The connection stores the accounts as DocuSign's user information gives them, where `base_uri` is a complete URL,
 * as "https://demo.docusign.net"; a host name alone is accepted as well.
 *
 * @param accounts the accounts that the connection stores in its option `accounts`
 * @param accountId the ID of the account
 *
 * @throws ConnectionOptionError the stored value is not the URL of a server or its host name: without the error, the
 * request for the account would go to the server of the default account
 */
export const getEsignatureAccountUrl = (
  accounts: IEsignatureUserInfoAccount[] | undefined,
  accountId: string | undefined
): string | undefined => {
  if (!accounts || !accountId) {
    return;
  }

  const info = accounts.find((account) => account.account_id === accountId);
  const value: unknown = info?.base_uri;

  if (!info || value === undefined || value === null) {
    return;
  }

  const host = String(value)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

  if (!host) {
    return;
  }

  if (typeof value !== 'string' || !HOST.test(host)) {
    // the value is not shown, as a URL can have a password
    throw new ConnectionOptionError(
      `connection option "accounts" has a "base_uri" for the account "${accountId}" that is not the address of a ` +
        'server; authorize the connection again',
      'accounts'
    );
  }

  return `https://${host}/restapi/v2.1/accounts/${info.account_id}`;
};
