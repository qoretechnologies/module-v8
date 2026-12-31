import { PageCollection } from '@microsoft/microsoft-graph-client';
import { Calendar } from '@microsoft/microsoft-graph-types';
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { readNextGraphPage } from '../../../global/helpers/graph-pages';

export const getOutlookCalendarIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  const missingValues: string[] = [];

  if (!token) missingValues.push('token');

  if (missingValues.length) {
    throw new Error(
      `All of the following ${missingValues.join(', ')} are required to get Outlook calendar id allowed values`
    );
  }

  const client = createMicrosoftGraphClient(token!);

  const allowedValues: IQoreAllowedValue<string>[] = [];

  const seen = new Set<string>();
  let response: PageCollection | undefined = await client
    .api('/me/calendars')
    .select('id,name,owner,canShare,canEdit')
    .get();

  while (response) {
    for (const calendar of response.value as Calendar[]) {
      allowedValues.push({
        display_name: calendar.name!,
        value: calendar.id!,
        short_desc:
          `Owner: ${calendar.owner?.address || 'Unknown'}\n` +
          `Can Share: ${calendar.canShare ? 'Yes' : 'No'}\n` +
          `Can Edit: ${calendar.canEdit ? 'Yes' : 'No'}\n`,
      });
    }
    response = await readNextGraphPage(client, response, seen, 'Outlook, calendars');
  }

  return allowedValues;
};
