import Anthropic from '@anthropic-ai/sdk';
import { fetchConfirmed } from '../../../global/helpers/unconfirmed-request';

export const createClaudeClient = (apiKey: string) => {
  const client = new Anthropic({
    apiKey,
    fetch: fetchConfirmed,
  });

  return client;
};
