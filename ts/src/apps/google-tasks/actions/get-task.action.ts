import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { GOOGLE_TASKS_APP_NAME, GoogleTasksError } from '../constants';
import { createGoogleTasksClient } from '../helpers/constants';
import { getGoogleTasksListAllowedValues } from '../helpers/get-list-allowed-values';
import { getGoogleTaskAllowedValues } from '../helpers/get-task-allowed-values';
import { omit } from 'lodash';
import { idText } from '../../../global/helpers/path-id';

const action = 'get_task';

const options = {
  taskList: {
    type: 'string',
    required: true,
    on_change: ['refetch'],
    allowed_values_creatable: true,
    get_allowed_values: getGoogleTasksListAllowedValues,
  },
  task: {
    type: 'string',
    required: true,
    depends_on: ['taskList'],
    get_allowed_values: getGoogleTaskAllowedValues,
  },
} satisfies TQoreOptions;

const getTask = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_TASKS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const {
      token,
      taskList: givenTaskList,
      task: givenTask,
    } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['taskList', 'task'],
      ErrorClass: GoogleTasksError,
    });
    const taskList = idText(givenTaskList, 'taskList', GoogleTasksError);
    const task = idText(givenTask, 'task', GoogleTasksError);

    const client = createGoogleTasksClient(token);

    try {
      const response = await client.tasks.get({
        tasklist: taskList,
        task,
      });

      return omit(response.data, ['kind', 'etag']);
    } catch (error) {
      throw new GoogleTasksError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'string' },
      title: { type: 'string' },
      updated: { type: 'string' },
      selfLink: { type: 'string' },
      position: { type: 'string' },
      status: { type: 'string' },
      due: { type: 'string' },
      links: {
        type: {
          type: 'list',
          element_type: {
            type: 'hash',
            fields: {
              description: { type: 'string' },
              url: { type: 'string' },
              type: { type: 'string' },
            },
          },
        },
      },
      webViewLink: { type: 'string' },
    },
  },
});

export default getTask;
