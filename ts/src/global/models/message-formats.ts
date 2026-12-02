// Machine values consumed by DataProviderMessageFormat. Descriptions come from the option catalogs.
interface MessageForm {
  content: string;
  subject?: string;
  eligible_when?: { option: string; equals: boolean };
  fallback?: string;
  plain_alternative?: boolean;
  selector?: string;
  selector_value?: string;
  native?: string;
  native_type?: 'list' | 'hash';
  link_preview?: string;
  link_preview_value?: boolean;
  mentions?: string;
  mentions_value?: boolean;
  limit?: number;
  unit?: string;
}

export function messageFormats(variants: Record<string, Record<string, MessageForm>>) {
  return { message_formats: variants };
}
