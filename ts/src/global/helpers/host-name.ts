// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { ConnectionOptionError } from './connection-option-error';

// host name labels: letters, digits and hyphens, not starting or ending with a hyphen, separated by dots
const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

/**
 * Returns the host name part that a connection option names, for an app whose host name is the option's value
 * followed by a fixed suffix, as "https://{{subdomain}}.zendesk.com".
 *
 * The value can be the part alone ("acme") or the complete host name ("acme.zendesk.com"), with or without
 * "https://" and a trailing "/", as TypeScriptActionInterface::processUrl() accepts it for the connection's own
 * URLs, so that every URL of a connection names the same host.
 *
 * @param option the connection option, for the error message
 * @param value the option's value
 * @param suffix the text that follows the option in the host name, as ".zendesk.com"
 * @param pattern an optional stricter pattern of the part, as a Shopify store name
 *
 * @throws ConnectionOptionError naming the option and the expected forms when the value is not a host name part,
 * which a post-auth function raises as CONNECTION-OPTION-ERROR (qore#8493)
 */
export const getHostNamePart = (
  option: string,
  value: unknown,
  suffix: string,
  pattern?: RegExp
): string => {
  let part = typeof value === 'string' ? value.trim() : '';
  part = part.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (part.length > suffix.length && part.toLowerCase().endsWith(suffix.toLowerCase())) {
    part = part.slice(0, -suffix.length);
  }
  if (!HOST_NAME.test(part) || (pattern && !pattern.test(part))) {
    throw new ConnectionOptionError(
      `connection option "${option}" has the value ${JSON.stringify(value)}, which is not a host name; enter ` +
        `the name alone (for example "mystore") or the complete host name (for example "mystore${suffix}")`,
      option
    );
  }
  return part;
};

/** Returns the "https://" URL of the host that a connection option names; see getHostNamePart() */
export const getHostNameUrl = (
  option: string,
  value: unknown,
  suffix: string,
  pattern?: RegExp
): string => `https://${getHostNamePart(option, value, suffix, pattern)}${suffix}`;
