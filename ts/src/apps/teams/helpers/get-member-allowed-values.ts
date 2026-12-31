import { PageCollection } from '@microsoft/microsoft-graph-client';
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getTeamsChannelMembersAllowedValues } from './get-channel-member-allowed-values';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { readNextGraphPage } from '../../../global/helpers/graph-pages';

export const getTeamsChannelAddableMembersAllowedValues: TQoreGetAllowedValuesFunction<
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
      `All of the following ${missingValues.join(', ')} are required to get Team members allowed values`
    );
  }

  const client = createMicrosoftGraphClient(token!);

  const allowedValues: IQoreAllowedValue<string>[] = [];

  try {
    const seen = new Set<string>();
    let teamMembersResponse: PageCollection | undefined = await client
      .api(`/teams/${teamId}/members`)
      .get();

    while (teamMembersResponse) {
      for (const member of teamMembersResponse.value) {
        allowedValues.push({
          display_name: member.displayName || 'Unknown User',
          value: member.userId,
          short_desc: `Email: ${member.mail || 'No email'}`,
        });
      }

      teamMembersResponse = await readNextGraphPage(
        client,
        teamMembersResponse,
        seen,
        'Teams, members'
      );
    }

    const channelMembers = await getTeamsChannelMembersAllowedValues({
      conn_opts: { token } as any,
      opts: { teamId, channelId },
    });

    const filteredAllowedValues = allowedValues.filter((member) => {
      return !channelMembers.some((channelMember) => channelMember.value === member.value);
    });

    return filteredAllowedValues;
  } catch (error) {
    throw new Error(`Failed to get Teams members allowed values: ${error.message}`);
  }
};
