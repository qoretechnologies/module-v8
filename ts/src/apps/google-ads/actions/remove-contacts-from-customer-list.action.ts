// Copyright 2026 Qore Technologies, s.r.o.
import { createHash } from 'crypto';
import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { apiPath, pathNames } from '../../../global/helpers/path-id';
import { GOOGLE_ADS_APP_NAME, GoogleAdsError } from '../constants';
import {
  CUSTOMER_ID_OPTION,
  getGoogleAdsCustomerFromContext,
  getGoogleAdsErrorMessage,
} from '../helpers/constants';
import { getGoogleAdsCustomerListAllowedValues } from '../helpers/get-customer-list-allowed-values';
import { googleAdsId } from '../helpers/typed-id';

const action = 'remove_contacts_from_customer_list';

const normalizeEmail = (email: string): string => {
  let normalized = email.trim().toLowerCase();
  const [localPart, domain] = normalized.split('@');
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const cleanLocal = localPart.replace(/\./g, '').replace(/\+.*$/, '');
    normalized = `${cleanLocal}@${domain}`;
  }
  return normalized;
};

const sha256Hash = (value: string): string => {
  return createHash('sha256').update(value).digest('hex');
};

const options = {
  ...CUSTOMER_ID_OPTION,
  user_list_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getGoogleAdsCustomerListAllowedValues,
    depends_on: ['customer_id'],
  },
  contacts: {
    type: {
      type: 'list',
      element_type: {
        type: 'hash',
        fields: {
          email: {
            type: 'string',
            required: false,
            required_groups: ['contact_identifier'],
          },
          phone_number: {
            type: 'string',
            required: false,
            required_groups: ['contact_identifier'],
          },
        },
      },
    },
    required: true,
  },
} satisfies TQoreOptions;

const removeContactsFromCustomerList = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_ADS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { customer } = getGoogleAdsCustomerFromContext({ ...context, opts: obj } as any, [
      'user_list_id',
      'contacts',
    ]);

    const { user_list_id, contacts } = obj || {};

    if (!user_list_id) {
      throw new GoogleAdsError('User list ID is required');
    }

    if (!contacts || !Array.isArray(contacts) || contacts.length === 0) {
      throw new GoogleAdsError('At least one contact is required');
    }

    const customerId = customer.customer_id;

    try {
      // Step 1: Build the user identifiers, so that nothing is sent if no contact has one
      const validContacts = contacts.filter(
        (contact: { email?: string; phone_number?: string }) =>
          contact.email || contact.phone_number
      );

      if (validContacts.length === 0) {
        throw new GoogleAdsError('At least one contact must have an email or phone number');
      }

      const operations = validContacts.map((contact: { email?: string; phone_number?: string }) => {
        const userIdentifiers: Record<string, string>[] = [];

        if (contact.email) {
          userIdentifiers.push({
            hashed_email: sha256Hash(normalizeEmail(contact.email)),
          });
        }

        if (contact.phone_number) {
          const normalizedPhone = contact.phone_number.trim().replace(/[\s()-]/g, '');
          userIdentifiers.push({
            hashed_phone_number: sha256Hash(normalizedPhone),
          });
        }

        return {
          remove: {
            user_identifiers: userIdentifiers,
          },
        };
      });

      // Step 2: Create an offline user data job
      const { resource_name: jobResourceName } = await customer.post<{ resource_name?: string }>(
        apiPath`customers/${customerId}/offlineUserDataJobs:create`,
        {
          job: {
            type: 'CUSTOMER_MATCH_USER_LIST',
            customer_match_user_list_metadata: {
              user_list: `customers/${customerId}/userLists/${googleAdsId(user_list_id, 'user_list_id')}`,
            },
          },
        }
      );

      if (!jobResourceName) {
        throw new GoogleAdsError('Failed to get job resource name from response');
      }

      // Step 3: Add the operations and run the job
      await customer.post(apiPath`${pathNames(jobResourceName)}:addOperations`, {
        operations,
        enable_partial_failure: true,
      });
      await customer.post(apiPath`${pathNames(jobResourceName)}:run`);

      return {
        job_resource_name: jobResourceName,
        user_list_id,
        contacts_removed: validContacts.length,
        status: 'RUNNING',
      };
    } catch (error: unknown) {
      if (error instanceof GoogleAdsError) {
        throw error;
      }
      const message = getGoogleAdsErrorMessage(error);
      throw new GoogleAdsError(`Failed to remove contacts from customer list: ${message}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      job_resource_name: { type: 'string' },
      user_list_id: { type: 'string' },
      contacts_removed: { type: 'integer' },
      status: { type: 'string' },
    },
  },
});

export default removeContactsFromCustomerList;
