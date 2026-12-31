import { PageCollection } from '@microsoft/microsoft-graph-client';
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { readNextGraphPage } from '../../../global/helpers/graph-pages';

export const getTeamsChannelMembersAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;
  const teamId = context?.opts?.teamId;
  const channelId = context?.opts?.channelId;

  const missingValues: string[] = [];
  if (!token) missingValues.push('token');
  if (!teamId) missingValues.push('teamId');
  if (!channelId) missingValues.push('channelId');

  if (missingValues.length) {
    throw new Error(
      `All of the following ${missingValues.join(', ')} are required to get channel members allowed values`
    );
  }

  const client = createMicrosoftGraphClient(token!);

  const allowedValues: IQoreAllowedValue<string>[] = [];

  try {
    const seen = new Set<string>();
    let response: PageCollection | undefined = await client
      .api(`/teams/${teamId}/channels/${channelId}/members`)
      .get();

    while (response) {
      for (const member of response.value) {
        allowedValues.push({
          display_name: member.displayName || member.email,
          value: member.userId,
          short_desc: `Email: ${member.email || 'No email'}`,
        });
      }

      response = await readNextGraphPage(client, response, seen, 'Teams, members of a channel');
    }

    return allowedValues;
  } catch (error) {
    throw new Error(`Failed to get channel members allowed values: ${error.message}`);
  }
};
