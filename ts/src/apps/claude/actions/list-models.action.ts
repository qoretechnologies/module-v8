import { EQoreAppActionCode, QoreAppCreator } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { CLAUDE_APP_NAME, ClaudeError } from '../constants';
import { listClaudeModels } from '../helpers/list-models';

const action = 'list_models';

const listModels = QoreAppCreator.createLocalizedAction({
  app: CLAUDE_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  api_function: async (obj, _opts, context) => {
    const { token } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      ErrorClass: ClaudeError,
    });

    try {
      return await listClaudeModels(token);
    } catch (error) {
      throw new ClaudeError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'list',
    element_type: {
      type: 'hash',
      fields: {
        type: { type: 'string' },
        id: { type: 'string' },
        display_name: { type: 'string' },
        created_at: { type: 'string' },
      },
    },
  },
});

export default listModels;
