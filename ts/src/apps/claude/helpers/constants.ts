import Anthropic from '@anthropic-ai/sdk';
import { fetchConfirmedJson } from '../../../global/helpers/redirected-write';

export const createClaudeClient = (apiKey: string) => {
  const client = new Anthropic({
    apiKey,
    fetch: fetchConfirmedJson,
  });

  return client;
};
