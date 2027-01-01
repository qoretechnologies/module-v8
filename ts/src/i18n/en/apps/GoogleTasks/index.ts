/* eslint-disable max-len */
const GoogleTasksAppEn = {
  displayName: 'Google Tasks',
  groups: ['Project & Task Management', 'Google Workspace Suite'],
  shortDesc: 'Connect to Google Tasks API to manage your task lists and tasks efficiently.',
  longDesc:
    'The Google Tasks integration provides comprehensive actions and triggers to interact with the Google Tasks API. Manage task lists, create and update tasks, set due dates, and organize your productivity workflow with seamless automation capabilities.',
  triggers: {
    new_task: {
      displayName: 'New task',
      shortDesc: 'Triggers when a new task is created in Google Tasks',
      longDesc:
        'Monitors your Google Tasks lists and triggers when a new task is added to the specified task list. If there are more than 1,000 in total, this trigger can miss some of them.',
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list to monitor for new tasks',
          longDesc:
            'Select the Google Tasks list that you want to monitor for newly created tasks. The list of choices has at most the first 1000 task lists; for another one, type its ID.',
        },
        includeAssigned: {
          displayName: 'Include assigned tasks',
          shortDesc: 'Whether to include tasks assigned to others',
          longDesc:
            'Enable this option to include tasks that have been assigned to other people in the trigger results.',
        },
      },
    },
    new_completed_task: {
      displayName: 'New completed task',
      shortDesc: 'Triggers when a task is marked as completed',
      longDesc:
        'Monitors your Google Tasks lists and triggers when any task in the specified list is marked as completed.',
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list to monitor for completed tasks',
          longDesc:
            'Select the Google Tasks list that you want to monitor for newly completed tasks. The list of choices has at most the first 1000 task lists; for another one, type its ID.',
        },
        includeAssigned: {
          displayName: 'Include assigned tasks',
          shortDesc: 'Whether to include tasks assigned to others',
          longDesc:
            'Enable this option to include tasks that have been assigned to other people in the trigger results.',
        },
      },
    },
  },
  actions: {
    create_task_list: {
      displayName: 'Create task list',
      shortDesc: 'Create a new task list in Google Tasks',
      longDesc: 'Creates a new task list in your Google Tasks account with the specified title.',
      groups: ['Task Lists'],
      options: {
        title: {
          displayName: 'Title',
          shortDesc: 'The title of the new task list',
          longDesc:
            'Enter the name/title for the new task list that will be created in Google Tasks.',
        },
      },
    },
    delete_task_list: {
      displayName: 'Delete task list',
      shortDesc: 'Delete a task list from Google Tasks',
      longDesc:
        'Permanently deletes the specified task list and all tasks within it from your Google Tasks account.',
      groups: ['Task Lists'],
      options: {
        id: {
          displayName: 'Task list',
          shortDesc: 'The task list to delete',
          longDesc:
            'Select the task list that you want to permanently delete from Google Tasks. The list of choices has at most the first 1000 task lists; for another one, type its ID. Check it: a wrong ID can hit another task list.',
        },
      },
    },
    list_tasks_lists: {
      displayName: 'List task lists',
      shortDesc: 'Get all task lists from Google Tasks',
      longDesc:
        'Retrieves a list of all task lists in your Google Tasks account with optional pagination.',
      groups: ['Task Lists'],
      options: {
        maxResults: {
          displayName: 'Max results',
          shortDesc: 'Maximum number of task lists to return',
          longDesc:
            'Specify the maximum number of task lists to return in the response. Default is 10.',
        },
        nextPageToken: {
          displayName: 'Next page token',
          shortDesc: 'Token for pagination',
          longDesc:
            'Provide the next page token from a previous request to get the next page of results.',
        },
      },
    },
    update_task_list: {
      displayName: 'Update task list',
      shortDesc: 'Update an existing task list in Google Tasks',
      longDesc: 'Updates the title of an existing task list in your Google Tasks account.',
      groups: ['Task Lists'],
      options: {
        id: {
          displayName: 'Task list',
          shortDesc: 'The task list to update',
          longDesc:
            'Select the task list that you want to update in Google Tasks. The list of choices has at most the first 1000 task lists; for another one, type its ID. Check it: a wrong ID can hit another task list.',
        },
        title: {
          displayName: 'Title',
          shortDesc: 'The new title for the task list',
          longDesc: 'Enter the new title/name for the selected task list.',
        },
      },
    },
    clear_completed_tasks: {
      displayName: 'Clear completed tasks',
      shortDesc: 'Clear all completed tasks from a task list',
      longDesc:
        'Removes all completed tasks from the specified task list, helping to keep your lists clean and organized.',
      groups: ['Tasks'],
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list to clear completed tasks from',
          longDesc:
            'Select the task list from which you want to remove all completed tasks. The list of choices has at most the first 1000 task lists; for another one, type its ID. Check it: a wrong ID can hit another task list.',
        },
      },
    },
    create_task: {
      displayName: 'Create task',
      shortDesc: 'Create a new task in Google Tasks',
      longDesc:
        'Creates a new task in the specified task list with optional details like notes, due date, and hierarchical positioning.',
      groups: ['Tasks'],
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list to add the task to',
          longDesc:
            'Select the task list where you want to create the new task. The list of choices has at most the first 1000 task lists; for another one, type its ID. Check it: a wrong ID can hit another task list.',
        },
        parent: {
          displayName: 'Parent task',
          shortDesc: 'The parent task (to create a subtask)',
          longDesc:
            'Select a parent task if you want to create this task as a subtask under another task.',
        },
        previous: {
          displayName: 'Previous task',
          shortDesc: 'The task after which this task should be positioned',
          longDesc: 'Select the task after which this new task should be positioned in the list.',
        },
        title: {
          displayName: 'Title',
          shortDesc: 'The title of the task',
          longDesc: 'Enter the title or main description for the new task.',
        },
        notes: {
          displayName: 'Notes',
          shortDesc: 'Additional notes or description for the task',
          longDesc: 'Add any additional notes, details, or description for the task.',
        },
        due: {
          displayName: 'Due date',
          shortDesc: 'The due date for the task',
          longDesc: 'Set a due date for when this task should be completed.',
        },
      },
    },
    delete_task: {
      displayName: 'Delete task',
      shortDesc: 'Delete a task from Google Tasks',
      longDesc: 'Permanently deletes the specified task from the selected task list.',
      groups: ['Tasks'],
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list containing the task',
          longDesc:
            'Select the task list that contains the task you want to delete. The list of choices has at most the first 1000 task lists; for another one, type its ID. Check it: a wrong ID can hit another task list.',
        },
        task: {
          displayName: 'Task',
          shortDesc: 'The task to delete',
          longDesc: 'Select the specific task that you want to permanently delete.',
        },
      },
    },
    get_task: {
      displayName: 'Get task',
      shortDesc: 'Retrieve details of a specific task',
      longDesc: 'Retrieves detailed information about a specific task from the selected task list.',
      groups: ['Tasks'],
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list containing the task',
          longDesc:
            'Select the task list that contains the task you want to retrieve. The list of choices has at most the first 1000 task lists; for another one, type its ID.',
        },
        task: {
          displayName: 'Task',
          shortDesc: 'The task to retrieve',
          longDesc: 'Select the specific task whose details you want to retrieve.',
        },
      },
    },
    list_tasks: {
      displayName: 'List tasks',
      shortDesc: 'Get all tasks from a task list',
      longDesc:
        'Retrieves a list of tasks from the specified task list with various filtering options like due dates, completion status, and more.',
      groups: ['Tasks'],
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list to get tasks from',
          longDesc:
            'Select the task list from which you want to retrieve tasks. The list of choices has at most the first 1000 task lists; for another one, type its ID.',
        },
        completedMax: {
          displayName: 'Completed max date',
          shortDesc: 'Upper bound for a task completion date',
          longDesc: 'Only return tasks completed before this date.',
        },
        completedMin: {
          displayName: 'Completed min date',
          shortDesc: 'Lower bound for a task completion date',
          longDesc: 'Only return tasks completed after this date.',
        },
        dueMax: {
          displayName: 'Due max date',
          shortDesc: 'Upper bound for a task due date',
          longDesc: 'Only return tasks with due dates before this date.',
        },
        dueMin: {
          displayName: 'Due min date',
          shortDesc: 'Lower bound for a task due date',
          longDesc: 'Only return tasks with due dates after this date.',
        },
        maxResults: {
          displayName: 'Max results',
          shortDesc: 'Maximum number of tasks to return',
          longDesc: 'Specify the maximum number of tasks to return in the response.',
        },
        pageToken: {
          displayName: 'Page token',
          shortDesc: 'Token for pagination',
          longDesc:
            'Provide the page token from a previous request to get the next page of results.',
        },
        showCompleted: {
          displayName: 'Show completed',
          shortDesc: 'Whether to include completed tasks',
          longDesc: 'Enable this option to include completed tasks in the results.',
        },
        showDeleted: {
          displayName: 'Show deleted',
          shortDesc: 'Whether to include deleted tasks',
          longDesc: 'Enable this option to include deleted tasks in the results.',
        },
        showHidden: {
          displayName: 'Show hidden',
          shortDesc: 'Whether to include hidden tasks',
          longDesc: 'Enable this option to include hidden tasks in the results.',
        },
        updateMin: {
          displayName: 'Updated min date',
          shortDesc: 'Lower bound for a task last modification time',
          longDesc: 'Only return tasks that have been updated after this date.',
        },
        showAssigned: {
          displayName: 'Show assigned',
          shortDesc: 'Whether to include assigned tasks',
          longDesc: 'Enable this option to include tasks that have been assigned to other people.',
        },
      },
    },
    update_task: {
      displayName: 'Update task',
      shortDesc: 'Update an existing task in Google Tasks',
      longDesc:
        'Updates the details of an existing task including its title, notes, due date, completion status, and hierarchical positioning.',
      groups: ['Tasks'],
      options: {
        taskList: {
          displayName: 'Task list',
          shortDesc: 'The task list containing the task',
          longDesc:
            'Select the task list that contains the task you want to update. The list of choices has at most the first 1000 task lists; for another one, type its ID. Check it: a wrong ID can hit another task list.',
        },
        task: {
          displayName: 'Task',
          shortDesc: 'The task to update',
          longDesc: 'Select the specific task that you want to update.',
        },
        parent: {
          displayName: 'Parent task',
          shortDesc: 'The parent task (to make this a subtask)',
          longDesc:
            'Select a parent task if you want to make this task a subtask under another task.',
        },
        previous: {
          displayName: 'Previous task',
          shortDesc: 'The task after which this task should be positioned',
          longDesc: 'Select the task after which this task should be positioned in the list.',
        },
        title: {
          displayName: 'Title',
          shortDesc: 'The new title of the task',
          longDesc: 'Enter the new title or main description for the task.',
        },
        notes: {
          displayName: 'Notes',
          shortDesc: 'Additional notes or description for the task',
          longDesc: 'Update any additional notes, details, or description for the task.',
        },
        due: {
          displayName: 'Due date',
          shortDesc: 'The due date for the task',
          longDesc: 'Set or update the due date for when this task should be completed.',
        },
        status: {
          displayName: 'Status',
          shortDesc: 'The completion status of the task',
          longDesc: 'Set whether the task is incomplete (needs action) or completed.',
        },
      },
    },
  },
};

export default GoogleTasksAppEn;
