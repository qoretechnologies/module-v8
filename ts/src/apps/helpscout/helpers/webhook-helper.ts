import { TCustomConnOptions, TQoreAppActionFunctionContext } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { getOnlyWebhookWithUrl } from '../../../global/helpers/webhook-find';
import { HelpScoutError } from '../constants';
import { fetchHelpScoutPaginatedRecords, helpScoutApiClient } from './constants';

export type THelpScoutWebhookEvent =
  | 'convo.assigned'
  | 'convo.created'
  | 'convo.deleted'
  | 'convo.merged'
  | 'convo.moved'
  | 'convo.status'
  | 'convo.tags'
  | 'convo.customer.reply.created'
  | 'convo.agent.reply.created'
  | 'convo.note.created'
  | 'customer.created'
  | 'customer.updated'
  | 'customer.deleted'
  | 'organization.created'
  | 'organization.updated'
  | 'organization.deleted'
  | 'satisfaction.ratings';

export type THelpScoutWebhookCreateParams = {
  token: string;
  url: string;
  events: THelpScoutWebhookEvent[];
  label?: string;
  mailboxIds?: number[];
};

export type THelpScoutWebhookResponse = {
  id: number;
  url: string;
  state: 'enabled' | 'disabled';
  events: string[];
  notification: boolean;
  payloadVersion: string;
  label?: string;
  mailboxIds?: number[];
};

export const createHelpScoutWebhook = async (
  params: THelpScoutWebhookCreateParams
): Promise<{ webhookId: string }> => {
  const { token, url, events, label, mailboxIds } = params;

  const secret = generateWebhookSecret();

  const { headers } = await helpScoutApiClient<{
    headers: {
      'resource-id': string;
    };
  }>({
    token,
    path: 'webhooks',
    method: 'POST',
    getHeaderValues: true,
    body: {
      url,
      events,
      secret,
      ...(label && { label }),
      ...(mailboxIds?.length && { mailboxIds }),
    },
  });

  return { webhookId: headers['resource-id'] };
};

export const deleteHelpScoutWebhook = async (params: {
  token: string;
  webhookId: string;
}): Promise<void> => {
  const { token, webhookId } = params;

  await helpScoutApiClient({
    token,
    path: `webhooks/${webhookId}`,
    method: 'DELETE',
  });
};

/** Finds the webhook with an address, and returns what its registration returned; see getOnlyWebhookWithUrl() */
export const findHelpScoutWebhook = async (
  context: TQoreAppActionFunctionContext<TCustomConnOptions> | undefined,
  url: string
): Promise<{ webhook_id: string } | undefined> => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: HelpScoutError,
  });
  const webhooks = await fetchHelpScoutPaginatedRecords<any, THelpScoutWebhookResponse>({
    token,
    path: 'webhooks',
    object: 'webhooks',
    maxResults: Infinity,
  });
  const found = getOnlyWebhookWithUrl(webhooks, url, 'url');

  return found && { webhook_id: String(found.id) };
};

export const generateWebhookSecret = (): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let secret = '';
  for (let i = 0; i < 32; i++) {
    secret += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return secret;
};
