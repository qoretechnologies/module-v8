import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { pollCreatedItemsForTrigger } from '../../../global/helpers/event-triggers';
import { listItemsForTrigger } from '../../../global/helpers/list-for-trigger';
import { TODOIST_APP_NAME, TodoistError } from '../constants';
import {
  TODOIST_MAX_COMPLETED_PERIOD_MS,
  TODOIST_MAX_PAGE_SIZE,
  todoistApiClient,
} from '../helpers/constants';
import { getTodoistProjectAllowedValues } from '../helpers/get-project-allowed-values';
import { getTodoistSectionAllowedValues } from '../helpers/get-section-allowed-values';
import { typedId } from '../helpers/typed-id';

const action = 'new_completed_task';

const options = {
  project_id: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getTodoistProjectAllowedValues,
  },
  section_id: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getTodoistSectionAllowedValues,
  },
  query: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    desc: 'The filter query to use, see [documentation](https://www.todoist.com/help/articles/introduction-to-filters-V98wIH) for more details',
    allowed_values: [
      {
        value: 'no date & no deadline',
        display_name: 'No Date & No Deadline',
        short_desc: 'See all tasks that do not have a date or deadline',
      },
      {
        value: 'assigned to: me',
        display_name: 'Assigned to Me',
        short_desc: 'See all tasks assigned to you',
      },
    ],
  },
} satisfies TQoreOptions;

const NewCompletedTask = QoreAppCreator.createLocalizedTrigger({
  app: TODOIST_APP_NAME,
  action,
  action_code: EQoreAppActionCode.EVENT,
  options,
  event_function: async (context, update, should_stop) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: TodoistError,
    });

    const { project_id, section_id, query } = context.opts || {};
    const checkedProjectId = project_id ? typedId(project_id, 'project_id') : undefined;
    const checkedSectionId = section_id ? typedId(section_id, 'section_id') : undefined;

    let lastPollTime = new Date().toISOString();

    const updateLastPollTime = (lastPoll: Date) => {
      // a trigger that was stopped for longer than Todoist lists asks for the longest period
      const earliest = Date.now() - TODOIST_MAX_COMPLETED_PERIOD_MS;
      lastPollTime = new Date(Math.max(lastPoll.getTime(), earliest)).toISOString();
    };

    const getItems = () => {
      return fetchLatestTasks({
        token,
        since: lastPollTime,
        ...(checkedProjectId && { project_id: checkedProjectId }),
        ...(checkedSectionId && { section_id: checkedSectionId }),
        ...(query && { query }),
      });
    };

    await pollCreatedItemsForTrigger({
      trigger_name: `todoist_${action}`,
      // all tasks completed since the last poll are read
      listLimit: Infinity,
      uniqueField: 'id',
      updateLastPollTime,
      getItems,
      update,
      should_stop,
    });
  },
  get_example_event_data: async (context) => {
    const { token } = getQoreContextRequiredValues({
      context,
      connectionFields: ['token'],
      ErrorClass: TodoistError,
    });

    const since = new Date(new Date().setMonth(new Date().getMonth() - 1)).toISOString();
    const until = new Date().toISOString();

    const { project_id, section_id, query } = context.opts || {};
    const checkedProjectId = project_id ? typedId(project_id, 'project_id') : undefined;
    const checkedSectionId = section_id ? typedId(section_id, 'section_id') : undefined;

    const tasks = await fetchLatestTasks({
      token,
      since,
      until,
      ...(checkedProjectId && { project_id: checkedProjectId }),
      ...(checkedSectionId && { section_id: checkedSectionId }),
      ...(query && { query }),
      limit: 1,
    });

    return tasks?.length ? tasks[0] : null;
  },
  event_info: {
    desc: 'Todoist New Task Trigger Event Info',
    type: {
      type: 'hash',
    },
  },
});

const fetchLatestTasks = async (options: {
  token: string;
  since: string;
  until?: string;
  project_id?: string;
  section_id?: string;
  query?: string;
  limit?: number;
}): Promise<Record<string, any>[]> => {
  const { token, project_id, since, until = new Date().toISOString(), section_id, query } = options;
  // all tasks of the time are listed
  const { limit = Infinity } = options;

  try {
    return await listItemsForTrigger(async (cursor) => {
      const { items, next_cursor } = await todoistApiClient<{
        // not `results`, as in Todoist's other lists
        items?: Record<string, any>[];
        next_cursor?: string | null;
      }>({
        token,
        path: 'tasks/completed/by_completion_date',
        params: {
          ...(project_id && { project_id }),
          ...(section_id && { section_id }),
          ...(query && { filter_query: query }),
          limit: Math.min(limit, TODOIST_MAX_PAGE_SIZE).toString(),
          since,
          until,
          ...(cursor && { cursor }),
        },
      });

      return { items, next: next_cursor };
    }, limit);
  } catch (error) {
    throw new TodoistError(`Failed to fetch latest tasks: ${error.message || error}`);
  }
};

export default NewCompletedTask;
