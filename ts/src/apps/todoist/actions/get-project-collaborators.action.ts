import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { apiPath } from '../../../global/helpers/path-id';
import { TODOIST_APP_NAME, TodoistError } from '../constants';
import { todoistApiClient } from '../helpers/constants';
import { getTodoistProjectAllowedValues } from '../helpers/get-project-allowed-values';
import { typedId } from '../helpers/typed-id';

const action = 'get_project_collaborators';

const options = {
  project_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getTodoistProjectAllowedValues,
  },
  cursor: {
    type: 'string',
    required: false,
  },
  limit: {
    type: 'integer',
    required: false,
  },
} satisfies TQoreOptions;

const getProjectCollaborators = QoreAppCreator.createLocalizedAction<typeof options>({
  app: TODOIST_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, project_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['project_id'],
      ErrorClass: TodoistError,
    });

    const checkedProjectId = typedId(project_id, 'project_id');
    const { cursor, limit = 50 } = obj || {};

    try {
      const response = await todoistApiClient<{
        results: Record<string, any>[];
        next_cursor?: string;
      }>({
        path: apiPath`projects/${checkedProjectId}/collaborators`,
        method: 'GET',
        params: {
          limit,
          ...(cursor && { cursor }),
        },
        token,
      });

      return {
        collaborators: response.results,
        next_cursor: response.next_cursor || null,
      };
    } catch (error) {
      throw new TodoistError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      next_cursor: { type: 'string' },
      collaborators: {
        type: {
          type: 'list',
          element_type: {
            type: 'hash',
            fields: {
              id: { type: 'string' },
              name: { type: 'string' },
              email: { type: 'string' },
            },
          },
        },
      },
    },
  },
});

export default getProjectCollaborators;
