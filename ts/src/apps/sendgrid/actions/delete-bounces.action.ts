import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { SENDGRID_APP_NAME, SendGridError } from '../constants';
import { createSendGridClient } from '../helpers/constants';
import { getSendGridBounceAllowedValues } from '../helpers/get-bounce-allowed-values';
import { idText } from '../../../global/helpers/path-id';

const action = 'delete_bounces';

const options = {
  deleteAll: {
    type: 'bool',
    required: false,
    default_value: false,
  },
  emails: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getSendGridBounceAllowedValues,
  },
} satisfies TQoreOptions;

const responseType = {
  type: 'hash',
  fields: {
    success: { type: 'bool' },
    deletedEmails: {
      type: {
        type: 'list',
        element_type: 'string',
      },
    },
    deleteAll: { type: 'bool' },
  },
} satisfies TQoreResponseType;

const deleteSendGridBounces = QoreAppCreator.createLocalizedAction<typeof options>({
  app: SENDGRID_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      ErrorClass: SendGridError,
    });

    const client = createSendGridClient(token);

    const { deleteAll, emails } = obj || {};

    if (deleteAll && emails?.length) {
      throw new SendGridError('The options deleteAll and emails exclude each other');
    }

    if (!deleteAll && (!emails || emails.length === 0)) {
      throw new SendGridError(
        'Either deleteAll must be true or at least one email must be provided'
      );
    }

    const addresses = (emails || []).map((email) => idText(email, 'emails', SendGridError));

    try {
      const requestBody: { delete_all?: boolean; emails?: string[] } = {};

      if (deleteAll) {
        requestBody.delete_all = true;
      } else {
        requestBody.delete_all = false;
        requestBody.emails = addresses;
      }

      await client.request({
        url: '/v3/suppression/bounces',
        method: 'DELETE',
        body: requestBody,
      });

      return {
        success: true,
        deletedEmails: addresses,
        deleteAll: deleteAll || false,
      };
    } catch (error) {
      throw new SendGridError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default deleteSendGridBounces;
