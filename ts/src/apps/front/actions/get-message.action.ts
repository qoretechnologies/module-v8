import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { frontClient } from '../client';
import { FRONT_APP_NAME, FrontError } from '../constants';
import { formatFrontResponse } from '../helpers/format-response';
import { apiPath } from '../../../global/helpers/path-id';
import { typedId } from '../helpers/typed-id';
import { FrontMessageResponseType } from '../response-types/message';

const action = 'get_message';

const options = {
  messageId: {
    type: 'string',
    required: true,
  },
} satisfies TQoreOptions;

const responseType = FrontMessageResponseType;

const getFrontMessage = QoreAppCreator.createLocalizedAction<typeof options>({
  app: FRONT_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token, messageId } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['messageId'],
      connectionFields: ['token'],
      ErrorClass: FrontError,
    });

    try {
      const message = await frontClient.get<Record<string, any>>(
        apiPath`messages/${typedId(messageId, 'messageId')}`,
        { token }
      );

      return formatFrontResponse(message);
    } catch (error) {
      throw new FrontError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default getFrontMessage;
