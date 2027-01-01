import { PageCollection } from '@microsoft/microsoft-graph-client';
import { Event } from '@microsoft/microsoft-graph-types';
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { readNextGraphPage } from '../../../global/helpers/graph-pages';

export const getOutlookEventIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;
  const calendarId = context?.opts?.calendarId;

  const missingValues: string[] = [];

  if (!token) missingValues.push('token');
  if (!calendarId) missingValues.push('calendarId');

  if (missingValues.length) {
    throw new Error(
      `All of the following ${missingValues.join(', ')} are required to get Outlook event ID allowed values`
    );
  }

  const client = createMicrosoftGraphClient(token!);

  const allowedValues: IQoreAllowedValue<string>[] = [];

  try {
    const seen = new Set<string>();
    let response: PageCollection | undefined = await client
      .api(`/me/calendars/${calendarId}/events`)
      .select('id,subject,start,end,organizer')
      .top(50)
      .orderby('createdDateTime DESC')
      .get();

    while (response) {
      for (const event of response.value as Event[]) {
        const startDate = event.start?.dateTime ? new Date(event.start.dateTime) : null;
        const endDate = event.end?.dateTime ? new Date(event.end.dateTime) : null;

        const dateRangeDisplay =
          startDate && endDate
            ? `${startDate.toLocaleDateString()} ${startDate.toLocaleTimeString()} - ${endDate.toLocaleTimeString()}`
            : 'Date not available';

        allowedValues.push({
          display_name: event.subject || 'Untitled Event',
          value: event.id!,
          short_desc:
            `When: ${dateRangeDisplay}\n` +
            `Organizer: ${
              event.organizer?.emailAddress?.name ||
              event.organizer?.emailAddress?.address ||
              'Unknown'
            }\n` +
            `Location: ${event.location?.displayName || 'Not specified'}`,
        });
      }

      response = await readNextGraphPage(client, response, seen, 'Outlook, events');
    }

    return allowedValues;
  } catch (error) {
    throw new Error(`Failed to fetch Outlook events: ${error.message}`);
  }
};
