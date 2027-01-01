const AttioAppEn = {
  displayName: 'Attio',
  groups: ['CRM & Sales Management'],
  shortDesc: 'Connect with Attio to manage your contacts and data',
  longDesc:
    'Integrate with Attio to manage your contacts, companies, and data. This integration allows you to perform actions and respond to events in your Attio workspace, enabling you to automate workflows and enhance your productivity.',
  expressions: {
    '&&': {
      displayName: 'and (&&)',
      shortDesc: 'Returns True if all arguments are True',
      longDesc: 'Returns `True` if all arguments are `True` with logic short-circuiting',
      args: [
        {
          displayName: 'Condition',
          shortDesc: 'Boolean condition to evaluate',
          longDesc: 'A boolean expression or condition that evaluates to True or False',
        },
      ],
    },
    '||': {
      displayName: 'or (||)',
      shortDesc: 'Returns True if any argument is True',
      longDesc: 'Returns `True` if any argument is `True` with logic short-circuiting',
      args: [
        {
          displayName: 'Condition',
          shortDesc: 'Boolean condition to evaluate',
          longDesc: 'A boolean expression or condition that evaluates to True or False',
        },
      ],
    },
    not: {
      displayName: 'not (!)',
      shortDesc: 'Returns the opposite boolean value',
      longDesc: 'Returns `True` if the argument is `False`, and `False` if the argument is `True`',
      args: [
        {
          displayName: 'Condition',
          shortDesc: 'Boolean condition to negate',
          longDesc: 'A boolean expression or condition whose value will be inverted',
        },
      ],
    },
    '==': {
      displayName: 'equal (==)',
      shortDesc: 'Equality comparison',
      longDesc: 'Returns `True` if the field value equals the specified value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to compare',
          longDesc: 'The field whose value will be compared',
        },
        {
          displayName: 'Value',
          shortDesc: 'Value to compare against',
          longDesc: 'The value to compare the field against',
        },
      ],
    },
    '!=': {
      displayName: 'not equal (!=)',
      shortDesc: 'Inequality comparison',
      longDesc: 'Returns `True` if the field value does not equal the specified value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to compare',
          longDesc: 'The field whose value will be compared',
        },
        {
          displayName: 'Value',
          shortDesc: 'Value to compare against',
          longDesc: 'The value to compare the field against',
        },
      ],
    },
    '>': {
      displayName: 'greater than (>)',
      shortDesc: 'Greater than comparison',
      longDesc: 'Returns `True` if the field value is greater than the specified value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to compare',
          longDesc: 'The field whose value will be compared',
        },
        {
          displayName: 'Value',
          shortDesc: 'Value to compare against',
          longDesc: 'The value to compare the field against',
        },
      ],
    },
    '>=': {
      displayName: 'greater than or equal (>=)',
      shortDesc: 'Greater than or equal comparison',
      longDesc: 'Returns `True` if the field value is greater than or equal to the specified value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to compare',
          longDesc: 'The field whose value will be compared',
        },
        {
          displayName: 'Value',
          shortDesc: 'Value to compare against',
          longDesc: 'The value to compare the field against',
        },
      ],
    },
    '<': {
      displayName: 'less than (<)',
      shortDesc: 'Less than comparison',
      longDesc: 'Returns `True` if the field value is less than the specified value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to compare',
          longDesc: 'The field whose value will be compared',
        },
        {
          displayName: 'Value',
          shortDesc: 'Value to compare against',
          longDesc: 'The value to compare the field against',
        },
      ],
    },
    '<=': {
      displayName: 'less than or equal (<=)',
      shortDesc: 'Less than or equal comparison',
      longDesc: 'Returns `True` if the field value is less than or equal to the specified value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to compare',
          longDesc: 'The field whose value will be compared',
        },
        {
          displayName: 'Value',
          shortDesc: 'Value to compare against',
          longDesc: 'The value to compare the field against',
        },
      ],
    },
    in: {
      displayName: 'in',
      shortDesc: 'Value is in list',
      longDesc: 'Returns `True` if the field value is found in the specified list of values',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to check',
          longDesc: 'The field whose value will be checked against the list',
        },
        {
          displayName: 'List',
          shortDesc: 'List of values',
          longDesc: 'The list of values to check against',
        },
      ],
    },
    not_in: {
      displayName: 'not in',
      shortDesc: 'Value is not in list',
      longDesc: 'Returns `True` if the field value is not found in the specified list of values',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to check',
          longDesc: 'The field whose value will be checked against the list',
        },
        {
          displayName: 'List',
          shortDesc: 'List of values',
          longDesc: 'The list of values to check against',
        },
      ],
    },
    contains: {
      displayName: 'contains',
      shortDesc: 'Contains text',
      longDesc: 'Returns `True` if the field contains the specified text',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Text field to search',
          longDesc: 'The text field to search within',
        },
        {
          displayName: 'Text',
          shortDesc: 'Text to search for',
          longDesc: 'The text string to search for within the field',
        },
      ],
    },
    not_contains: {
      displayName: 'not contains',
      shortDesc: 'Does not contain text',
      longDesc: 'Returns `True` if the field does not contain the specified text',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Text field to search',
          longDesc: 'The text field to search within',
        },
        {
          displayName: 'Text',
          shortDesc: 'Text to exclude',
          longDesc: 'The text string that should not be present in the field',
        },
      ],
    },
    starts_with: {
      displayName: 'starts with',
      shortDesc: 'Starts with text',
      longDesc: 'Returns `True` if the field starts with the specified text',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Text field to check',
          longDesc: 'The text field to check the beginning of',
        },
        {
          displayName: 'Text',
          shortDesc: 'Text to match at start',
          longDesc: 'The text that should appear at the beginning of the field',
        },
      ],
    },
    ends_with: {
      displayName: 'ends with',
      shortDesc: 'Ends with text',
      longDesc: 'Returns `True` if the field ends with the specified text',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Text field to check',
          longDesc: 'The text field to check the end of',
        },
        {
          displayName: 'Text',
          shortDesc: 'Text to match at end',
          longDesc: 'The text that should appear at the end of the field',
        },
      ],
    },
    empty: {
      displayName: 'is empty',
      shortDesc: 'Field is empty',
      longDesc: 'Returns `True` if the field is empty or has no value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to check',
          longDesc: 'The field to check for emptiness',
        },
      ],
    },
    not_empty: {
      displayName: 'is not empty',
      shortDesc: 'Field is not empty',
      longDesc: 'Returns `True` if the field has a value',
      args: [
        {
          displayName: 'Field',
          shortDesc: 'Field to check',
          longDesc: 'The field to check for a value',
        },
      ],
    },
  },
  triggers: {
    list_entry_created: {
      displayName: 'New list entry created',
      shortDesc: 'Triggers when a new entry is created in an Attio list.',
      longDesc:
        'This trigger fires whenever a new entry is created in a specified Attio list. It provides details about the created entry including its ID, parent object, and the actor who created it.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list to monitor for new entries',
          longDesc:
            'The API slug of the Attio list to monitor for new entries. The list of choices has at most the first 500 lists; for another one, type its ID.',
        },
      },
    },
    list_entry_updated: {
      displayName: 'List entry updated',
      shortDesc: 'Triggers when an entry is updated in an Attio list.',
      longDesc:
        'This trigger fires whenever an entry is updated in a specified Attio list. It provides details about the updated entry including its ID, parent object, the actor who made the update, and the specific changes that were made.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list to monitor for updated entries',
          longDesc:
            'The API slug of the Attio list to monitor for updated entries. The list of choices has at most the first 500 lists; for another one, type its ID.',
        },
      },
    },
    list_entry_deleted: {
      displayName: 'List entry deleted',
      shortDesc: 'Triggers when an entry is deleted from an Attio list.',
      longDesc:
        'This trigger fires whenever an entry is deleted from a specified Attio list. It provides details about the deleted entry including its ID, parent object, and the actor who performed the deletion.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list to monitor for deleted entries',
          longDesc:
            'The API slug of the Attio list to monitor for deleted entries. The list of choices has at most the first 500 lists; for another one, type its ID.',
        },
      },
    },
    object_record_created: {
      displayName: 'New object record created',
      shortDesc: 'Triggers when a new record is created for an Attio object.',
      longDesc:
        'This trigger fires whenever a new record is created for a specified Attio object. It provides details about the created record including its ID, object type, and the actor who created it.',
      options: {
        object: {
          displayName: 'Object type',
          shortDesc: 'The Attio object to monitor for new records',
          longDesc:
            'The API slug of the Attio object type to monitor for new records. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
      },
    },
    object_record_updated: {
      displayName: 'Object record updated',
      shortDesc: 'Triggers when a record is updated for an Attio object.',
      longDesc:
        'This trigger fires whenever a record is updated for a specified Attio object. It provides details about the updated record including its ID, object type, the actor who made the update, and the specific changes that were made.',
      options: {
        object: {
          displayName: 'Object type',
          shortDesc: 'The Attio object to monitor for updated records',
          longDesc:
            'The API slug of the Attio object type to monitor for updated records. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
      },
    },
    object_record_deleted: {
      displayName: 'Object record deleted',
      shortDesc: 'Triggers when a record is deleted from an Attio object.',
      longDesc:
        'This trigger fires whenever a record is deleted from a specified Attio object. It provides details about the deleted record including its ID, object type, and the actor who performed the deletion.',
      options: {
        object: {
          displayName: 'Object type',
          shortDesc: 'The Attio object to monitor for deleted records',
          longDesc:
            'The API slug of the Attio object type to monitor for deleted records. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
      },
    },
    task_created: {
      displayName: 'New task created',
      shortDesc: 'Triggers when a new task is created in Attio.',
      longDesc:
        'This trigger fires whenever a new task is created in your Attio workspace. It provides details about the created task including its ID, title, description, assignees, due date, and the actor who created it.',
    },
  },
  actions: {
    create_note: {
      groups: ['Notes'],
      displayName: 'Create note',
      shortDesc: 'Creates a new note attached to a specific record in Attio.',
      longDesc:
        'This action creates a new note and attaches it to a specific record within an Attio object. Notes can be written in plain text or markdown format and include a title and content body. They serve as a way to document important information about records in your workspace.',
      options: {
        parent_object: {
          displayName: 'Parent object',
          shortDesc: 'The object that contains the record to attach the note to',
          longDesc:
            'Select the Attio object that contains the record you want to attach this note to. This defines which object type the note will be associated with. The list of choices has at most the first 500 objects; for another one, type its ID. Check it: a wrong ID can hit another object.',
        },
        parent_record_id: {
          displayName: 'Parent record ID',
          shortDesc: 'The specific record to attach the note to',
          longDesc:
            'Select the specific record within the parent object that this note should be attached to. Available options will be based on the parent object you selected. The list of choices has at most the first 500 records; for another one, type its ID. Check it: a wrong ID can hit another record.',
        },
        title: {
          displayName: 'Title',
          shortDesc: 'The title of the note',
          longDesc:
            'Provide a title for the note. This will appear as the heading when viewing the note in Attio.',
        },
        format: {
          displayName: 'Format',
          shortDesc: 'The text format to use for the note content',
          longDesc:
            'Choose whether the note content should be treated as plain text or markdown. Markdown allows for rich text formatting including headers, lists, links, and more.',
        },
        content: {
          displayName: 'Content',
          shortDesc: 'The main body text of the note',
          longDesc:
            'Enter the content for your note. This can be formatted according to the selected format type (plain text or markdown).',
        },
      },
    },
    create_task: {
      groups: ['Tasks'],
      displayName: 'Create task',
      shortDesc: 'Creates a new task in Attio with specified details.',
      longDesc:
        'This action creates a new task in Attio with content, deadline, completion status, and optional assignees. You can set the task content, specify a deadline date, mark it as completed or not, and assign it to one or more workspace members.',
      options: {
        content: {
          displayName: 'Task content',
          shortDesc: 'The content or description of the task',
          longDesc:
            'Enter the content or description for the task. This will be the main text describing what needs to be done.',
        },
        deadline_at: {
          displayName: 'Deadline',
          shortDesc: 'The deadline date for the task',
          longDesc:
            'Specify the date and time by which the task should be completed. This will be displayed in the task details and can be used for sorting and filtering tasks.',
        },
        is_completed: {
          displayName: 'Completed',
          shortDesc: 'Whether the task is already completed',
          longDesc:
            'Specify whether the task should be marked as completed when created. Default is false (task is not completed).',
        },
        assignees: {
          displayName: 'Assignees',
          shortDesc: 'Workspace members to assign the task to',
          longDesc:
            'Select one or more workspace members who will be assigned to this task. These members will be responsible for completing the task and will receive notifications about it.',
        },
      },
    },
    get_tasks: {
      groups: ['Tasks'],
      displayName: 'List tasks',
      shortDesc: 'Retrieves a list of tasks from Attio with filtering options.',
      longDesc:
        'This action retrieves a list of tasks from Attio with various filtering, sorting, and pagination options. You can filter tasks by linked records, completion status, and assignee, as well as control the order and number of results returned.',
      options: {
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of tasks to return',
          longDesc:
            'Specify the maximum number of tasks to return in a single request. Default is 10.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of tasks to skip',
          longDesc:
            'Specify the number of tasks to skip before starting to return results. Useful for pagination. Default is 0.',
        },
        linked_object: {
          displayName: 'Linked object',
          shortDesc: 'Filter tasks by linked object type',
          longDesc:
            'Filter tasks to only include those linked to a specific object type in Attio. When selected, you can further refine by specifying a particular record. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
        linked_record_id: {
          displayName: 'Linked record ID',
          shortDesc: 'Filter tasks by specific linked record',
          longDesc:
            'Filter tasks to only include those linked to a specific record in the selected linked object. This option is only available after selecting a linked object. The list of choices has at most the first 500 records; for another one, type its ID.',
        },
        is_completed: {
          displayName: 'Completed',
          shortDesc: 'Filter by completion status',
          longDesc:
            'Filter tasks based on whether they are completed or not. Default is false (shows incomplete tasks).',
        },
        sort: {
          displayName: 'Sort order',
          shortDesc: 'Order of returned tasks',
          longDesc:
            "Specify the order in which tasks should be returned. 'Oldest First' sorts by creation date ascending, 'Newest First' sorts by creation date descending.",
        },
        assignee: {
          displayName: 'Assignee',
          shortDesc: 'Filter tasks by assignee',
          longDesc: 'Filter tasks to only include those assigned to a specific workspace member.',
        },
      },
    },
    get_notes: {
      groups: ['Notes'],
      displayName: 'Get notes',
      shortDesc: 'Retrieves Notes from Attio.',
      longDesc: 'Retrieve Notes from your Attio workspace. ',
      options: {
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of notes to return',
          longDesc:
            'The maximum number of notes to return. Default is 50. You can specify a value between 1 and 100.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of notes to skip',
          longDesc:
            'The number of notes to skip before starting to return results. Used for pagination. Default is 0.',
        },
        parent_object: {
          displayName: 'Parent object',
          shortDesc: 'The parent object type',
          longDesc:
            'The type of the parent object that this note is linked to. This is required to filter notes by their parent object. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
        parent_record_id: {
          displayName: 'Parent record ID',
          shortDesc: 'ID of the parent record',
          longDesc:
            'The unique identifier of the parent record to which this note is linked. This is required to filter notes by their parent record. The list of choices has at most the first 500 records; for another one, type its ID.',
        },
      },
    },
    get_task: {
      groups: ['Tasks'],
      displayName: 'Get task',
      shortDesc: 'Retrieves a specific task from Attio by its ID.',
      longDesc:
        'This action retrieves a single task from Attio using its unique task ID. The response includes all task details such as content, completion status, deadline, linked records, assignees, and creation information.',
      options: {
        task_id: {
          displayName: 'Task ID',
          shortDesc: 'The ID of the specific task to retrieve',
          longDesc:
            'Specify the unique identifier of the task you want to retrieve. The available task IDs will be loaded based on your previous object selection.',
        },
      },
    },
    get_object_record: {
      groups: ['Object Records'],
      displayName: 'Get single object record',
      shortDesc: 'Retrieves a specific record from an Attio object.',
      longDesc:
        'This action retrieves a single record from an Attio object by its record ID. You must specify both the object and the specific record ID you want to retrieve. This provides detailed information about the record including all its attributes and values.',
      options: {
        object: {
          displayName: 'Object',
          shortDesc: 'The Attio object to retrieve the record from',
          longDesc:
            'Select the Attio object that contains the record you want to retrieve. This is required to identify which object to search in. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
        record_id: {
          displayName: 'Record ID',
          shortDesc: 'The ID of the specific record to retrieve',
          longDesc:
            "Specify the unique identifier of the record you want to retrieve. This ID is specific to the object you've selected and will load available records based on your object selection. The list of choices has at most the first 500 records; for another one, type its ID.",
        },
      },
    },
    get_list_entry: {
      groups: ['List Entries'],
      displayName: 'Get single list entry',
      shortDesc: 'Retrieves a specific entry from an Attio list.',
      longDesc:
        'This action retrieves a single entry from an Attio list by its entry ID. You must specify both the list and the specific entry ID you want to retrieve. This provides detailed information about the entry including all its attributes and values.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list to retrieve the entry from',
          longDesc:
            'Select the Attio list that contains the entry you want to retrieve. This is required to identify which list to search in. The list of choices has at most the first 500 lists; for another one, type its ID.',
        },
        entry_id: {
          displayName: 'Entry ID',
          shortDesc: 'The ID of the specific entry to retrieve',
          longDesc:
            "Specify the unique identifier of the entry you want to retrieve. This ID is specific to the list you've selected and will load available entries based on your list selection.",
        },
      },
    },
    find_list_entries: {
      groups: ['List Entries'],
      displayName: 'Find list entries',
      shortDesc: 'Search for entries in an Attio list with filtering and sorting options.',
      longDesc:
        'Queries entries from a specific Attio list with support for filtering by attribute values, sorting by attributes, and pagination. Returns a list of entries matching the specified criteria.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list to search',
          longDesc:
            'The API slug of the Attio list to search entries in. The list of choices has at most the first 500 lists; for another one, type its ID.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of entries to return',
          longDesc: 'The maximum number of entries to return. Default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of entries to skip',
          longDesc:
            'The number of entries to skip before starting to return results. Used for pagination. Default is 0.',
        },
        sort_attribute: {
          displayName: 'Sort attribute',
          shortDesc: 'Attribute to sort by',
          longDesc: 'The attribute to sort the results by. Default is "created_at".',
        },
        sort_direction: {
          displayName: 'Sort direction',
          shortDesc: 'Sort direction',
          longDesc:
            'The direction to sort the results. Can be either ascending or descending. Default is ascending.',
        },
        filter: {
          displayName: 'Filter',
          shortDesc: 'Filter criteria',
          longDesc: 'Filter criteria to apply to the query.',
          type: {
            fields: {
              attribute: {
                displayName: 'Attribute',
                shortDesc: 'Attribute to filter by',
                longDesc: 'The attribute to filter by.',
              },
              value: {
                displayName: 'Value',
                shortDesc: 'Filter value',
                longDesc: 'The value to filter by.',
              },
            },
          },
        },
      },
    },
    update_list_entry: {
      groups: ['List Entries'],
      displayName: 'Update list entry',
      shortDesc: 'Update an existing entry in an Attio list.',
      longDesc:
        'Updates the attribute values of an existing entry in a specified Attio list. Requires the list identifier, entry ID, and the attribute values to update.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list containing the entry',
          longDesc:
            'The API slug of the Attio list containing the entry to update. The list of choices has at most the first 500 lists; for another one, type its ID. Check it: a wrong ID can hit another list.',
        },
        entry_id: {
          displayName: 'Entry ID',
          shortDesc: 'ID of the entry to update',
          longDesc: 'The unique identifier of the list entry to update.',
        },
        attributes: {
          displayName: 'Attributes',
          shortDesc: 'Values to update',
          longDesc: 'A hash of attribute names and their new values to update in the list entry.',
        },
      },
    },
    create_list_entry: {
      groups: ['List Entries'],
      displayName: 'Create list entry',
      shortDesc: 'Create a new entry in an Attio list.',
      longDesc:
        'Creates a new entry in a specified Attio list. Requires the list identifier, parent object reference, and attribute values to populate the entry.',
      options: {
        list: {
          displayName: 'List',
          shortDesc: 'The Attio list to create entry in',
          longDesc:
            'The API slug of the Attio list where the new entry will be created. The list of choices has at most the first 500 lists; for another one, type its ID. Check it: a wrong ID can hit another list.',
        },
        parent_object: {
          displayName: 'Parent object',
          shortDesc: 'The parent object type',
          longDesc: 'The type of the parent object that this list entry belongs to.',
        },
        parent_record_id: {
          displayName: 'Parent record ID',
          shortDesc: 'ID of the parent record',
          longDesc:
            'The unique identifier of the parent record to which this list entry will be linked. The list of choices has at most the first 500 records; for another one, type its ID. Check it: a wrong ID can hit another record.',
        },
        attributes: {
          displayName: 'Attributes',
          shortDesc: 'Values for list entry attributes',
          longDesc: 'A hash of attribute names and their values to populate in the new list entry.',
        },
      },
    },
    update_object_record: {
      groups: ['Object Records'],
      displayName: 'Update object record',
      shortDesc: 'Update an existing record in an Attio object.',
      longDesc:
        'Updates the values of an existing record in a specified Attio object. Requires the object type, record ID, and the attribute values to update.',
      options: {
        object: {
          displayName: 'Object type',
          shortDesc: 'The Attio object to update',
          longDesc:
            'The API slug of the Attio object type containing the record to update. The list of choices has at most the first 500 objects; for another one, type its ID. Check it: a wrong ID can hit another object.',
        },
        record_id: {
          displayName: 'Record ID',
          shortDesc: 'ID of the record to update',
          longDesc:
            'The unique identifier of the record to update. The list of choices has at most the first 500 records; for another one, type its ID. Check it: a wrong ID can hit another record.',
        },
        attributes: {
          displayName: 'Attributes',
          shortDesc: 'Values to update',
          longDesc: 'A hash of attribute names and their new values to update in the record.',
        },
      },
    },
    find_object_records: {
      groups: ['Object Records'],
      displayName: 'Find object records',
      shortDesc: 'Search for records in an Attio object with filtering and sorting options.',
      longDesc:
        'Queries records from a specific Attio object with support for filtering by attribute values, sorting by attributes, and pagination. Returns a list of records matching the specified criteria.',
      options: {
        object: {
          displayName: 'Object type',
          shortDesc: 'The Attio object to search',
          longDesc:
            'The API slug of the Attio object type to search in. The list of choices has at most the first 500 objects; for another one, type its ID.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of records to return',
          longDesc: 'The maximum number of records to return. Default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of records to skip',
          longDesc:
            'The number of records to skip before starting to return results. Used for pagination. Default is 0.',
        },
        sort_attribute: {
          displayName: 'Sort attribute',
          shortDesc: 'Attribute to sort by',
          longDesc: 'The attribute to sort the results by. Default is "created_at".',
        },
        sort_direction: {
          displayName: 'Sort direction',
          shortDesc: 'Sort direction',
          longDesc:
            'The direction to sort the results. Can be either ascending or descending. Default is ascending.',
        },
        filter: {
          displayName: 'Filter',
          shortDesc: 'Filter criteria',
          longDesc: 'Filter criteria to apply to the query.',
          type: {
            fields: {
              attribute: {
                displayName: 'Attribute',
                shortDesc: 'Attribute to filter by',
                longDesc: 'The attribute to filter by.',
              },
              value: {
                displayName: 'Value',
                shortDesc: 'Filter value',
                longDesc: 'The value to filter by.',
              },
            },
          },
        },
      },
    },
    create_object_record: {
      groups: ['Object Records'],
      displayName: 'Create object record',
      shortDesc: 'Create a new record in a specified object',
      longDesc:
        'Create a new record in a specified object within your Attio workspace. This action allows you to define the object type and the attributes for the new record.',
      options: {
        object: {
          displayName: 'Object',
          shortDesc: 'Select the object type',
          longDesc:
            'Choose the object type in which you want to create a new record. This can be a custom object or a standard object in your Attio workspace. The list of choices has at most the first 500 objects; for another one, type its ID. Check it: a wrong ID can hit another object.',
        },
        attributes: {
          displayName: 'Attributes',
          shortDesc: 'Define the attributes for the new record',
          longDesc:
            'Specify the attributes and their values for the new record. The attributes must match the schema of the selected object type.',
        },
      },
    },
  },
  searchOptions: {
    orderBy: {
      displayName: 'Order by',
      shortDesc: 'Sort results by a specific field',
      longDesc: 'Define the field and direction to sort search results',
      type: {
        fields: {
          column: {
            displayName: 'Column',
            shortDesc: 'The column to sort by',
            longDesc: 'The name of the column to use for sorting results',
          },
          ascending: {
            displayName: 'Ascending',
            shortDesc: 'Sort in ascending order',
            longDesc: 'When enabled, results are sorted in ascending order (A-Z, 0-9)',
          },
        },
      },
    },
    limit: {
      displayName: 'Maximum records',
      shortDesc: 'Maximum number of records to return',
      longDesc:
        'The maximum total number of records to return across all pages. If not specified, all matching records will be returned.',
    },
  },
  upsertOptions: {
    matching_attribute: {
      displayName: 'Matching attribute',
      shortDesc: 'Attribute to match for upsert. Must be a unique attribute.',
      longDesc:
        'The attribute used to determine if a record already exists for updating. If no existing record is found, a new record will be created.',
    },
  },
};

export default AttioAppEn;
