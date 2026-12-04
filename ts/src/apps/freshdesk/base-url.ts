// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { getHostNameUrl } from '../../global/helpers/host-name';

/**
 * Returns the URL of the Freshdesk host that the connection's "subdomain" option names: the name alone or the complete
 * host name, with or without "https://", as the connection's own URLs accept it (see getHostNamePart())
 */
export const getFreshdeskBaseUrl = (subdomain: unknown): string => getHostNameUrl('subdomain', subdomain, '.freshdesk.com');
