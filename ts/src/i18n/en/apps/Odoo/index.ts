/* eslint-disable max-len */
const OdooAppEn = {
  displayName: 'Odoo',
  groups: ['CRM & Sales Management', 'Accounting & ERP'],
  shortDesc: 'Connect to Odoo: CRM, sales, purchase, inventory and products',
  longDesc: `Odoo is a suite of open-source business apps that cover all your company needs: CRM, eCommerce, accounting, inventory, point of sale, project management, etc.`,
  connectionMessage: {
    title: 'Connect to Odoo',
    content: `To connect to Odoo, enter where your database is (**Odoo Online subdomain** or **Server URL**) and how to log in (**API key**, or **Username** and **Password**).

## Where your database is

### Odoo Online
- **Odoo Online subdomain**: the first part of the address you open Odoo at; for \`https://mycompany.odoo.com\`, enter \`mycompany\` or \`mycompany.odoo.com\`
- **Database**: leave it empty; Odoo Online uses the subdomain

### Self-hosted Odoo or Odoo.sh
- **Server URL**: the address you open Odoo at, with its port if it has one (for example \`https://erp.example.com\` or \`http://192.168.1.20:8069\`)
- **Database**: the name of the database, as shown in the database selector; needed to log in with a password, and when the server hosts more than one database

## How to log in

### API key (Odoo 19 and later, recommended)
1. Log in to Odoo
2. Click your **user avatar** in the top right corner and select **My Profile**
3. Open the **Account Security** tab
4. Click **New API Key**, enter a description (for example "Qore integration") and click **Generate Key**
5. Copy the key immediately (it is not shown again) and enter it as the **API key**

With an API key, the connection uses Odoo's JSON-2 API, and the username and password are not used. API keys can be revoked without changing your password.

### Username and password (all versions)
- **Username**: your Odoo login, usually your email address
- **Password**: your Odoo password, or an API key in its place

**Note for Odoo Online users:** if you sign in with Google, another external provider or two-factor authentication, use an API key as the password.`,
  },
  actions: {
    // Locales for partner actions

    create_partner: {
      groups: ['Partners'],
      displayName: 'Create partner',
      shortDesc: 'Create a new partner (contact or company) in Odoo',
      longDesc:
        'Creates a new partner record in Odoo with comprehensive contact information, address details, business information, and relationship data. Partners can be individuals or companies and serve as customers, vendors, or both.',
      options: {
        name: {
          displayName: 'Name',
          shortDesc: 'Partner name',
          longDesc: 'The name of the partner (individual or company name).',
        },
        is_company: {
          displayName: 'Is company',
          shortDesc: 'Whether this partner is a company',
          longDesc:
            'Set to true if this partner represents a company/organization, false for individual contacts.',
        },
        contact_info: {
          displayName: 'Contact information',
          shortDesc: 'Contact details for the partner',
          longDesc: 'Contact information including email, phone, website, job function and title.',
          type: {
            fields: {
              email: {
                displayName: 'Email',
                shortDesc: 'Email address',
                longDesc: 'Primary email address for the partner.',
              },
              phone: {
                displayName: 'Phone',
                shortDesc: 'Phone number',
                longDesc: 'Primary phone number for the partner.',
              },
              website: {
                displayName: 'Website',
                shortDesc: 'Website URL',
                longDesc: 'Website URL for the partner or company.',
              },
              function: {
                displayName: 'Job function',
                shortDesc: 'Job title or function',
                longDesc: 'Job title or function of the contact person.',
              },
              title: {
                displayName: 'Title',
                shortDesc: 'Title (Mr., Mrs., etc.)',
                longDesc: 'Personal title such as Mr., Mrs., Ms., Dr., Prof.',
              },
            },
          },
        },
        address_info: {
          displayName: 'Address information',
          shortDesc: 'Address details for the partner',
          longDesc:
            'Complete address information including street, city, state, country, and postal code.',
          type: {
            fields: {
              street: {
                displayName: 'Street',
                shortDesc: 'Street address',
                longDesc: 'Primary street address line.',
              },
              street2: {
                displayName: 'Street 2',
                shortDesc: 'Additional street address',
                longDesc: 'Additional street address line (apartment, suite, etc.).',
              },
              city: {
                displayName: 'City',
                shortDesc: 'City name',
                longDesc: 'City or locality name.',
              },
              zip: {
                displayName: 'ZIP code',
                shortDesc: 'Postal code',
                longDesc: 'ZIP or postal code.',
              },
              country_id: {
                displayName: 'Country',
                shortDesc: 'Country',
                longDesc: 'Country where the partner is located.',
              },
              state_id: {
                displayName: 'State',
                shortDesc: 'State or province',
                longDesc:
                  'State, province, or region within the country. The list of choices has at most the first 1000 states; for another one, type its ID. Check it: a wrong ID can hit another state.',
              },
            },
          },
        },
        business_info: {
          displayName: 'Business information',
          shortDesc: 'Business-related details',
          longDesc:
            'Business information including VAT number, reference code, and industry classification.',
          type: {
            fields: {
              vat: {
                displayName: 'VAT number',
                shortDesc: 'Tax identification number',
                longDesc: 'VAT or tax identification number for the partner.',
              },
              ref: {
                displayName: 'Reference',
                shortDesc: 'Internal reference code',
                longDesc: 'Internal reference code or identifier for the partner.',
              },
              industry_id: {
                displayName: 'Industry',
                shortDesc: 'Industry classification',
                longDesc: 'Industry or business sector classification.',
              },
            },
          },
        },
        relationship_info: {
          displayName: 'Relationship information',
          shortDesc: 'Relationship and assignment details',
          longDesc: 'Information about relationships to other partners and user assignments.',
          type: {
            fields: {
              parent_id: {
                displayName: 'Parent company',
                shortDesc: 'Parent company or organization',
                longDesc:
                  'Parent company or organization this partner belongs to. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
              },
              user_id: {
                displayName: 'Assigned user',
                shortDesc: 'User responsible for this partner',
                longDesc:
                  'Odoo user responsible for managing this partner. The list of choices has at most the first 1000 users; for another one, type its ID. Check it: a wrong ID can hit another user.',
              },
            },
          },
        },
        category_ids: {
          displayName: 'Categories',
          shortDesc: 'Partner categories or tags',
          longDesc:
            'Categories or tags to classify and organize partners. The list of choices has at most the first 1000 categories; for another one, type its ID. Check it: a wrong ID can hit another category.',
        },
        active: {
          displayName: 'Active',
          shortDesc: 'Whether the partner is active',
          longDesc: 'Set to false to archive the partner without deleting it.',
        },
        comment: {
          displayName: 'Internal notes',
          shortDesc: 'Internal notes about the partner',
          longDesc: 'Internal notes or comments about the partner.',
        },
        lang: {
          displayName: 'Language',
          shortDesc: 'Preferred language',
          longDesc: 'Preferred language for communication with this partner.',
        },
        tz: {
          displayName: 'Timezone',
          shortDesc: 'Partner timezone',
          longDesc: 'Timezone where the partner is located.',
        },
        image_1920: {
          displayName: 'Profile image',
          shortDesc: 'Partner profile image',
          longDesc: 'Profile image for the partner (base64 encoded).',
        },
      },
    },

    get_partner: {
      groups: ['Partners'],
      displayName: 'Get partner',
      shortDesc: 'Retrieve a single partner record from Odoo',
      longDesc:
        'Fetches detailed information about a specific partner from Odoo. Allows selecting which fields to retrieve for customized data requirements.',
      options: {
        partner_id: {
          displayName: 'Partner ID',
          shortDesc: 'ID of the partner to retrieve',
          longDesc:
            'The unique identifier of the partner record to fetch from Odoo. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
        fields: {
          displayName: 'Fields to retrieve',
          shortDesc: 'Partner fields to include in response',
          longDesc:
            'List of specific partner fields to retrieve. If not specified, returns basic partner information including ID, name, email, phone, and company status.',
        },
        include_bank_accounts: {
          displayName: 'Include bank accounts',
          shortDesc: 'Include the bank accounts of the partner',
          longDesc:
            'When true, fetches the bank accounts (res.partner.bank) of the partner, including IBAN, bank BIC, and bank country, and returns them in bank_accounts. Default is false.',
        },
      },
    },

    update_partner: {
      groups: ['Partners'],
      displayName: 'Update partner',
      shortDesc: 'Update an existing partner (contact or company) in Odoo',
      longDesc:
        'Updates an existing partner record in Odoo. Only fields that are provided are modified; set active to false to archive a partner or true to unarchive it.',
      options: {
        partner_id: {
          displayName: 'Partner ID',
          shortDesc: 'ID of the partner to update',
          longDesc:
            'The unique identifier of the partner record to update in Odoo. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
        },
        name: {
          displayName: 'Name',
          shortDesc: 'Partner name',
          longDesc: 'The name of the partner (individual or company name).',
        },
        is_company: {
          displayName: 'Is company',
          shortDesc: 'Whether this partner is a company',
          longDesc:
            'Set to true if this partner represents a company or organization, false for individual contacts.',
        },
        contact_info: {
          displayName: 'Contact information',
          shortDesc: 'Contact details for the partner',
          longDesc: 'Contact information including email, phone, website, job function, and title.',
          type: {
            fields: {
              email: {
                displayName: 'Email',
                shortDesc: 'Email address',
                longDesc: 'Primary email address for the partner.',
              },
              phone: {
                displayName: 'Phone',
                shortDesc: 'Phone number',
                longDesc: 'Primary phone number for the partner.',
              },
              website: {
                displayName: 'Website',
                shortDesc: 'Website URL',
                longDesc: 'Website URL for the partner or company.',
              },
              function: {
                displayName: 'Job function',
                shortDesc: 'Job title or function',
                longDesc: 'Job title or function of the contact person.',
              },
              title: {
                displayName: 'Title',
                shortDesc: 'Title (Mr., Mrs., etc.)',
                longDesc: 'Personal title such as Mr., Mrs., Ms., Dr., Prof.',
              },
            },
          },
        },
        address_info: {
          displayName: 'Address information',
          shortDesc: 'Address details for the partner',
          longDesc:
            'Complete address information including street, city, state, country, and postal code.',
          type: {
            fields: {
              street: {
                displayName: 'Street',
                shortDesc: 'Street address',
                longDesc: 'Primary street address line.',
              },
              street2: {
                displayName: 'Street 2',
                shortDesc: 'Additional street address',
                longDesc: 'Additional street address line (apartment, suite, etc.).',
              },
              city: {
                displayName: 'City',
                shortDesc: 'City name',
                longDesc: 'City or locality name.',
              },
              zip: {
                displayName: 'ZIP code',
                shortDesc: 'Postal code',
                longDesc: 'ZIP or postal code.',
              },
              country_id: {
                displayName: 'Country',
                shortDesc: 'Country',
                longDesc: 'Country where the partner is located.',
              },
              state_id: {
                displayName: 'State',
                shortDesc: 'State or province',
                longDesc:
                  'State, province, or region within the country. The list of choices has at most the first 1000 states; for another one, type its ID. Check it: a wrong ID can hit another state.',
              },
            },
          },
        },
        business_info: {
          displayName: 'Business information',
          shortDesc: 'Business-related details',
          longDesc:
            'Business information including VAT number, reference code, and industry classification.',
          type: {
            fields: {
              vat: {
                displayName: 'VAT number',
                shortDesc: 'Tax identification number',
                longDesc: 'VAT or tax identification number for the partner.',
              },
              ref: {
                displayName: 'Reference',
                shortDesc: 'Internal reference code',
                longDesc: 'Internal reference code or identifier for the partner.',
              },
              industry_id: {
                displayName: 'Industry',
                shortDesc: 'Industry classification',
                longDesc: 'Industry or business sector classification.',
              },
            },
          },
        },
        relationship_info: {
          displayName: 'Relationship information',
          shortDesc: 'Relationship and assignment details',
          longDesc: 'Information about relationships to other partners and user assignments.',
          type: {
            fields: {
              parent_id: {
                displayName: 'Parent company',
                shortDesc: 'Parent company or organization',
                longDesc:
                  'Parent company or organization this partner belongs to. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
              },
              user_id: {
                displayName: 'Assigned user',
                shortDesc: 'User responsible for this partner',
                longDesc:
                  'Odoo user responsible for managing this partner. The list of choices has at most the first 1000 users; for another one, type its ID. Check it: a wrong ID can hit another user.',
              },
            },
          },
        },
        category_ids: {
          displayName: 'Categories',
          shortDesc: 'Partner categories or tags',
          longDesc:
            'Categories or tags to classify and organize partners. The list of choices has at most the first 1000 categories; for another one, type its ID. Check it: a wrong ID can hit another category.',
        },
        active: {
          displayName: 'Active',
          shortDesc: 'Whether the partner is active',
          longDesc:
            'Set to false to archive the partner without deleting it, or true to unarchive it.',
        },
        comment: {
          displayName: 'Internal notes',
          shortDesc: 'Internal notes about the partner',
          longDesc: 'Internal notes or comments about the partner.',
        },
        lang: {
          displayName: 'Language',
          shortDesc: 'Preferred language',
          longDesc: 'Preferred language for communication with this partner.',
        },
        tz: {
          displayName: 'Timezone',
          shortDesc: 'Partner timezone',
          longDesc: 'Timezone where the partner is located.',
        },
        image_1920: {
          displayName: 'Profile image',
          shortDesc: 'Partner profile image',
          longDesc: 'Profile image for the partner (base64 encoded).',
        },
      },
    },

    list_partner_bank_accounts: {
      groups: ['Partners'],
      displayName: 'List partner bank accounts',
      shortDesc: 'List bank accounts of Odoo partners',
      longDesc:
        'Retrieves bank account records (res.partner.bank) from Odoo, including account number / IBAN, bank BIC, and bank country (resolved from res.bank).',
      options: {
        partner_id: {
          displayName: 'Partner',
          shortDesc: 'Filter by a single partner ID',
          longDesc:
            'Returns only bank accounts belonging to the specified partner. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
        partner_ids: {
          displayName: 'Partners',
          shortDesc: 'Filter by multiple partner IDs',
          longDesc:
            'Returns bank accounts belonging to any of the specified partner IDs. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
        include_archived: {
          displayName: 'Include archived',
          shortDesc: 'Include archived bank accounts',
          longDesc:
            'When true, includes archived bank accounts (passes active_test: false). Default is false.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of bank accounts to return per page',
          longDesc:
            'The maximum number of bank account records to return per page, from 1 to 1000. Default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of bank accounts to skip',
          longDesc:
            'The number of bank account records to skip before returning results, for pagination. Default is 0.',
        },
        fetch_all: {
          displayName: 'Fetch all',
          shortDesc: 'Automatically fetch all matching bank accounts',
          longDesc:
            'When true, automatically pages through matching bank accounts (up to 10,000 records) using limit as the page size. Concurrent edits during offset-based paging can shift page boundaries. Default is false.',
        },
      },
    },

    delete_partner: {
      groups: ['Partners'],
      displayName: 'Delete partner',
      shortDesc: 'Delete a partner record from Odoo',
      longDesc:
        'Permanently deletes a partner record from Odoo. This action cannot be undone. Consider archiving (setting active to false) instead if you need to preserve the record.',
      options: {
        partner_id: {
          displayName: 'Partner ID',
          shortDesc: 'ID of the partner to delete',
          longDesc:
            'The unique identifier of the partner record to delete from Odoo. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
        },
      },
    },
    create_lead: {
      groups: ['Leads'],
      displayName: 'Create lead',
      shortDesc: 'Create a new lead or opportunity in Odoo CRM',
      longDesc:
        'Creates a new lead or opportunity record in Odoo CRM with comprehensive contact, sales, and marketing information. Supports grouping related fields for better organization.',
      options: {
        name: {
          displayName: 'Opportunity',
          shortDesc: 'The name/title of the lead or opportunity',
          longDesc:
            'The main title or name that identifies this lead or opportunity. This is a required field that will be displayed in lead lists and reports.',
        },
        contact_name: {
          displayName: 'Contact name',
          shortDesc: 'Name of the contact person',
          longDesc: 'The full name of the primary contact person associated with this lead.',
        },
        partner_name: {
          displayName: 'Company name',
          shortDesc: 'Name of the customer company',
          longDesc: 'The name of the company or organization that this lead represents.',
        },
        contact_info: {
          displayName: 'Contact information',
          shortDesc: 'Contact details for the lead',
          longDesc:
            'Complete contact information including email addresses, phone numbers, job position, and website details.',
          type: {
            fields: {
              email_from: {
                displayName: 'Email',
                shortDesc: 'Primary email address',
                longDesc: 'The main email address for contacting this lead.',
              },
              email_cc: {
                displayName: 'Email CC',
                shortDesc: 'CC email addresses',
                longDesc: 'Additional email addresses that should be copied on communications.',
              },
              phone: {
                displayName: 'Phone',
                shortDesc: 'Primary phone number',
                longDesc: 'The main phone number for contacting this lead.',
              },
              mobile: {
                displayName: 'Phone number',
                shortDesc: 'Mobile phone number',
                longDesc: 'Mobile or cell phone number for the contact.',
              },
              function: {
                displayName: 'Job position',
                shortDesc: 'Job title or position of the contact',
                longDesc:
                  'The job title, role, or position of the contact person within their organization.',
              },
              website: {
                displayName: 'Website',
                shortDesc: 'Company or contact website',
                longDesc: 'The website URL for the company or contact.',
              },
            },
          },
        },
        address_info: {
          displayName: 'Address information',
          shortDesc: 'Address details for the lead',
          longDesc:
            'Complete address information including street address, city, state, country, and postal code.',
          type: {
            fields: {
              street: {
                displayName: 'Street',
                shortDesc: 'Street address',
                longDesc: 'The street address or first line of the address.',
              },
              street2: {
                displayName: 'Street2',
                shortDesc: 'Additional street address information',
                longDesc:
                  'Additional address information such as apartment number, suite, or building details.',
              },
              city: {
                displayName: 'City',
                shortDesc: 'City name',
                longDesc: 'The city or town name.',
              },
              zip: {
                displayName: 'Zip',
                shortDesc: 'Postal/ZIP code',
                longDesc: 'The postal code or ZIP code for the address.',
              },
              country_id: {
                displayName: 'Country',
                shortDesc: 'Country ID (use country record ID)',
                longDesc:
                  'The ID of the country record in Odoo. Use the appropriate country ID from your Odoo instance.',
              },
              state_id: {
                displayName: 'State',
                shortDesc: 'State/Province ID (use state record ID)',
                longDesc:
                  'The ID of the state or province record in Odoo. Use the appropriate state ID from your Odoo instance. The list of choices has at most the first 1000 states; for another one, type its ID. Check it: a wrong ID can hit another state.',
              },
            },
          },
        },
        sales_info: {
          displayName: 'Sales information',
          shortDesc: 'Sales-related details for the lead',
          longDesc:
            'Sales management information including assigned salesperson, team, stage, priority, and expected closing details.',
          type: {
            fields: {
              user_id: {
                displayName: 'Salesperson',
                shortDesc: 'ID of the assigned salesperson',
                longDesc:
                  'The ID of the user who is assigned as the salesperson for this lead. The list of choices has at most the first 1000 users; for another one, type its ID. Check it: a wrong ID can hit another user.',
              },
              team_id: {
                displayName: 'Sales team',
                shortDesc: 'ID of the sales team',
                longDesc: 'The ID of the sales team responsible for this lead.',
              },
              stage_id: {
                displayName: 'Stage',
                shortDesc: 'ID of the lead stage',
                longDesc: 'The ID of the current stage in the sales pipeline for this lead.',
              },
              priority: {
                displayName: 'Priority',
                shortDesc: 'Priority level',
                longDesc: 'The priority level for this lead, ranging from Low to Very High.',
              },
              probability: {
                displayName: 'Probability',
                shortDesc: 'Success probability (0-100)',
                longDesc:
                  'The estimated probability of closing this lead successfully, expressed as a percentage from 0 to 100.',
              },
              date_deadline: {
                displayName: 'Expected closing',
                shortDesc: 'Expected closing date',
                longDesc:
                  'The expected date when this lead or opportunity is anticipated to close.',
              },
            },
          },
        },
        marketing_info: {
          displayName: 'Marketing information',
          shortDesc: 'Marketing and source tracking information',
          longDesc:
            'Marketing campaign and lead source tracking information to understand how this lead was generated and acquired.',
          type: {
            fields: {
              campaign_id: {
                displayName: 'Campaign',
                shortDesc: 'ID of the marketing campaign',
                longDesc:
                  'The ID of the marketing campaign that generated this lead. The list of choices has at most the first 1000 campaigns; for another one, type its ID. Check it: a wrong ID can hit another campaign.',
              },
              medium_id: {
                displayName: 'Medium',
                shortDesc: 'ID of the marketing medium',
                longDesc:
                  'The ID of the marketing medium (such as email, social media, advertising) through which this lead was acquired.',
              },
              source_id: {
                displayName: 'Source',
                shortDesc: 'ID of the lead source',
                longDesc:
                  'The ID of the specific source that generated this lead. The list of choices has at most the first 1000 sources; for another one, type its ID. Check it: a wrong ID can hit another source.',
              },
              referred: {
                displayName: 'Referred by',
                shortDesc: 'Who referred this lead',
                longDesc: 'Information about who or what referred this lead to your organization.',
              },
            },
          },
        },
        activity_info: {
          displayName: 'Activity information',
          shortDesc: 'Next activity planning information',
          longDesc:
            'Information about the next planned activity or follow-up action for this lead.',
          type: {
            fields: {
              activity_summary: {
                displayName: 'Next activity summary',
                shortDesc: 'Summary of the next planned activity',
                longDesc:
                  'A brief description or summary of the next activity planned for this lead.',
              },
              activity_type_id: {
                displayName: 'Next activity type',
                shortDesc: 'ID of the activity type (Email, Call, Meeting, etc.)',
                longDesc:
                  'The ID of the type of activity planned next, such as Email, Call, Meeting, or Document review.',
              },
            },
          },
        },
        active: {
          displayName: 'Active',
          shortDesc: 'Whether the lead is active',
          longDesc:
            'Indicates whether this lead is currently active and should appear in standard views and reports.',
        },
        description: {
          displayName: 'Notes',
          shortDesc: 'Internal notes about the lead',
          longDesc:
            'Internal notes and comments about this lead. This information is for internal use and not visible to the customer.',
        },
        color: {
          displayName: 'Color index',
          shortDesc: 'Color index for UI display (0-11)',
          longDesc:
            'A color index (0-11) used for visual identification in the user interface. This helps with quick visual organization of leads.',
        },
        tag_ids: {
          displayName: 'Tags',
          shortDesc: 'List of tag IDs to associate with the lead',
          longDesc:
            'A list of tag IDs to categorize and organize this lead. Tags help with filtering and grouping leads. The list of choices has at most the first 1000 tags; for another one, type its ID. Check it: a wrong ID can hit another tag.',
        },
        partner_id: {
          displayName: 'Customer',
          shortDesc: 'ID of existing customer/partner record',
          longDesc:
            'The ID of an existing customer or partner record if this lead is associated with an existing contact. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
        },
        company_id: {
          displayName: 'Company',
          shortDesc: 'ID of the company (usually current user company)',
          longDesc:
            "The ID of the company record that owns this lead. Typically this is the current user's company.",
        },
        lang_code: {
          displayName: 'Language',
          shortDesc: 'Language code (e.g., en_US, fr_FR)',
          longDesc:
            'The preferred language code for communications with this lead (e.g., en_US for English, fr_FR for French).',
        },
        type: {
          displayName: 'Type',
          shortDesc: 'Whether this is a lead or opportunity',
          longDesc:
            'Specifies whether this record should be treated as a lead (early stage) or opportunity (qualified prospect).',
        },
        recurring_plan: {
          displayName: 'Recurring plan',
          shortDesc: 'ID of recurring plan if applicable',
          longDesc:
            'The ID of a recurring plan if this lead is associated with a subscription or recurring service.',
        },
        reveal_id: {
          displayName: 'Reveal ID',
          shortDesc: 'External reveal service ID',
          longDesc: 'An external identifier from a reveal service or lead intelligence platform.',
        },
        lead_mining_request_id: {
          displayName: 'Lead mining request',
          shortDesc: 'ID of lead mining request',
          longDesc: 'The ID of the lead mining request that generated this lead, if applicable.',
        },
        enrichment_done: {
          displayName: 'Enrichment done',
          shortDesc: 'Whether lead enrichment has been completed',
          longDesc:
            'Indicates whether automated lead enrichment (data enhancement) has been completed for this lead.',
        },
        email_bounce: {
          displayName: 'Bounce',
          shortDesc: 'Email bounce count',
          longDesc: "The number of email bounces recorded for this lead's email address.",
        },
        lost_reason: {
          displayName: 'Lost reason',
          shortDesc: 'ID of lost reason if lead was lost',
          longDesc: 'The ID of the reason why this lead was marked as lost, if applicable.',
        },
      },
    },
    get_lead: {
      groups: ['Leads'],
      displayName: 'Get lead',
      shortDesc: 'Retrieve a specific lead by ID with customizable fields.',
      longDesc:
        'Fetches detailed information about a specific lead from Odoo CRM. Allows you to specify which fields to retrieve, with common fields like ID, name, email, contact name, and partner name selected by default.',
      options: {
        lead_id: {
          displayName: 'Lead ID',
          shortDesc: 'The ID of the lead to retrieve',
          longDesc:
            'The unique identifier of the lead record in Odoo CRM. The list of choices has at most the first 1000 leads; for another one, type its ID.',
        },
        fields: {
          displayName: 'Fields',
          shortDesc: 'Fields to retrieve',
          longDesc:
            'List of field names to retrieve from the lead record. Common fields are pre-selected.',
        },
      },
    },

    list_companies: {
      groups: ['Companies'],
      displayName: 'List companies',
      shortDesc: 'List companies with filtering, sorting, and pagination options.',
      longDesc:
        'Retrieves a list of companies from Odoo with support for comparison and set filters, archived records, sorting, and pagination. Returns company information including display name, email, phone, and website.',
      options: {
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of companies to return per page',
          longDesc:
            'The maximum number of company records to return per page, from 1 to 10000 (or 0 for default 50). Use offset to page through additional results, or enable Fetch all.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of companies to skip',
          longDesc:
            'The number of company records to skip before starting to return results. Used for pagination. Default is 0.',
        },
        fetch_all: {
          displayName: 'Fetch all',
          shortDesc: 'Automatically fetch all matching companies',
          longDesc:
            'When true, automatically pages through matching company records (up to 10,000 records) using limit as the page size. Concurrent edits during offset-based paging can shift page boundaries. Default is false.',
        },
        include_archived: {
          displayName: 'Include archived',
          shortDesc: 'Include archived companies',
          longDesc:
            'When true, includes archived companies (passes active_test: false) and includes the active field in returned records so callers can detect deactivated companies. Default is false.',
        },
        fields: {
          displayName: 'Fields',
          shortDesc: 'Fields to retrieve',
          longDesc:
            'List of field names to retrieve from each company record. Common fields are pre-selected.',
        },
        sort: {
          displayName: 'Sort',
          shortDesc: 'Sorting configuration',
          longDesc: 'Specify the field and direction to sort the results.',
          type: {
            fields: {
              field: {
                displayName: 'Field',
                shortDesc: 'Field to sort by',
                longDesc: 'The field name to sort the results by.',
              },
              direction: {
                displayName: 'Direction',
                shortDesc: 'Sort direction',
                longDesc: 'The direction to sort the results - ascending or descending.',
              },
            },
          },
        },
        filter: {
          displayName: 'Filter',
          shortDesc: 'Filter criteria',
          longDesc: 'List of filter conditions to apply to the query.',
          type: {
            element_type: {
              fields: {
                field: {
                  displayName: 'Field',
                  shortDesc: 'Field to filter by',
                  longDesc: 'The field name to apply the filter condition to.',
                },
                searchType: {
                  displayName: 'Search type',
                  shortDesc: 'Comparison or set operator',
                  longDesc:
                    'The operator to apply: =, !=, <, <=, >, >=, like, ilike, in, or not in.',
                },
                value: {
                  displayName: 'Value',
                  shortDesc: 'Filter value',
                  longDesc:
                    'The value to compare against the field (pass a list of values for in and not in).',
                },
              },
            },
          },
        },
      },
    },

    list_leads: {
      groups: ['Leads'],
      displayName: 'List leads',
      shortDesc: 'List leads with filtering, sorting, and pagination options.',
      longDesc:
        'Retrieves a list of leads from Odoo CRM with support for comparison and set filters, archived records, sorting, and pagination. Returns lead information including ID, name, email, contact name, and partner name.',
      options: {
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of leads to return per page',
          longDesc:
            'The maximum number of lead records to return per page, from 1 to 10000 (or 0 for default 50). Use offset to page through additional results, or enable Fetch all.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of leads to skip',
          longDesc:
            'The number of lead records to skip before starting to return results. Used for pagination. Default is 0.',
        },
        fetch_all: {
          displayName: 'Fetch all',
          shortDesc: 'Automatically fetch all matching leads',
          longDesc:
            'When true, automatically pages through matching lead records (up to 10,000 records) using limit as the page size. Concurrent edits during offset-based paging can shift page boundaries. Default is false.',
        },
        include_archived: {
          displayName: 'Include archived',
          shortDesc: 'Include archived leads',
          longDesc:
            'When true, includes archived leads (passes active_test: false) and includes the active field in returned records so callers can detect deactivated leads. Default is false.',
        },
        fields: {
          displayName: 'Fields',
          shortDesc: 'Fields to retrieve',
          longDesc:
            'List of field names to retrieve from each lead record. Common fields are pre-selected.',
        },
        sort: {
          displayName: 'Sort',
          shortDesc: 'Sorting configuration',
          longDesc: 'Specify the field and direction to sort the results.',
          type: {
            fields: {
              field: {
                displayName: 'Field',
                shortDesc: 'Field to sort by',
                longDesc: 'The field name to sort the results by.',
              },
              direction: {
                displayName: 'Direction',
                shortDesc: 'Sort direction',
                longDesc: 'The direction to sort the results - ascending or descending.',
              },
            },
          },
        },
        filter: {
          displayName: 'Filter',
          shortDesc: 'Filter criteria',
          longDesc: 'List of filter conditions to apply to the query.',
          type: {
            element_type: {
              fields: {
                field: {
                  displayName: 'Field',
                  shortDesc: 'Field to filter by',
                  longDesc: 'The field name to apply the filter condition to.',
                },
                searchType: {
                  displayName: 'Search type',
                  shortDesc: 'Comparison or set operator',
                  longDesc:
                    'The operator to apply: =, !=, <, <=, >, >=, like, ilike, in, or not in.',
                },
                value: {
                  displayName: 'Value',
                  shortDesc: 'Filter value',
                  longDesc:
                    'The value to compare against the field (pass a list of values for in and not in).',
                },
              },
            },
          },
        },
      },
    },

    list_partners: {
      groups: ['Partners'],
      displayName: 'List partners',
      shortDesc: 'List partners with filtering, sorting, and pagination options.',
      longDesc:
        'Retrieves a list of partners from Odoo with support for comparison and set filters, archived records, role filtering, sorting, and pagination. Returns partner information including ID, display name, and email.',
      options: {
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of partners to return per page',
          longDesc:
            'The maximum number of partner records to return per page, from 1 to 10000 (or 0 for default 50). Use offset to page through additional results, or enable Fetch all.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of partners to skip',
          longDesc:
            'The number of partner records to skip before starting to return results. Used for pagination. Default is 0.',
        },
        fetch_all: {
          displayName: 'Fetch all',
          shortDesc: 'Automatically fetch all matching partners',
          longDesc:
            'When true, automatically pages through matching partner records (up to 10,000 records) using limit as the page size. Concurrent edits during offset-based paging can shift page boundaries. Default is false.',
        },
        include_archived: {
          displayName: 'Include archived',
          shortDesc: 'Include archived partners',
          longDesc:
            'When true, includes archived partners (passes active_test: false) and includes the active field in returned records so callers can detect deactivated partners. Default is false.',
        },
        fields: {
          displayName: 'Fields',
          shortDesc: 'Fields to retrieve',
          longDesc:
            'List of field names to retrieve from each partner record. Common fields are pre-selected.',
        },
        role: {
          displayName: 'Role',
          shortDesc: 'Only customers or only vendors',
          longDesc:
            'Lists only customers (matches customer_rank > 0 or sale_order_ids != false) or only vendors (matches supplier_rank > 0 or purchase_line_ids != false). Because Odoo raises supplier_rank and customer_rank only when a bill, invoice, or order exists, newly created partners without any bill, invoice, or order yet are not matched. Needs the Invoicing, Sales or Purchase app in Odoo.',
        },
        sort: {
          displayName: 'Sort',
          shortDesc: 'Sorting configuration',
          longDesc: 'Specify the field and direction to sort the results.',
          type: {
            fields: {
              field: {
                displayName: 'Field',
                shortDesc: 'Field to sort by',
                longDesc: 'The field name to sort the results by.',
              },
              direction: {
                displayName: 'Direction',
                shortDesc: 'Sort direction',
                longDesc: 'The direction to sort the results - ascending or descending.',
              },
            },
          },
        },
        filter: {
          displayName: 'Filter',
          shortDesc: 'Filter criteria',
          longDesc: 'List of filter conditions to apply to the query.',
          type: {
            element_type: {
              fields: {
                field: {
                  displayName: 'Field',
                  shortDesc: 'Field to filter by',
                  longDesc: 'The field name to apply the filter condition to.',
                },
                searchType: {
                  displayName: 'Search type',
                  shortDesc: 'Comparison or set operator',
                  longDesc:
                    'The operator to apply: =, !=, <, <=, >, >=, like, ilike, in, or not in.',
                },
                value: {
                  displayName: 'Value',
                  shortDesc: 'Filter value',
                  longDesc:
                    'The value to compare against the field (pass a list of values for in and not in).',
                },
              },
            },
          },
        },
      },
    },

    update_lead: {
      groups: ['Leads'],
      displayName: 'Update lead',
      shortDesc: 'Update an existing lead with new information.',
      longDesc:
        'Updates an existing lead in Odoo CRM with new information. Supports updating contact information, address details, sales information, marketing data, and activity details. All fields are optional except the lead ID.',
      options: {
        lead_id: {
          displayName: 'Lead ID',
          shortDesc: 'The ID of the lead to update',
          longDesc:
            'The unique identifier of the lead record to update in Odoo CRM. The list of choices has at most the first 1000 leads; for another one, type its ID. Check it: a wrong ID can hit another lead.',
        },
        name: {
          displayName: 'Name',
          shortDesc: 'Lead title or subject',
          longDesc: 'The title or subject of the lead.',
        },
        contact_name: {
          displayName: 'Contact name',
          shortDesc: 'Name of the contact person',
          longDesc: 'The name of the primary contact person for this lead.',
        },
        partner_name: {
          displayName: 'Partner name',
          shortDesc: 'Name of the partner/company',
          longDesc: 'The name of the partner or company associated with this lead.',
        },
        contact_info: {
          displayName: 'Contact information',
          shortDesc: 'Contact details for the lead',
          longDesc: 'Email addresses, phone number, job function, and website information.',
          type: {
            fields: {
              email_from: {
                displayName: 'Email',
                shortDesc: 'Primary email address',
                longDesc: 'The primary email address of the contact.',
              },
              email_cc: {
                displayName: 'CC email',
                shortDesc: 'CC email addresses',
                longDesc: 'Additional email addresses to include in communications.',
              },
              phone: {
                displayName: 'Phone',
                shortDesc: 'Phone number',
                longDesc: 'The phone number of the contact.',
              },
              function: {
                displayName: 'Job function',
                shortDesc: 'Job title or function',
                longDesc: 'The job title or function of the contact person.',
              },
              website: {
                displayName: 'Website',
                shortDesc: 'Website URL',
                longDesc: 'The website URL of the contact or company.',
              },
            },
          },
        },
        address_info: {
          displayName: 'Address information',
          shortDesc: 'Address details for the lead',
          longDesc: 'Street address, city, postal code, country, and state information.',
          type: {
            fields: {
              street: {
                displayName: 'Street',
                shortDesc: 'Street address',
                longDesc: 'The street address of the contact.',
              },
              street2: {
                displayName: 'Street 2',
                shortDesc: 'Additional address line',
                longDesc: 'Additional address information (apartment, suite, etc.).',
              },
              city: {
                displayName: 'City',
                shortDesc: 'City name',
                longDesc: 'The city of the contact address.',
              },
              zip: {
                displayName: 'ZIP code',
                shortDesc: 'Postal/ZIP code',
                longDesc: 'The postal or ZIP code of the contact address.',
              },
              country_id: {
                displayName: 'Country',
                shortDesc: 'Country selection',
                longDesc: 'The country of the contact address.',
              },
              state_id: {
                displayName: 'State',
                shortDesc: 'State/province selection',
                longDesc:
                  'The state or province of the contact address. The list of choices has at most the first 1000 states; for another one, type its ID. Check it: a wrong ID can hit another state.',
              },
            },
          },
        },
        sales_info: {
          displayName: 'Sales information',
          shortDesc: 'Sales-related details for the lead',
          longDesc:
            'Salesperson assignment, team, stage, priority, probability, and deadline information.',
          type: {
            fields: {
              user_id: {
                displayName: 'Salesperson',
                shortDesc: 'Assigned salesperson',
                longDesc:
                  'The salesperson assigned to this lead. The list of choices has at most the first 1000 users; for another one, type its ID. Check it: a wrong ID can hit another user.',
              },
              team_id: {
                displayName: 'Sales team',
                shortDesc: 'Assigned sales team',
                longDesc: 'The sales team responsible for this lead.',
              },
              stage_id: {
                displayName: 'Stage',
                shortDesc: 'Current stage of the lead',
                longDesc: 'The current stage or phase of the lead in the sales process.',
              },
              priority: {
                displayName: 'Priority',
                shortDesc: 'Lead priority level',
                longDesc: 'The priority level of this lead (Low, Medium, High, Very High).',
              },
              probability: {
                displayName: 'Probability',
                shortDesc: 'Success probability percentage',
                longDesc: 'The estimated probability of converting this lead (0-100%).',
              },
              date_deadline: {
                displayName: 'Deadline',
                shortDesc: 'Expected closing date',
                longDesc: 'The expected date for closing this lead.',
              },
            },
          },
        },
        marketing_info: {
          displayName: 'Marketing information',
          shortDesc: 'Marketing campaign and source details',
          longDesc:
            'Information about the marketing campaign, medium, source, and referral that generated this lead.',
          type: {
            fields: {
              campaign_id: {
                displayName: 'Campaign',
                shortDesc: 'Marketing campaign',
                longDesc:
                  'The marketing campaign that generated this lead. The list of choices has at most the first 1000 campaigns; for another one, type its ID. Check it: a wrong ID can hit another campaign.',
              },
              medium_id: {
                displayName: 'Medium',
                shortDesc: 'Marketing medium',
                longDesc: 'The marketing medium used (email, social media, etc.).',
              },
              source_id: {
                displayName: 'Source',
                shortDesc: 'Marketing source',
                longDesc:
                  'The specific source that generated this lead. The list of choices has at most the first 1000 sources; for another one, type its ID. Check it: a wrong ID can hit another source.',
              },
              referred: {
                displayName: 'Referred by',
                shortDesc: 'Referral source',
                longDesc: 'Information about who or what referred this lead.',
              },
            },
          },
        },
        activity_info: {
          displayName: 'Activity information',
          shortDesc: 'Next activity details',
          longDesc: 'Information about the next planned activity for this lead.',
          type: {
            fields: {
              activity_summary: {
                displayName: 'Activity summary',
                shortDesc: 'Summary of next activity',
                longDesc: 'A brief summary of the next planned activity.',
              },
              activity_type_id: {
                displayName: 'Activity type',
                shortDesc: 'Type of next activity',
                longDesc: 'The type of the next planned activity (call, meeting, email, etc.).',
              },
            },
          },
        },
        active: {
          displayName: 'Active',
          shortDesc: 'Whether the lead is active',
          longDesc: 'Set to false to archive the lead without deleting it.',
        },
        description: {
          displayName: 'Description',
          shortDesc: 'Lead description or notes',
          longDesc: 'Additional notes or description about the lead.',
        },
        color: {
          displayName: 'Color',
          shortDesc: 'Color code for the lead',
          longDesc: 'A color code to visually distinguish this lead in the interface.',
        },
        tag_ids: {
          displayName: 'Tags',
          shortDesc: 'Tags to categorize the lead',
          longDesc:
            'List of tags to help categorize and organize this lead. The list of choices has at most the first 1000 tags; for another one, type its ID. Check it: a wrong ID can hit another tag.',
        },
        partner_id: {
          displayName: 'Partner',
          shortDesc: 'Associated partner record',
          longDesc:
            'Link this lead to an existing partner/customer record. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
        },
        company_id: {
          displayName: 'Company',
          shortDesc: 'Company that owns this lead',
          longDesc: 'The company that owns this lead record.',
        },
        type: {
          displayName: 'Type',
          shortDesc: 'Lead or opportunity',
          longDesc: 'Whether this record is a lead or has been converted to an opportunity.',
        },
        email_bounce: {
          displayName: 'Email bounce count',
          shortDesc: 'Number of email bounces',
          longDesc: 'The number of times emails to this contact have bounced.',
        },
        lost_reason: {
          displayName: 'Lost reason',
          shortDesc: 'Reason for losing the lead',
          longDesc: 'The reason why this lead was marked as lost.',
        },
        lang_code: {
          displayName: 'Language',
          shortDesc: 'Preferred language',
          longDesc: 'The preferred language for communicating with this contact.',
        },
      },
    },

    delete_lead: {
      groups: ['Leads'],
      displayName: 'Delete lead',
      shortDesc: 'Delete a lead from Odoo CRM.',
      longDesc:
        'Permanently deletes a lead record from Odoo CRM. This action cannot be undone. Consider archiving the lead instead by setting it as inactive.',
      options: {
        lead_id: {
          displayName: 'Lead ID',
          shortDesc: 'The ID of the lead to delete',
          longDesc:
            'The unique identifier of the lead record to permanently delete from Odoo CRM. The list of choices has at most the first 1000 leads; for another one, type its ID. Check it: a wrong ID can hit another lead.',
        },
      },
    },

    // Locales for inventory, purchase, sales and product actions

    list_transfers: {
      groups: ['Inventory'],
      displayName: 'List transfers',
      shortDesc: 'List receipts, deliveries and internal transfers.',
      longDesc:
        'Lists transfers (receipts from vendors, deliveries to customers and internal transfers), most recently scheduled first, without their stock moves. Use "Get transfer" for the products of a transfer.',
      options: {
        transfer_type: {
          displayName: 'Transfer type',
          shortDesc: 'Only transfers of this type',
          longDesc:
            'Lists only receipts, deliveries or internal transfers. Leave it empty to list all of them.',
        },
        state: {
          displayName: 'Status',
          shortDesc: 'Only transfers in this status',
          longDesc:
            'Lists only the transfers in this status, as "Ready" for the transfers that can be validated.',
        },
        partner_id: {
          displayName: 'Partner',
          shortDesc: 'Only transfers of this partner',
          longDesc:
            'Lists only the transfers from or to this vendor or customer. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
        origin: {
          displayName: 'Source document',
          shortDesc: 'Only transfers whose source document contains this text',
          longDesc:
            'Lists only the transfers whose source document contains this text, as "P00001" for the receipts of a purchase order.',
        },
        scheduled_from: {
          displayName: 'Scheduled from',
          shortDesc: 'Only transfers scheduled at or after this time',
          longDesc: 'Lists only the transfers scheduled at or after this date and time.',
        },
        scheduled_to: {
          displayName: 'Scheduled to',
          shortDesc: 'Only transfers scheduled at or before this time',
          longDesc: 'Lists only the transfers scheduled at or before this date and time.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of transfers to return',
          longDesc: 'The maximum number of transfers to return, from 1 to 1000. The default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of transfers to skip',
          longDesc:
            'The number of transfers to skip before the first one returned, for paging. The default is 0.',
        },
      },
    },

    get_transfer: {
      groups: ['Inventory'],
      displayName: 'Get transfer',
      shortDesc: 'Get a transfer with its products and quantities.',
      longDesc:
        'Returns a transfer (a receipt, a delivery or an internal transfer) with its stock moves: for each product, the quantity to move ("product_uom_qty"), the quantity moved ("quantity") and whether it is picked.',
      options: {
        transfer_id: {
          displayName: 'Transfer',
          shortDesc: 'The transfer to get',
          longDesc:
            'The transfer to get, as "WH/IN/00001". The list of choices has at most the 1000 most recent transfers; for another one, type its ID.',
        },
      },
    },

    validate_transfer: {
      groups: ['Inventory'],
      displayName: 'Validate transfer',
      shortDesc: 'Validate a transfer, and update the stock.',
      longDesc:
        'Validates a transfer as the "Validate" button in Odoo does: its products are moved and the stock is updated. Without quantities, the products are moved with the quantities of the transfer. With quantities, only the listed products are moved, with the given quantities; what is not moved goes to a backorder, unless no backorder is wanted. Needs Odoo 17 or later with quantities. Returns the transfer with its stock moves and its backorders.',
      options: {
        transfer_id: {
          displayName: 'Transfer',
          shortDesc: 'The transfer to validate',
          longDesc:
            'The transfer to validate, as "WH/IN/00001". It cannot be done or cancelled. The list of choices has at most the 1000 most recent transfers; for another one, type its ID. Check it: a wrong ID can hit another transfer.',
        },
        quantities: {
          displayName: 'Quantities',
          shortDesc: 'The quantities moved, for a partial transfer',
          longDesc:
            'The quantities moved of the products of the transfer, as for a partial receipt. Only the listed products are moved; leave it empty to move all products with the quantities of the transfer.',
          type: {
            element_type: {
              fields: {
                product_id: {
                  displayName: 'Product',
                  shortDesc: 'A product of the transfer',
                  longDesc:
                    'A product of the transfer. Each product can be listed once. The list of choices has at most the first 1000 products; for another one, type its ID.',
                },
                quantity: {
                  displayName: 'Quantity',
                  shortDesc: 'The quantity moved',
                  longDesc:
                    'The quantity of the product moved, in the unit of measure of the transfer.',
                },
              },
            },
          },
        },
        backorder: {
          displayName: 'Backorder',
          shortDesc: 'What happens to the quantities not moved',
          longDesc:
            'Whether the quantities that are not moved go to a backorder, a new transfer for the rest (the default), or are cancelled.',
        },
      },
    },

    list_purchase_orders: {
      groups: ['Purchase'],
      displayName: 'List purchase orders',
      shortDesc: 'List purchase orders and requests for quotation.',
      longDesc:
        'Lists purchase orders and requests for quotation, most recent first, without their lines and receipts. Use "Get purchase order" for the lines and receipts of an order.',
      options: {
        state: {
          displayName: 'Status',
          shortDesc: 'Only orders in this status',
          longDesc:
            'Lists only the orders in this status, as "Purchase order" for the confirmed orders.',
        },
        partner_id: {
          displayName: 'Vendor',
          shortDesc: 'Only orders of this vendor',
          longDesc:
            'Lists only the orders of this vendor. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
        receipt_status: {
          displayName: 'Receipt status',
          shortDesc: 'Only orders received to this extent',
          longDesc:
            'Lists only the confirmed orders that are not received, partially received or fully received.',
        },
        reference: {
          displayName: 'Reference',
          shortDesc: 'Only orders with a reference that contains this text',
          longDesc:
            'Lists only the orders whose reference (as "P00001"), vendor reference or source document contains this text.',
        },
        ordered_from: {
          displayName: 'Ordered from',
          shortDesc: 'Only orders dated at or after this time',
          longDesc: 'Lists only the orders whose order date is at or after this date and time.',
        },
        ordered_to: {
          displayName: 'Ordered to',
          shortDesc: 'Only orders dated at or before this time',
          longDesc: 'Lists only the orders whose order date is at or before this date and time.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of orders to return',
          longDesc: 'The maximum number of orders to return, from 1 to 1000. The default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of orders to skip',
          longDesc:
            'The number of orders to skip before the first one returned, for paging. The default is 0.',
        },
      },
    },

    get_purchase_order: {
      groups: ['Purchase'],
      displayName: 'Get purchase order',
      shortDesc: 'Get a purchase order with its lines and receipts.',
      longDesc:
        'Returns a purchase order or request for quotation with its lines (the products, the quantities ordered and received, and the prices) and its receipts (the transfers that receive its products).',
      options: {
        purchase_order_id: {
          displayName: 'Purchase order',
          shortDesc: 'The purchase order to get',
          longDesc:
            'The purchase order or request for quotation to get, as "P00001". The list of choices has at most the 1000 most recent purchase orders; for another one, type its ID.',
        },
      },
    },

    create_purchase_order: {
      groups: ['Purchase'],
      displayName: 'Create purchase order',
      shortDesc: 'Create a request for quotation, and confirm it as a purchase order.',
      longDesc:
        'Creates a request for quotation for a vendor, with a line for each product to buy, and confirms it as a purchase order if requested; a confirmed order creates its receipts. Returns the order with its lines and receipts.',
      options: {
        partner_id: {
          displayName: 'Vendor',
          shortDesc: 'The vendor to buy from',
          longDesc:
            'The vendor (a partner) to buy the products from. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
        },
        lines: {
          displayName: 'Lines',
          shortDesc: 'The products to buy',
          longDesc:
            'The products to buy, with their quantities and, optionally, prices. At least one line is needed.',
          type: {
            element_type: {
              fields: {
                product_id: {
                  displayName: 'Product',
                  shortDesc: 'The product to buy',
                  longDesc:
                    'The product (variant) to buy. The list of choices has at most the first 1000 products; for another one, type its ID. Check it: a wrong ID can hit another product.',
                },
                quantity: {
                  displayName: 'Quantity',
                  shortDesc: 'The quantity to buy',
                  longDesc:
                    "The quantity to buy, in the product's purchase unit of measure; more than zero.",
                },
                price_unit: {
                  displayName: 'Unit price',
                  shortDesc: 'The price of one unit',
                  longDesc:
                    "The price of one unit. Leave it empty to use the vendor's price of the product in Odoo.",
                },
                description: {
                  displayName: 'Description',
                  shortDesc: 'The description of the line',
                  longDesc:
                    'The description of the line. Leave it empty to use the name of the product.',
                },
                date_planned: {
                  displayName: 'Expected arrival',
                  shortDesc: 'When the product is expected to arrive',
                  longDesc:
                    "The date and time when the product is expected to arrive. Leave it empty to use the vendor's lead time.",
                },
              },
            },
          },
        },
        company_id: {
          displayName: 'Company',
          shortDesc: 'The company for the purchase order',
          longDesc:
            "The company that the purchase order belongs to. Leave it empty to use the connection user's default company in Odoo.",
        },
        warehouse_id: {
          displayName: 'Warehouse',
          shortDesc: 'The warehouse to receive the order into',
          longDesc:
            "The warehouse (ID, short code, or name) whose incoming receipt operation type is used to receive the order. All-digit strings are treated as IDs, and short code matches take precedence over name matches. When company is empty, the warehouse must belong to the connection user's default company. Leave it empty (along with receipt operation type) to use Odoo's default receiving warehouse.",
        },
        picking_type_id: {
          displayName: 'Receipt operation type',
          shortDesc: 'The incoming operation type for receiving the order',
          longDesc:
            "The incoming operation type (stock.picking.type) used to receive the purchase order. When company is empty, the operation type must belong to the connection user's default company. Leave it empty (along with warehouse) to use Odoo's default receipt operation type.",
        },
        partner_ref: {
          displayName: 'Vendor reference',
          shortDesc: "The vendor's reference of the order",
          longDesc: "The vendor's reference of the order, as the number of the vendor's quotation.",
        },
        origin: {
          displayName: 'Source document',
          shortDesc: 'The document that the order comes from',
          longDesc: 'The reference of the document that the order comes from, as a sales order.',
        },
        notes: {
          displayName: 'Terms and conditions',
          shortDesc: 'The terms and conditions of the order',
          longDesc: 'The terms and conditions of the order, as shown on it.',
        },
        confirm: {
          displayName: 'Confirm',
          shortDesc: 'Confirm the order',
          longDesc:
            'Confirms the request for quotation as a purchase order, which creates its receipts. When the order cannot be confirmed, the error gives the ID of the request for quotation that was created.',
        },
      },
    },

    confirm_purchase_order: {
      groups: ['Purchase'],
      displayName: 'Confirm purchase order',
      shortDesc: 'Confirm a request for quotation as a purchase order.',
      longDesc:
        'Confirms a request for quotation as a purchase order, as the "Confirm order" button in Odoo does, which creates its receipts. An order above the company\'s limit for a second approval stays in the status "To approve" until a manager approves it in Odoo. Returns the order with its lines and receipts.',
      options: {
        purchase_order_id: {
          displayName: 'Purchase order',
          shortDesc: 'The request for quotation to confirm',
          longDesc:
            'The request for quotation to confirm, as "P00001". The list of choices has at most the 1000 most recent purchase orders; for another one, type its ID. Check it: a wrong ID can hit another purchase order.',
        },
      },
    },

    list_sale_orders: {
      groups: ['Sales'],
      displayName: 'List sales orders',
      shortDesc: 'List sales orders and quotations.',
      longDesc:
        'Lists sales orders and quotations, most recent first, without their lines and deliveries. Use "Get sales order" for the lines and deliveries of an order.',
      options: {
        state: {
          displayName: 'Status',
          shortDesc: 'Only orders in this status',
          longDesc:
            'Lists only the orders in this status, as "Sales order" for the confirmed orders.',
        },
        partner_id: {
          displayName: 'Customer',
          shortDesc: 'Only orders of this customer',
          longDesc:
            'Lists only the orders of this customer. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
        delivery_status: {
          displayName: 'Delivery status',
          shortDesc: 'Only orders delivered to this extent',
          longDesc:
            'Lists only the confirmed orders that are not delivered, started, partially delivered or fully delivered.',
        },
        reference: {
          displayName: 'Reference',
          shortDesc: 'Only orders with a reference that contains this text',
          longDesc:
            'Lists only the orders whose reference (as "S00001"), customer\'s reference or source document contains this text.',
        },
        ordered_from: {
          displayName: 'Ordered from',
          shortDesc: 'Only orders dated at or after this time',
          longDesc: 'Lists only the orders whose order date is at or after this date and time.',
        },
        ordered_to: {
          displayName: 'Ordered to',
          shortDesc: 'Only orders dated at or before this time',
          longDesc: 'Lists only the orders whose order date is at or before this date and time.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of orders to return',
          longDesc: 'The maximum number of orders to return, from 1 to 1000. The default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of orders to skip',
          longDesc:
            'The number of orders to skip before the first one returned, for paging. The default is 0.',
        },
      },
    },

    get_sale_order: {
      groups: ['Sales'],
      displayName: 'Get sales order',
      shortDesc: 'Get a sales order with its lines and deliveries.',
      longDesc:
        'Returns a sales order or quotation with its lines (the products, the quantities ordered and delivered, and the prices) and its deliveries (the transfers that deliver its products).',
      options: {
        sale_order_id: {
          displayName: 'Sales order',
          shortDesc: 'The sales order to get',
          longDesc:
            'The sales order or quotation to get, as "S00001". The list of choices has at most the 1000 most recent sales orders; for another one, type its ID.',
        },
      },
    },

    create_sale_order: {
      groups: ['Sales'],
      displayName: 'Create sales order',
      shortDesc: 'Create a quotation, and confirm it as a sales order.',
      longDesc:
        'Creates a quotation for a customer, with a line for each product to sell, and confirms it as a sales order if requested; a confirmed order creates its deliveries. Returns the order with its lines and deliveries.',
      options: {
        partner_id: {
          displayName: 'Customer',
          shortDesc: 'The customer to sell to',
          longDesc:
            'The customer (a partner) to sell the products to. The list of choices has at most the first 1000 partners; for another one, type its ID. Check it: a wrong ID can hit another partner.',
        },
        lines: {
          displayName: 'Lines',
          shortDesc: 'The products to sell',
          longDesc:
            'The products to sell, with their quantities and, optionally, prices. At least one line is needed.',
          type: {
            element_type: {
              fields: {
                product_id: {
                  displayName: 'Product',
                  shortDesc: 'The product to sell',
                  longDesc:
                    'The product (variant) to sell. The list of choices has at most the first 1000 products; for another one, type its ID. Check it: a wrong ID can hit another product.',
                },
                quantity: {
                  displayName: 'Quantity',
                  shortDesc: 'The quantity to sell',
                  longDesc:
                    "The quantity to sell, in the product's unit of measure; more than zero.",
                },
                price_unit: {
                  displayName: 'Unit price',
                  shortDesc: 'The price of one unit',
                  longDesc:
                    "The price of one unit. Leave it empty to use the price of the customer's pricelist.",
                },
                discount: {
                  displayName: 'Discount (%)',
                  shortDesc: 'The discount of the line, in percent',
                  longDesc: 'The discount of the line, as a percentage from 0 to 100.',
                },
                description: {
                  displayName: 'Description',
                  shortDesc: 'The description of the line',
                  longDesc:
                    'The description of the line. Leave it empty to use the name of the product.',
                },
              },
            },
          },
        },
        company_id: {
          displayName: 'Company',
          shortDesc: 'The company for the sales order',
          longDesc:
            "The company that the sales order belongs to. Leave it empty to use the connection user's default company in Odoo.",
        },
        warehouse_id: {
          displayName: 'Warehouse',
          shortDesc: 'The warehouse to fulfill the order from',
          longDesc:
            "The fulfillment warehouse (ID, short code, or name) for the sales order. All-digit strings are treated as IDs, and short code matches take precedence over name matches. When company is empty, the warehouse must belong to the connection user's default company. Leave it empty to use Odoo's default warehouse for the user and company.",
        },
        client_order_ref: {
          displayName: 'Customer reference',
          shortDesc: "The customer's reference of the order",
          longDesc:
            "The customer's reference of the order, as the number of the customer's purchase order.",
        },
        origin: {
          displayName: 'Source document',
          shortDesc: 'The document that the order comes from',
          longDesc: 'The reference of the document that the order comes from.',
        },
        commitment_date: {
          displayName: 'Delivery date',
          shortDesc: 'The delivery date promised to the customer',
          longDesc:
            'The date and time of delivery promised to the customer. Leave it empty to deliver as soon as possible.',
        },
        note: {
          displayName: 'Terms and conditions',
          shortDesc: 'The terms and conditions of the order',
          longDesc: 'The terms and conditions of the order, as shown on it.',
        },
        confirm: {
          displayName: 'Confirm',
          shortDesc: 'Confirm the order',
          longDesc:
            'Confirms the quotation as a sales order, which creates its deliveries. When the order cannot be confirmed, the error gives the ID of the quotation that was created.',
        },
      },
    },

    confirm_sale_order: {
      groups: ['Sales'],
      displayName: 'Confirm sales order',
      shortDesc: 'Confirm a quotation as a sales order.',
      longDesc:
        'Confirms a quotation as a sales order, as the "Confirm" button in Odoo does, which creates its deliveries. Returns the order with its lines and deliveries.',
      options: {
        sale_order_id: {
          displayName: 'Sales order',
          shortDesc: 'The quotation to confirm',
          longDesc:
            'The quotation to confirm, as "S00001". The list of choices has at most the 1000 most recent sales orders; for another one, type its ID. Check it: a wrong ID can hit another sales order.',
        },
      },
    },

    get_stock_on_hand: {
      groups: ['Inventory'],
      displayName: 'Get stock on hand',
      shortDesc: 'Get the quantities of products in stock, by location.',
      longDesc:
        'Returns the stock in the internal locations of the warehouses: an entry for each product, location, lot and package, with the quantity on hand, the quantity reserved for transfers and the quantity available.',
      options: {
        product_id: {
          displayName: 'Product',
          shortDesc: 'Only the stock of this product',
          longDesc:
            'Returns only the stock of this product. Leave it empty for all products. The list of choices has at most the first 1000 products; for another one, type its ID.',
        },
        location_id: {
          displayName: 'Location',
          shortDesc: 'Only the stock in this location',
          longDesc:
            'Returns only the stock in this location, as "WH/Stock". Leave it empty for all internal locations. The list of choices has at most the first 1000 locations; for another one, type its ID.',
        },
        include_sublocations: {
          displayName: 'Include sublocations',
          shortDesc: 'Include the locations inside the location',
          longDesc:
            'Includes the stock in the locations inside the location, as "WH/Stock/Shelf 1" in "WH/Stock". The default is true.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of entries to return',
          longDesc: 'The maximum number of entries to return, from 1 to 1000. The default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of entries to skip',
          longDesc:
            'The number of entries to skip before the first one returned, for paging. The default is 0.',
        },
      },
    },

    list_products: {
      groups: ['Products'],
      displayName: 'List products',
      shortDesc: 'List products, with their prices and quantities in stock.',
      longDesc:
        'Lists products (each variant of a product separately) by internal reference and name, with their prices and their quantities on hand, forecast and free to use in all warehouses.',
      options: {
        search: {
          displayName: 'Search',
          shortDesc: 'Only products whose name, reference or barcode contains this text',
          longDesc:
            'Lists only the products whose name, internal reference or barcode contains this text.',
        },
        kind: {
          displayName: 'Product type',
          shortDesc: 'Only goods or only services',
          longDesc: 'Lists only goods or only services. Leave it empty to list all products.',
        },
        include_archived: {
          displayName: 'Include archived',
          shortDesc: 'Include archived products',
          longDesc: 'Includes the products that are archived in Odoo. The default is false.',
        },
        limit: {
          displayName: 'Limit',
          shortDesc: 'Maximum number of products to return',
          longDesc: 'The maximum number of products to return, from 1 to 1000. The default is 50.',
        },
        offset: {
          displayName: 'Offset',
          shortDesc: 'Number of products to skip',
          longDesc:
            'The number of products to skip before the first one returned, for paging. The default is 0.',
        },
        fetch_all: {
          displayName: 'Fetch all',
          shortDesc: 'Automatically fetch all matching products',
          longDesc:
            'When true, automatically pages through matching product records (up to 10,000 records) using limit as the page size. Concurrent edits during offset-based paging can shift page boundaries. The default is false.',
        },
      },
    },

    get_product: {
      groups: ['Products'],
      displayName: 'Get product',
      shortDesc: 'Get a product, with its prices and quantities in stock.',
      longDesc:
        'Returns a product (variant) with its prices and its quantities on hand, forecast and free to use in all warehouses.',
      options: {
        product_id: {
          displayName: 'Product',
          shortDesc: 'The product to get',
          longDesc:
            'The product (variant) to get. The list of choices has at most the first 1000 products; for another one, type its ID.',
        },
      },
    },

    create_product: {
      groups: ['Products'],
      displayName: 'Create product',
      shortDesc: 'Create a product.',
      longDesc: 'Creates a product with one variant, and returns it.',
      options: {
        name: {
          displayName: 'Name',
          shortDesc: 'The name of the product',
          longDesc: 'The name of the product.',
        },
        kind: {
          displayName: 'Product type',
          shortDesc: 'Goods or a service',
          longDesc: 'Whether the product is goods (the default) or a service.',
        },
        track_inventory: {
          displayName: 'Track inventory',
          shortDesc: 'Track the stock of the goods',
          longDesc:
            'Tracks the stock of the goods in the warehouses (a storable product). The default is true; a service does not track its stock.',
        },
        default_code: {
          displayName: 'Internal reference',
          shortDesc: 'The internal reference of the product',
          longDesc: 'The internal reference (SKU) of the product.',
        },
        barcode: {
          displayName: 'Barcode',
          shortDesc: 'The barcode of the product',
          longDesc: 'The barcode of the product, which must be unique.',
        },
        list_price: {
          displayName: 'Sales price',
          shortDesc: 'The price of the product for customers',
          longDesc: 'The price of the product for customers.',
        },
        standard_price: {
          displayName: 'Cost',
          shortDesc: 'The cost of the product',
          longDesc: 'The cost of the product, used to value the stock.',
        },
        sale_ok: {
          displayName: 'Can be sold',
          shortDesc: 'The product can be sold',
          longDesc: 'Whether the product can be sold. The default is true.',
        },
        purchase_ok: {
          displayName: 'Can be purchased',
          shortDesc: 'The product can be purchased',
          longDesc: 'Whether the product can be purchased. The default is true.',
        },
      },
    },
  },
  triggers: {
    new_lead: {
      groups: ['Leads'],
      displayName: 'New lead',
      shortDesc: 'Triggers when a new lead is created in Odoo',
      longDesc:
        'Monitors Odoo for newly created leads or opportunities. Supports filtering by company, team, user, stage, lead type, and tags to only trigger for specific leads that match your criteria.',
      options: {
        company_id: {
          displayName: 'Company',
          shortDesc: 'Filter by company',
          longDesc:
            'Only trigger for leads belonging to the specified company. Leave empty to monitor all companies.',
        },
        team_id: {
          displayName: 'Sales team',
          shortDesc: 'Filter by sales team',
          longDesc:
            'Only trigger for leads assigned to the specified sales team. Leave empty to monitor all teams.',
        },
        user_id: {
          displayName: 'Salesperson',
          shortDesc: 'Filter by assigned salesperson',
          longDesc:
            'Only trigger for leads assigned to the specified salesperson. Leave empty to monitor all users. The list of choices has at most the first 1000 users; for another one, type its ID.',
        },
        stage_id: {
          displayName: 'Stage',
          shortDesc: 'Filter by lead stage',
          longDesc:
            'Only trigger for leads in the specified stage. Leave empty to monitor all stages.',
        },
        lead_type: {
          displayName: 'Lead type',
          shortDesc: 'Type of records to monitor',
          longDesc: 'Choose whether to monitor leads, opportunities, or both types of records.',
        },
        tag_ids: {
          displayName: 'Tags',
          shortDesc: 'Filter by tags',
          longDesc:
            'Only trigger for leads that have any of the specified tags. Leave empty to monitor all leads regardless of tags. The list of choices has at most the first 1000 tags; for another one, type its ID.',
        },
      },
    },

    updated_lead: {
      groups: ['Leads'],
      displayName: 'Updated lead',
      shortDesc: 'Triggers when an existing lead is updated in Odoo',
      longDesc:
        'Monitors Odoo for updates to existing leads or opportunities. Supports filtering by company, team, user, stage, lead type, and tags to only trigger for specific leads that match your criteria.',
      options: {
        company_id: {
          displayName: 'Company',
          shortDesc: 'Filter by company',
          longDesc:
            'Only trigger for leads belonging to the specified company. Leave empty to monitor all companies.',
        },
        team_id: {
          displayName: 'Sales team',
          shortDesc: 'Filter by sales team',
          longDesc:
            'Only trigger for leads assigned to the specified sales team. Leave empty to monitor all teams.',
        },
        user_id: {
          displayName: 'Salesperson',
          shortDesc: 'Filter by assigned salesperson',
          longDesc:
            'Only trigger for leads assigned to the specified salesperson. Leave empty to monitor all users. The list of choices has at most the first 1000 users; for another one, type its ID.',
        },
        stage_id: {
          displayName: 'Stage',
          shortDesc: 'Filter by lead stage',
          longDesc:
            'Only trigger for leads in the specified stage. Leave empty to monitor all stages.',
        },
        lead_type: {
          displayName: 'Lead type',
          shortDesc: 'Type of records to monitor',
          longDesc: 'Choose whether to monitor leads, opportunities, or both types of records.',
        },
        tag_ids: {
          displayName: 'Tags',
          shortDesc: 'Filter by tags',
          longDesc:
            'Only trigger for leads that have any of the specified tags. Leave empty to monitor all leads regardless of tags. The list of choices has at most the first 1000 tags; for another one, type its ID.',
        },
      },
    },
    new_company: {
      groups: ['Companies'],
      displayName: 'New company',
      shortDesc: 'Triggers when a new company is created in Odoo',
      longDesc:
        'Monitors Odoo for newly created company records in the res.company model. This trigger fires whenever a new company entity is added to your Odoo system, providing company configuration details including address, currency, and organizational information.',
    },
    new_partner: {
      groups: ['Partners'],
      displayName: 'New partner',
      shortDesc: 'Triggers when a new partner is created in Odoo',
      longDesc:
        'Monitors Odoo for newly created partner records in the res.partner model. This trigger fires whenever a new partner entity is added to your Odoo system, providing partner configuration details including address, contact information, and organizational information.',
    },
    updated_partner: {
      groups: ['Partners'],
      displayName: 'Updated partner',
      shortDesc: 'Triggers when a partner is changed in Odoo',
      longDesc:
        'Polls Odoo for changed partner records in res.partner by write_date, including archived partners by default so partner deactivations fire an event. A new partner is reported as its first change; several changes between two polls are reported once.',
      options: {
        include_archived: {
          displayName: 'Include archived',
          shortDesc: 'Include archived partners',
          longDesc:
            'When true, includes archived partners (passes active_test: false) so archiving a partner triggers an update event with active set to false. Default is true.',
        },
        role: {
          displayName: 'Role',
          shortDesc: 'Only customers or only vendors',
          longDesc:
            'Reports only customers (customer_rank > 0 or sale_order_ids != false) or only vendors (supplier_rank > 0 or purchase_line_ids != false). Leave empty for all partners.',
        },
      },
    },

    new_purchase_order: {
      groups: ['Purchase'],
      displayName: 'New purchase order',
      shortDesc: 'Triggers when a purchase order or request for quotation is created in Odoo',
      longDesc:
        'Polls Odoo for new purchase orders and requests for quotation, and reports each one once, without its lines and receipts.',
      options: {
        partner_id: {
          displayName: 'Vendor',
          shortDesc: 'Only the records of this vendor',
          longDesc:
            'Reports only the records of this vendor. Leave it empty for all of them. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
      },
    },

    updated_purchase_order: {
      groups: ['Purchase'],
      displayName: 'Updated purchase order',
      shortDesc: 'Triggers when a purchase order or request for quotation is changed in Odoo',
      longDesc:
        'Polls Odoo for changed purchase orders and requests for quotation (as when an order is confirmed or received), and reports each change, without the lines and receipts. A new order is reported as its first change; several changes between two polls are reported once.',
      options: {
        state: {
          displayName: 'Status',
          shortDesc: 'Only orders in this status',
          longDesc:
            'Reports only the changes that leave the order in this status, as "Purchase order" for confirmed orders. Leave it empty for all of them.',
        },
        partner_id: {
          displayName: 'Vendor',
          shortDesc: 'Only the records of this vendor',
          longDesc:
            'Reports only the records of this vendor. Leave it empty for all of them. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
      },
    },

    new_sale_order: {
      groups: ['Sales'],
      displayName: 'New sales order',
      shortDesc: 'Triggers when a sales order or quotation is created in Odoo',
      longDesc:
        'Polls Odoo for new sales orders and quotations, and reports each one once, without its lines and deliveries.',
      options: {
        partner_id: {
          displayName: 'Customer',
          shortDesc: 'Only the records of this customer',
          longDesc:
            'Reports only the records of this customer. Leave it empty for all of them. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
      },
    },

    updated_sale_order: {
      groups: ['Sales'],
      displayName: 'Updated sales order',
      shortDesc: 'Triggers when a sales order or quotation is changed in Odoo',
      longDesc:
        'Polls Odoo for changed sales orders and quotations (as when an order is confirmed or delivered), and reports each change, without the lines and deliveries. A new order is reported as its first change; several changes between two polls are reported once.',
      options: {
        state: {
          displayName: 'Status',
          shortDesc: 'Only orders in this status',
          longDesc:
            'Reports only the changes that leave the order in this status, as "Sales order" for confirmed orders. Leave it empty for all of them.',
        },
        partner_id: {
          displayName: 'Customer',
          shortDesc: 'Only the records of this customer',
          longDesc:
            'Reports only the records of this customer. Leave it empty for all of them. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
      },
    },

    new_transfer: {
      groups: ['Inventory'],
      displayName: 'New transfer',
      shortDesc: 'Triggers when a transfer is created in Odoo',
      longDesc:
        'Polls Odoo for new transfers (receipts, deliveries and internal transfers, as the receipts of a confirmed purchase order), and reports each one once, without its stock moves. Use "Updated transfer" for the transfers that change status.',
      options: {
        transfer_type: {
          displayName: 'Transfer type',
          shortDesc: 'Only transfers of this type',
          longDesc:
            'Reports only receipts, deliveries or internal transfers. Leave it empty for all of them.',
        },
        partner_id: {
          displayName: 'Partner',
          shortDesc: 'Only the records of this partner',
          longDesc:
            'Reports only the records of this partner. Leave it empty for all of them. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
      },
    },

    updated_transfer: {
      groups: ['Inventory'],
      displayName: 'Updated transfer',
      shortDesc: 'Triggers when a transfer is changed in Odoo',
      longDesc:
        'Polls Odoo for changed transfers (as when a transfer is ready or validated), and reports each change, without the stock moves. A new transfer is reported as its first change; several changes between two polls are reported once.',
      options: {
        transfer_type: {
          displayName: 'Transfer type',
          shortDesc: 'Only transfers of this type',
          longDesc:
            'Reports only receipts, deliveries or internal transfers. Leave it empty for all of them.',
        },
        state: {
          displayName: 'Status',
          shortDesc: 'Only transfers in this status',
          longDesc:
            'Reports only the changes that leave the transfer in this status, as "Done" for validated transfers. Leave it empty for all of them.',
        },
        partner_id: {
          displayName: 'Partner',
          shortDesc: 'Only the records of this partner',
          longDesc:
            'Reports only the records of this partner. Leave it empty for all of them. The list of choices has at most the first 1000 partners; for another one, type its ID.',
        },
      },
    },
  },
};

export default OdooAppEn;
