import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { HELPSCOUT_APP_NAME, HelpScoutError } from '../constants';
import { fetchHelpScoutPaginatedRecords } from '../helpers/constants';
import { getHelpScoutMailboxAllowedValues } from '../helpers/get-mailbox-allowed-values';
import { optionalTypedId } from '../helpers/typed-id';
import { createHelpScoutWebhook, deleteHelpScoutWebhook } from '../helpers/webhook-helper';
import { HelpScoutConversationResponseType } from '../response-types/conversation';

const trigger = 'assigned_conversation';

const options = {
  mailboxId: {
    type: 'integer',
    required: false,
    get_allowed_values: getHelpScoutMailboxAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const HelpScoutAssignedConversation = QoreAppCreator.createLocalizedTrigger<typeof options>({
  action: trigger,
  app: HELPSCOUT_APP_NAME,
  action_code: EQoreAppActionCode.EVENT,
  options,
  webhook_method: 'POST',
  webhook_register: async (context, url) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: HelpScoutError,
    });

    const mailboxId = optionalTypedId(context?.opts?.mailboxId, 'mailboxId');

    const { webhookId } = await createHelpScoutWebhook({
      token,
      url,
      events: ['convo.assigned'],
      label: `Qorus Assigned Conversation Webhook`,
      ...(mailboxId !== undefined && { mailboxIds: [mailboxId] }),
    });

    return { webhook_id: webhookId };
  },
  webhook_deregister: async (context, _url, regInfo) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: HelpScoutError,
    });

    const webhookId = regInfo?.webhook_id;

    if (!webhookId) {
      throw new HelpScoutError('Webhook ID is required for deregistration.');
    }

    await deleteHelpScoutWebhook({
      token,
      webhookId,
    });
  },
  get_example_event_data: async (context) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: HelpScoutError,
    });

    optionalTypedId(context?.opts?.mailboxId, 'mailboxId');

    const conversations = await fetchHelpScoutPaginatedRecords({
      token,
      path: 'conversations',
      object: 'conversations',
      maxResults: 1,
      limit: 1,
    });

    return conversations[0] || {};
  },
  event_info: {
    desc: 'Assigned Conversation data',
    type: HelpScoutConversationResponseType,
  },
});

export default HelpScoutAssignedConversation;
