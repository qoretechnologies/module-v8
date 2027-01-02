import { withWebhookFind } from '../../../global/helpers/webhook-find';
import { findHelpScoutWebhook } from '../helpers/webhook-helper';
import assignedConversation from './assigned-conversation.trigger';
import newConversation from './new-conversation.trigger';
import newCustomer from './new-customer.trigger';
import newOrganization from './new-organization.trigger';
import updatedCustomer from './updated-customer.trigger';

export const HelpScoutNewCustomer = withWebhookFind(newCustomer, findHelpScoutWebhook);
export const HelpScoutUpdatedCustomer = withWebhookFind(updatedCustomer, findHelpScoutWebhook);
export const HelpScoutNewOrganization = withWebhookFind(newOrganization, findHelpScoutWebhook);
export const HelpScoutNewConversation = withWebhookFind(newConversation, findHelpScoutWebhook);
export const HelpScoutAssignedConversation = withWebhookFind(
  assignedConversation,
  findHelpScoutWebhook
);
