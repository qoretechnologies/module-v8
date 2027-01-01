const ZendeskAppEn = {
  displayName: 'Zendesk',
  groups: ['Customer Support & Helpdesk'],
  shortDesc: 'Collection of actions to interact with the Zendesk API',
  longDesc: 'Collection of actions to interact with the Zendesk API',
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
  },
  triggers: {
    new_user: {
      displayName: 'New user',
      shortDesc: 'Triggers when a new user is created',
      longDesc: 'Triggers when a new user is created',
      event_info: {
        desc: 'Zendesk User Event Data',
        type: {
          fields: {
            account_id: {
              displayName: 'Account ID',
              shortDesc: 'Account ID',
              longDesc: 'ID of the associated account',
            },
            detail: {
              displayName: 'Detail',
              shortDesc: 'User details',
              longDesc: 'Detailed user information',
              type: {
                fields: {
                  created_at: {
                    displayName: 'Created at',
                    shortDesc: 'User creation time',
                    longDesc: 'Timestamp of user creation',
                  },
                  default_group_id: {
                    displayName: 'Default group ID',
                    shortDesc: 'Default group ID',
                    longDesc: 'ID of the default group for the user',
                  },
                  email: {
                    displayName: 'Email',
                    shortDesc: 'User email',
                    longDesc: 'Email address of the user',
                  },
                  external_id: {
                    displayName: 'External ID',
                    shortDesc: 'User external ID',
                    longDesc: 'External identifier for the user',
                  },
                  id: {
                    displayName: 'User ID',
                    shortDesc: 'User ID',
                    longDesc: 'Unique identifier for the user',
                  },
                  organization_id: {
                    displayName: 'Organization ID',
                    shortDesc: 'Organization ID',
                    longDesc: 'ID of the organization associated with the user',
                  },
                  role: {
                    displayName: 'Role',
                    shortDesc: 'User role',
                    longDesc: 'Role of the user in the system',
                  },
                  updated_at: {
                    displayName: 'Updated at',
                    shortDesc: 'User update time',
                    longDesc: 'Last update timestamp for the user',
                  },
                },
              },
            },
            event: {
              displayName: 'Event',
              shortDesc: 'Event info',
              longDesc: 'Additional event information',
            },
            id: {
              displayName: 'Event ID',
              shortDesc: 'Event ID',
              longDesc: 'Unique identifier for the event',
            },
            subject: {
              displayName: 'Subject',
              shortDesc: 'Event subject',
              longDesc: 'Subject of the event',
            },
            time: {
              displayName: 'Time',
              shortDesc: 'Event time',
              longDesc: 'Timestamp of the event occurrence',
            },
            type: {
              displayName: 'Event type',
              shortDesc: 'Event type',
              longDesc: 'Type of the event',
            },
            zendesk_event_version: {
              displayName: 'Zendesk event version',
              shortDesc: 'Event version',
              longDesc: 'Version of the Zendesk event format',
            },
          },
        },
      },
    },
    new_ticket: {
      displayName: 'New ticket',
      shortDesc: 'Triggers when a new ticket is created',
      longDesc: 'Triggers when a new ticket is created',
      event_info: {
        desc: 'New Ticket Event Data',
        type: {
          fields: {
            assignee_email: {
              displayName: 'Assignee email',
              shortDesc: 'Assignee email',
              longDesc: 'Email of the assignee',
            },
            assignee_name: {
              displayName: 'Assignee name',
              shortDesc: 'Assignee name',
              longDesc: 'Name of the assignee',
            },
            group_name: {
              displayName: 'Group name',
              shortDesc: 'Group name',
              longDesc: 'Name of the group handling the ticket',
            },
            organization_name: {
              displayName: 'Organization name',
              shortDesc: 'Organization name',
              longDesc: 'Name of the associated organization',
            },
            requester_email: {
              displayName: 'Requester email',
              shortDesc: 'Requester email',
              longDesc: 'Email of the requester',
            },
            requester_name: {
              displayName: 'Requester name',
              shortDesc: 'Requester name',
              longDesc: 'Name of the requester',
            },
            tags: {
              displayName: 'Tags',
              shortDesc: 'Ticket tags',
              longDesc: 'Tags associated with the ticket',
            },
            ticket_description: {
              displayName: 'Ticket description',
              shortDesc: 'Ticket description',
              longDesc: 'Description of the ticket',
            },
            ticket_id: {
              displayName: 'Ticket ID',
              shortDesc: 'Ticket ID',
              longDesc: 'Unique identifier for the ticket',
            },
            ticket_priority: {
              displayName: 'Ticket priority',
              shortDesc: 'Ticket priority',
              longDesc: 'Priority level of the ticket',
            },
            ticket_status: {
              displayName: 'Ticket status',
              shortDesc: 'Ticket status',
              longDesc: 'Current status of the ticket',
            },
            ticket_subject: {
              displayName: 'Ticket subject',
              shortDesc: 'Ticket subject',
              longDesc: 'Subject of the ticket',
            },
            ticket_type: {
              displayName: 'Ticket type',
              shortDesc: 'Ticket type',
              longDesc: 'Type of the ticket',
            },
            ticket_url: {
              displayName: 'Ticket URL',
              shortDesc: 'Ticket URL',
              longDesc: 'URL of the ticket in the system',
            },
          },
        },
      },
    },
    new_organization: {
      displayName: 'New organization',
      shortDesc: 'Triggers when a new organization is created',
      longDesc: 'Triggers when a new organization is created',
      event_info: {
        desc: 'Zendesk Organization Event Data',
        type: {
          fields: {
            account_id: {
              displayName: 'Account ID',
              shortDesc: 'Account ID',
              longDesc: 'ID of the associated account',
            },
            detail: {
              displayName: 'Detail',
              shortDesc: 'Organization details',
              longDesc: 'Detailed organization information',
              type: {
                fields: {
                  created_at: {
                    displayName: 'Created at',
                    shortDesc: 'Organization creation time',
                    longDesc: 'Timestamp of organization creation',
                  },
                  external_id: {
                    displayName: 'External ID',
                    shortDesc: 'Organization external ID',
                    longDesc: 'External identifier for the organization',
                  },
                  group_id: {
                    displayName: 'Group ID',
                    shortDesc: 'Group ID',
                    longDesc: 'ID of the associated group',
                  },
                  id: {
                    displayName: 'Organization ID',
                    shortDesc: 'Organization ID',
                    longDesc: 'Unique identifier for the organization',
                  },
                  name: {
                    displayName: 'Name',
                    shortDesc: 'Organization name',
                    longDesc: 'Name of the organization',
                  },
                  shared_comments: {
                    displayName: 'Shared comments',
                    shortDesc: 'Shared comments',
                    longDesc: 'Indicates if comments are shared',
                  },
                  shared_tickets: {
                    displayName: 'Shared tickets',
                    shortDesc: 'Shared tickets',
                    longDesc: 'Indicates if tickets are shared',
                  },
                  updated_at: {
                    displayName: 'Updated at',
                    shortDesc: 'Organization update time',
                    longDesc: 'Last update timestamp for the organization',
                  },
                },
              },
            },
            event: {
              displayName: 'Event',
              shortDesc: 'Event info',
              longDesc: 'Additional event information',
            },
            id: {
              displayName: 'Event ID',
              shortDesc: 'Event ID',
              longDesc: 'Unique identifier for the event',
            },
            subject: {
              displayName: 'Subject',
              shortDesc: 'Event subject',
              longDesc: 'Subject of the event',
            },
            time: {
              displayName: 'Time',
              shortDesc: 'Event time',
              longDesc: 'Timestamp of the event occurrence',
            },
            type: {
              displayName: 'Event type',
              shortDesc: 'Event type',
              longDesc: 'Type of the event',
            },
            zendesk_event_version: {
              displayName: 'Zendesk event version',
              shortDesc: 'Event version',
              longDesc: 'Version of the Zendesk event format',
            },
          },
        },
      },
    },
    new_custom_object_record: {
      displayName: 'New custom object record',
      shortDesc: 'Triggers when a new custom object record is created',
      longDesc: 'Triggers when a new custom object record is created in Zendesk',
      options: {
        custom_object: {
          displayName: 'Custom object',
          shortDesc: 'The custom object to monitor for new records',
          longDesc:
            'Select the custom object type to monitor for new records. The list of choices has at most the first 500 custom objects; for another one, type its ID',
        },
      },
      event_info: {
        desc: 'Zendesk Custom Object Record Event Data',
        type: {
          fields: {
            id: {
              displayName: 'Record ID',
              shortDesc: 'Record ID',
              longDesc: 'Unique identifier for the custom object record',
            },
            name: {
              displayName: 'Name',
              shortDesc: 'Record name',
              longDesc: 'The name of the custom object record',
            },
            external_id: {
              displayName: 'External ID',
              shortDesc: 'External ID',
              longDesc: 'External identifier for the record',
            },
            created_at: {
              displayName: 'Created at',
              shortDesc: 'Record creation time',
              longDesc: 'Timestamp of record creation',
            },
            updated_at: {
              displayName: 'Updated at',
              shortDesc: 'Record update time',
              longDesc: 'Last update timestamp for the record',
            },
          },
        },
      },
    },
  },
  actions: {
    ShowAccountSettings: {
      groups: ['Settings'],
    },
    ShowAttachment: {
      groups: ['Attachments'],
    },
    ListGroups: {
      groups: ['Groups'],
    },
    CreateGroup: {
      groups: ['Groups'],
      options: {
        group: {
          displayName: 'Group',
          shortDesc: 'Group',
          longDesc: 'Group',
          type: {
            fields: {
              name: {
                displayName: 'Name',
                shortDesc: 'Group name',
                longDesc: 'Group name',
              },
              description: {
                displayName: 'Description',
                shortDesc: 'Group description',
                longDesc: 'Group description',
              },
              default: {
                displayName: 'Default',
                shortDesc: 'Default group assignment for team members in Zendesk.',
                longDesc:
                  "Team members will automatically be assigned to this group when they're added to Zendesk. There can only be one default group.",
              },
              is_public: {
                displayName: 'Public',
                shortDesc: 'Public group visibility',
                longDesc: 'Indicates if the group should be public. Default is true.',
              },
              user_ids: {
                displayName: 'User IDs',
                shortDesc: 'Users to add to the group',
                longDesc: 'List of user IDs to be added to the group',
              },
            },
          },
        },
      },
    },
    DeleteGroup: {
      groups: ['Groups'],
    },
    ShowGroupById: {
      groups: ['Groups'],
    },
    UpdateGroup: {
      groups: ['Groups'],
      options: {
        group_id: {
          displayName: 'Group ID',
          shortDesc: 'Group ID',
          longDesc: 'Group ID',
        },
        group: {
          displayName: 'Group',
          shortDesc: 'Group information',
          longDesc: 'Details about the group settings in Zendesk',
          type: {
            fields: {
              name: {
                displayName: 'Name',
                shortDesc: 'Group name',
                longDesc: 'The name of the group',
              },
              description: {
                displayName: 'Description',
                shortDesc: 'Group description',
                longDesc: 'A description of the group',
              },
              default: {
                displayName: 'Default',
                shortDesc: 'Default group assignment',
                longDesc:
                  "Team members will automatically be assigned to this group when they're added to Zendesk. There can only be one default group.",
              },
              is_public: {
                displayName: 'Public',
                shortDesc: 'Public group visibility',
                longDesc: 'Indicates whether the group should be public. Default is true.',
              },
              user_ids: {
                displayName: 'User IDs',
                shortDesc: 'List of user IDs',
                longDesc: 'The IDs of users to be added to the group',
              },
            },
          },
        },
      },
    },
    ListOrganizations: {
      groups: ['Organizations'],
    },
    CreateOrganization: {
      groups: ['Organizations'],
    },
    DeleteOrganization: {
      groups: ['Organizations'],
    },
    ShowOrganization: {
      groups: ['Organizations'],
    },
    UpdateOrganization: {
      groups: ['Organizations'],
      options: {
        name: {
          displayName: 'Name',
          shortDesc: 'Organization name',
          longDesc: 'Organization name',
        },
        group_id: {
          displayName: 'Group ID',
          shortDesc: 'Group ID',
          longDesc: 'Group ID',
        },
        notes: {
          displayName: 'Notes',
          shortDesc: 'Notes about the organization',
          longDesc: 'Notes about the organization',
        },
        details: {
          displayName: 'Details',
          shortDesc: 'Details',
          longDesc: 'Details',
        },
      },
    },
    ListSearchResults: {
      groups: ['Search'],
    },
    ListTickets: {
      groups: ['Tickets'],
    },
    CreateTicket: {
      groups: ['Tickets'],
    },
    CountTickets: {
      groups: ['Tickets'],
    },
    DeleteTicket: {
      groups: ['Tickets'],
    },
    ShowTicket: {
      groups: ['Tickets'],
    },
    UpdateTicket: {
      groups: ['Tickets'],
    },
    ListTicketMetrics: {
      groups: ['Ticket Metrics'],
    },
    ShowTicketMetrics: {
      groups: ['Ticket Metrics'],
    },
    DeleteUpload: {
      groups: ['Uploads'],
    },
    ListUsers: {
      groups: ['Users'],
    },
    CreateUser: {
      groups: ['Users'],
      options: {
        user: {
          displayName: 'User',
          shortDesc: 'User information',
          longDesc: 'Details about the user in Zendesk',
          type: {
            fields: {
              name: {
                displayName: 'Name',
                shortDesc: "User's name",
                longDesc: 'The full name of the user',
              },
              email: {
                displayName: 'Email',
                shortDesc: "User's email address",
                longDesc: 'The email address associated with the user',
              },
              phone: {
                displayName: 'Phone',
                shortDesc: "User's phone number",
                longDesc: 'The phone number associated with the user',
              },
              notes: {
                displayName: 'Notes',
                shortDesc: 'User notes',
                longDesc: 'Additional notes or comments about the user',
              },
              details: {
                displayName: 'Details',
                shortDesc: 'Additional details',
                longDesc: 'Detailed information about the user',
              },
              role: {
                displayName: 'Role',
                shortDesc: 'User role',
                longDesc: 'The role assigned to the user in the system',
              },
              organization_ids: {
                displayName: 'Organization IDs',
                shortDesc: 'List of organization IDs',
                longDesc: 'The IDs of the organizations the user is associated with',
              },
            },
          },
        },
      },
    },
    DeleteUser: {
      groups: ['Users'],
    },
    ShowUser: {
      groups: ['Users'],
    },
    UpdateUser: {
      groups: ['Users'],
      options: {
        user: {
          displayName: 'User',
          shortDesc: 'User information',
          longDesc: 'Details about the user in the Zendesk system',
          type: {
            fields: {
              name: {
                displayName: 'Name',
                shortDesc: "User's name",
                longDesc: 'The full name of the user',
              },
              email: {
                displayName: 'Email',
                shortDesc: "User's email address",
                longDesc: 'The email address associated with the user',
              },
              phone: {
                displayName: 'Phone',
                shortDesc: "User's phone number",
                longDesc: 'The phone number associated with the user',
              },
              notes: {
                displayName: 'Notes',
                shortDesc: 'User notes',
                longDesc: 'Additional notes or comments about the user',
              },
              details: {
                displayName: 'Details',
                shortDesc: 'Additional details',
                longDesc: 'Additional detailed information about the user',
              },
              role: {
                displayName: 'Role',
                shortDesc: 'User role',
                longDesc: 'The role assigned to the user within the system',
              },
              organization_ids: {
                displayName: 'Organization IDs',
                shortDesc: 'List of organization IDs',
                longDesc: 'The IDs of the organizations the user is associated with',
              },
            },
          },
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
      displayName: 'Limit',
      shortDesc: 'Maximum number of records to return',
      longDesc: 'The maximum number of records to return.',
    },
  },
};

export default ZendeskAppEn;
