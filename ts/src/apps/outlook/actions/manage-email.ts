import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { OUTLOOK_APP_NAME } from '../constants';
import { getOutlookMailFoldersAllowedValues } from '../helpers/get-email-folder-allowed-values';
import { getOutlookMessageIdAllowedValues } from '../helpers/get-message-id-allowed-values';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { apiPath, encodePathId, rawPath } from '../../../global/helpers/path-id';

const options = {
  messageId: {
    type: 'string',
    // the list has only the newest messages; an ID often comes from an earlier step
    allowed_values_creatable: true,
    get_allowed_values: getOutlookMessageIdAllowedValues,
    required: true,
  },
  action: {
    type: 'string',
    required: true,
    on_change: ['refetch'],
    get_dependent_options: (context) => {
      const action = context?.opts?.action;
      if (action === 'move') {
        return additionalOptions;
      } else {
        return {} as TQoreOptions;
      }
    },
    allowed_values: [
      { display_name: 'Delete', value: 'delete' },
      { display_name: 'Move', value: 'move' },
    ],
  },
} satisfies TQoreOptions;

const additionalOptions = {
  targetFolderId: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getOutlookMailFoldersAllowedValues,
  },
} satisfies TQoreOptions;

const response_type = {
  type: 'hash',
  fields: {
    success: { type: 'bool' },
    message: { type: 'string' },
  },
} satisfies TQoreResponseType;

const ManageOutlookEmail = QoreAppCreator.createLocalizedAction<
  typeof options & Partial<typeof additionalOptions>
>({
  action: 'manage-email',
  app: OUTLOOK_APP_NAME,
  action_code: EQoreAppActionCode.ACTION,
  api_function: async (data, _opts, context) => {
    const targetFolderId = data?.targetFolderId;

    const { action, messageId, token } = getQoreContextRequiredValues({
      context: { ...context, opts: data },
      connectionFields: ['token'],
      optionFields: ['messageId', 'action'],
    });

    // refused before any request: only the two known actions exist, and a message is moved to a folder
    if (action !== 'delete' && action !== 'move') {
      throw new Error(`Invalid action: ${action}`);
    }
    if (action === 'move' && !targetFolderId) {
      throw new Error('Missing required option targetFolderId for the action "move"');
    }

    // the ID can be any text: it is one part of the path
    const messagePath = `/me/messages/${encodePathId(messageId, 'messageId')}`;

    const client = createMicrosoftGraphClient(token!);

    try {
      if (action === 'delete') {
        await client.api(messagePath).delete();

        return {
          success: true,
          message: `Email with ID "${messageId}" has been deleted successfully`,
        };
      } else {
        await client.api(apiPath`${rawPath(messagePath)}/move`).post({
          destinationId: targetFolderId,
        });

        return {
          success: true,
          message: `Email with ID "${messageId}" has been moved successfully to the specified folder`,
        };
      }
    } catch (error) {
      throw new Error(`Failed to ${action} Outlook email: ${error.message}`);
    }
  },
  options,
  response_type,
});

export default ManageOutlookEmail;
