import { tasks_v1 } from '@googleapis/tasks';
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_LIST_LIMIT } from '../../../global/constants';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { listItemsForTrigger } from '../../../global/helpers/list-for-trigger';
import { GOOGLE_TASKS_APP_NAME, GoogleTasksError } from '../constants';
import { createGoogleTasksClient, GOOGLE_TASKS_MAX_PAGE_SIZE } from '../helpers/constants';
import { getGoogleTasksListAllowedValues } from '../helpers/get-list-allowed-values';
import { idText } from '../../../global/helpers/path-id';

const action = 'new_task';

const options = {
  taskList: {
    type: 'string',
    required: true,
    on_change: ['refetch'],
    allowed_values_creatable: true,
    get_allowed_values: getGoogleTasksListAllowedValues,
  },
  includeAssigned: {
    type: 'bool',
    required: false,
  },
} satisfies TQoreOptions;

const NewTask = QoreAppCreator.createLocalizedTrigger({
  app: GOOGLE_TASKS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const { token, taskList: givenTaskList } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['taskList'],
      ErrorClass: GoogleTasksError,
    });
    const taskList = idText(givenTaskList, 'taskList', GoogleTasksError);

    const includeAssigned = context?.opts?.includeAssigned || false;

    const getItems = () => {
      return fetchTasks({
        token,
        taskList,
        includeAssigned,
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: `google_tasks_${action}`,
      uniqueField: 'id',
      getItems,
      update,
      should_stop,
      listLimit: DEFAULT_TRIGGER_LIST_LIMIT,
      // all pages are read; before, only the first one was
      listVersion: 2,
    });
  },
  get_example_event_data: async (context) => {
    const { token, taskList: givenTaskList } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      optionFields: ['taskList'],
      ErrorClass: GoogleTasksError,
    });
    const taskList = idText(givenTaskList, 'taskList', GoogleTasksError);

    const includeAssigned = context?.opts?.includeAssigned || false;

    const tasks = await fetchTasks({
      token,
      taskList,
      includeAssigned,
      limit: 1,
    });

    return tasks?.length ? tasks[0] : null;
  },
  event_info: {
    desc: 'Google Tasks New Task Trigger Event Info',
    type: {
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
  },
});

/**
 * Lists the tasks of a list, up to the limit.
 *
 * Google Tasks cannot list the newest tasks first and does not say when a task was created, so a new task can be on
 * any page.
 */
const fetchTasks = async (options: {
  token: string;
  taskList: string;
  includeAssigned: boolean;
  limit?: number;
}): Promise<tasks_v1.Schema$Task[]> => {
  const { token, taskList, includeAssigned, limit = DEFAULT_TRIGGER_LIST_LIMIT } = options;

  try {
    const client = createGoogleTasksClient(token);

    return await listItemsForTrigger(async (pageToken) => {
      const { data } = await client.tasks.list({
        tasklist: taskList,
        maxResults: Math.min(limit, GOOGLE_TASKS_MAX_PAGE_SIZE),
        showCompleted: true,
        showAssigned: includeAssigned,
        ...(pageToken && { pageToken }),
      });

      return { items: data.items, next: data.nextPageToken };
    }, limit);
  } catch (error) {
    throw new GoogleTasksError(`Failed to fetch tasks: ${error.message || error}`);
  }
};

export default NewTask;
