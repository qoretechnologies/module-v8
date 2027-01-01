import { PageCollection } from '@microsoft/microsoft-graph-client';
import { Team } from '@microsoft/microsoft-graph-types';
import {
  TQoreGetAllowedValuesFunction,
  TCustomConnOptions,
  IQoreAllowedValue,
} from '@qoretechnologies/ts-toolkit';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { readNextGraphPage } from '../../../global/helpers/graph-pages';

export const getTeamsTeamIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  if (!token) {
    throw new Error('Token is required to get Teams allowed values');
  }

  const client = createMicrosoftGraphClient(token);

  const allowedValues: IQoreAllowedValue<string>[] = [];

  try {
    const seen = new Set<string>();
    let response: PageCollection | undefined = await client
      .api('/me/joinedTeams')
      .select('id,displayName,description,visibility')
      .get();

    while (response) {
      for (const team of response.value as Team[]) {
        allowedValues.push({
          display_name: team.displayName || 'Unnamed Team',
          value: team.id!,
          short_desc:
            `Description: ${team.description || 'No description'}\n\n` +
            `Visibility: ${team.visibility || 'Unknown'}`,
        });
      }

      response = await readNextGraphPage(client, response, seen, 'Teams, teams');
    }

    return allowedValues;
  } catch (error) {
    throw new Error(`Failed to get Teams allowed values: ${error.message}`);
  }
};
