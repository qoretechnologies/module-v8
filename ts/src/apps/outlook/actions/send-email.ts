import { messageFormats } from '../../../global/models/message-formats';
import { Client } from '@microsoft/microsoft-graph-client';
import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreFile,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { buildOutlookAlternativeMessage } from '../helpers/build-alternative-message';
import { OUTLOOK_APP_NAME } from '../constants';
import {
  getOutlookRecipientsAllowedValues,
  IOutlookRecipient,
  mapOutlookRecipientToAddress,
} from '../helpers/get-recepient-allowed-values';

const options = {
  toRecipients: {
    required: true,
    element_allowed_values_creatable: true,
    get_element_allowed_values: getOutlookRecipientsAllowedValues,
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          address: {
            type: 'string',
            required: true,
          },
          name: {
            type: 'string',
            required: false,
          },
        },
      },
    },
  },
  ccRecipients: {
    required: false,
    element_allowed_values_creatable: true,
    get_element_allowed_values: getOutlookRecipientsAllowedValues,
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          address: {
            type: 'string',
            required: true,
          },
          name: {
            type: 'string',
            required: false,
          },
        },
      },
    },
  },
  bccRecipients: {
    required: false,
    element_allowed_values_creatable: true,
    get_element_allowed_values: getOutlookRecipientsAllowedValues,
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          address: {
            type: 'string',
            required: true,
          },
          name: {
            type: 'string',
            required: false,
          },
        },
      },
    },
  },
  subject: {
    metadata: { message_role: 'subject' },
    type: 'string',
    required: true,
  },
  body: {
    metadata: { message_role: 'text' },
    type: 'string',
    required: true,
  },
  alternativeBody: {
    metadata: { message_role: 'text' },
    type: 'string',
    required: false,
  },
  bodyContentType: {
    metadata: { message_role: 'selector' },
    type: 'string',
    required: false,
    default_value: 'Text',
    allowed_values: [
      { display_name: 'Plain Text', value: 'Text' },
      { display_name: 'HTML', value: 'HTML' },
    ],
  },
  saveToSentItems: {
    metadata: { message_role: 'eligibility' },
    type: 'bool',
    required: false,
    default_value: true,
  },
  attachments: {
    type: {
      type: 'list',
      element_type: 'file',
    },
  },
} satisfies TQoreOptions;

const response_type = {
  type: 'hash',
  fields: {
    success: { type: 'bool' },
    message: { type: 'string' },
  },
} satisfies TQoreResponseType;

const SendOutlookEmail = QoreAppCreator.createLocalizedAction<typeof options>({
  action: 'send-email',
  app: OUTLOOK_APP_NAME,
  action_code: EQoreAppActionCode.ACTION,
  ...messageFormats({
    default: {
      plain: {
        content: 'body',
        selector: 'bodyContentType',
        selector_value: 'Text',
        subject: 'subject',
        plain_alternative: false,
      },
      html: {
        content: 'body',
        selector: 'bodyContentType',
        selector_value: 'HTML',
        subject: 'subject',
        plain_alternative: false,
      },
      html_with_plain: {
        content: 'body',
        selector: 'bodyContentType',
        selector_value: 'HTML',
        subject: 'subject',
        fallback: 'alternativeBody',
        plain_alternative: true,
        eligible_when: { option: 'saveToSentItems', equals: true },
      },
    },
  }),
  api_function: async (data, _opts, context) => {
    const token = context?.conn_opts?.token;
    const toRecipients = (data?.toRecipients || []) as IOutlookRecipient[];
    const ccRecipients = (data?.ccRecipients || []) as IOutlookRecipient[];
    const bccRecipients = (data?.bccRecipients || []) as IOutlookRecipient[];
    const subject = data?.subject;
    const body = data?.body;
    const bodyContentType = data?.bodyContentType || 'Text';
    const alternativeBody = data?.alternativeBody;
    const saveToSentItems = data?.saveToSentItems !== false;
    const attachments = (data?.attachments || []) as TQoreFile[];

    const missingValues: string[] = [];

    if (!token) missingValues.push('token');
    if (!toRecipients.length) missingValues.push('toRecipients');
    if (!subject) missingValues.push('subject');
    if (!body) missingValues.push('body');

    if (missingValues.length) {
      throw new Error(
        `All of the following ${missingValues.join(', ')} are required to send Outlook email`
      );
    }

    const client = Client.initWithMiddleware({
      authProvider: {
        getAccessToken: () => Promise.resolve(token!),
      },
    });

    try {
      const request = client.api('/me/sendMail');
      if (alternativeBody != null) {
        if (!saveToSentItems) {
          throw new Error('Sending both body alternatives requires saveToSentItems=true');
        }
        if (
          typeof alternativeBody !== 'string' ||
          !alternativeBody ||
          typeof body !== 'string' ||
          (bodyContentType !== 'Text' && bodyContentType !== 'HTML')
        ) {
          throw new Error(
            'Both Outlook body alternatives must be non-empty strings with a Text or HTML bodyContentType'
          );
        }
        const mime = await buildOutlookAlternativeMessage({
          subject: subject!,
          text: bodyContentType === 'Text' ? body : alternativeBody,
          html: bodyContentType === 'HTML' ? body : alternativeBody,
          to: toRecipients,
          cc: ccRecipients,
          bcc: bccRecipients,
          attachments,
        });
        await request.header('Content-Type', 'text/plain').post(mime);
      } else {
        const processedAttachments = attachments.map((attachment) => {
          return {
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: attachment.name,
            contentType: attachment.mime_type,
            contentBytes: attachment.content,
          };
        });

        const emailMessage = {
          message: {
            subject,
            body: {
              contentType: bodyContentType,
              content: body,
            },
            toRecipients: toRecipients!.map(mapOutlookRecipientToAddress),
            ccRecipients: ccRecipients.map(mapOutlookRecipientToAddress),
            bccRecipients: bccRecipients.map(mapOutlookRecipientToAddress),
            attachments: processedAttachments,
          },
          saveToSentItems,
        };
        await request.post(emailMessage);
      }

      return {
        success: true,
        message: `Email with subject "${subject}" was accepted for processing`,
      };
    } catch (error) {
      throw new Error(`Failed to send Outlook email: ${error.message}`);
    }
  },
  options,
  response_type,
});

export default SendOutlookEmail;
