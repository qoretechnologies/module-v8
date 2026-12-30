import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseBaseUrl } from '../base-url';

export const createSupabaseClient = (options: {
  projectId: string;
  token: string;
}): SupabaseClient => {
  const { projectId, token } = options;

  const supabaseUrl = getSupabaseBaseUrl(projectId);
  return createClient(supabaseUrl, token);
};

export type TSupabaseTablesResponse = {
  data: {
    definitions: Record<
      string,
      {
        description: string;
        required: string[];
        properties: Record<
          string,
          {
            type?: string;
            format?: string;
            description?: string;
            default?: any;
            enum?: unknown[];
            items?: {
              type?: string;
            };
          }
        >;
      }
    >;
    paths?: Record<string, unknown>;
  };
};
