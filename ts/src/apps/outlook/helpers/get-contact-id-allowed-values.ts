import { PageCollection } from '@microsoft/microsoft-graph-client';
import { Contact } from '@microsoft/microsoft-graph-types';
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { readNextGraphPage } from '../../../global/helpers/graph-pages';

export const getOutlookContactIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  const missingValues: string[] = [];

  if (!token) missingValues.push('token');

  if (missingValues.length) {
    throw new Error(
      `All of the following ${missingValues.join(', ')} are required to get Outlook contact ID allowed values`
    );
  }

  const client = createMicrosoftGraphClient(token!);

  const allowedValues: IQoreAllowedValue<string>[] = [];

  try {
    const seen = new Set<string>();
    let response: PageCollection | undefined = await client
      .api('/me/contacts')
      .select('id,displayName,givenName,surname,emailAddresses,companyName,jobTitle')
      .top(50)
      .orderby('displayName')
      .get();

    while (response) {
      for (const contact of response.value as Contact[]) {
        const fullName =
          `${contact.givenName || ''} ${contact.surname || ''}`.trim() || 'Unnamed Contact';
        const email =
          contact.emailAddresses && contact.emailAddresses.length > 0
            ? contact.emailAddresses[0].address
            : 'No email';

        allowedValues.push({
          display_name: fullName,
          value: contact.id!,
          short_desc:
            `Email: ${email}\n` +
            `Company: ${contact.companyName || 'Not specified'}\n` +
            `Job Title: ${contact.jobTitle || 'Not specified'}`,
        });
      }

      response = await readNextGraphPage(client, response, seen, 'Outlook, contacts');
    }

    return allowedValues;
  } catch (error) {
    throw new Error(`Failed to fetch Outlook contacts: ${error.message}`);
  }
};
