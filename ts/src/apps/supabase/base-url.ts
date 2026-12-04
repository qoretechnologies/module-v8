// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { getHostNameUrl } from '../../global/helpers/host-name';

/**
 * Returns the URL of the Supabase host that the connection's "projectId" option names: the name alone or the complete
 * host name, with or without "https://", as the connection's own URLs accept it (see getHostNamePart())
 */
export const getSupabaseBaseUrl = (projectId: unknown): string => getHostNameUrl('projectId', projectId, '.supabase.co');
