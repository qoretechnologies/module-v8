import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { TEAMS_APP_NAME } from '../constants';
import { getTeamsChannelIdAllowedValues } from '../helpers/get-channel-id-allowed-values';
import { getTeamsTeamIdAllowedValues } from '../helpers/get-team-id-allowed-values';
import { getTeamsChannelIdDependentOptions } from '../helpers/get-channel-id-dependent-options';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';
import { stopIfUnconfirmed } from '../../../global/helpers/unconfirmed-request';
import { apiPath, checkPathId, encodePathId, rawPath } from '../../../global/helpers/path-id';

const options = {
  teamId: {
    type: 'string',
    required: true,
    get_allowed_values: getTeamsTeamIdAllowedValues,
  },
  channelId: {
    type: 'string',
    depends_on: ['teamId'],
    on_change: ['refetch'],
    get_allowed_values: getTeamsChannelIdAllowedValues,
    get_dependent_options: getTeamsChannelIdDependentOptions,
    required: true,
  },
  displayName: {
    type: 'string',
    required_groups: ['update'],
    required: false,
  },
  description: {
    type: 'string',
    required_groups: ['update'],
    required: false,
  },
} satisfies TQoreOptions;

const additionalOptions = {
  addMembers: {
    required_groups: ['update'],
    type: {
      type: 'list',
      element_type: {
        type: 'string',
      },
    },
    required: false,
  },
  removeMembers: {
    required_groups: ['update'],
    type: {
      type: 'list',
      element_type: {
        type: 'string',
      },
    },
    required: false,
  },
} satisfies TQoreOptions;

const response_type = {
  type: 'hash',
  fields: {
    id: {
      type: 'string',
    },
    displayName: {
      type: 'string',
    },
    success: {
      type: 'bool',
    },
    addedMembers: {
      type: {
        type: 'list',
        element_type: {
          type: 'string',
        },
      },
    },
    removedMembers: {
      type: {
        type: 'list',
        element_type: 'string',
      },
    },
    error: {
      type: 'string',
    },
  },
} satisfies TQoreResponseType;

/** The answer to the search for a member is no list, or names another member or more than one; the action ends with it */
class MemberAnswerError extends Error {}

const UpdateTeamsChannel = QoreAppCreator.createLocalizedAction<
  typeof options & Partial<typeof additionalOptions>
>({
  action: 'update-channel',
  app: TEAMS_APP_NAME,
  action_code: EQoreAppActionCode.ACTION,
  api_function: async (data, _opts, context) => {
    const token = context?.conn_opts?.token;
    const teamId = data?.teamId;
    const channelId = data?.channelId;
    const displayName = data?.displayName;
    const description = data?.description;
    const addMembers = data?.addMembers || [];
    const removeMembers = data?.removeMembers || [];

    const missingValues: string[] = [];
    if (!token) missingValues.push('token');
    if (!teamId) missingValues.push('teamId');
    if (!channelId) missingValues.push('channelId');

    if (missingValues.length) {
      throw new Error(
        `All of the following ${missingValues.join(', ')} are required to update Teams channel`
      );
    }

    if (!displayName && !description && addMembers.length === 0 && removeMembers.length === 0) {
      throw new Error(
        'At least one update parameter (displayName, description, addMembers, or removeMembers) must be provided'
      );
    }

    // a member that the service refuses is skipped, but an ID that is none is an error before anything is changed
    addMembers.forEach((userId) => checkPathId(userId, 'addMembers'));
    removeMembers.forEach((userId) => checkPathId(userId, 'removeMembers'));

    const client = createMicrosoftGraphClient(token!);

    try {
      const channelPath = `/teams/${encodePathId(teamId, 'teamId')}/channels/${encodePathId(channelId, 'channelId')}`;
      const channelInfo = await client.api(channelPath).get();

      let channelResponse = channelInfo;
      if (displayName || description !== undefined) {
        const updateBody: any = {};
        if (displayName) updateBody.displayName = displayName;
        if (description !== undefined) updateBody.description = description;

        await client.api(channelPath).patch(updateBody);
        channelResponse = await client.api(channelPath).get();
      }

      const addedMembers: string[] = [];
      const removedMembers: string[] = [];
      // a member that the service refuses is skipped; after an unconfirmed request nothing more is written
      const getDone = () =>
        [
          ...(displayName || description !== undefined ? ['the channel was updated'] : []),
          `members added: ${addedMembers.length}`,
          `members removed: ${removedMembers.length}`,
        ].join(', ');

      if (channelInfo.membershipType === 'private') {
        for (const userId of addMembers) {
          try {
            await client.api(apiPath`${rawPath(channelPath)}/members`).post({
              '@odata.type': '#microsoft.graph.aadUserConversationMember',
              roles: ['member'],
              'user@odata.bind': apiPath`https://graph.microsoft.com/v1.0/users/${userId}`,
            });
            addedMembers.push(userId);
          } catch (memberError) {
            stopIfUnconfirmed(memberError, getDone());
            console.error(`Failed to add member ${userId}: ${memberError.message}`);
          }
        }

        for (const userId of removeMembers) {
          try {
            const id = String(userId).trim();
            // the client puts the filter into the address as it is
            const memberships = await client
              .api(apiPath`${rawPath(channelPath)}/members`)
              .filter(
                `microsoft.graph.aadUserConversationMember/userId eq '${encodeURIComponent(id.replace(/'/g, "''"))}'`
              )
              .get();
            const answered: { id: string; userId?: unknown }[] = memberships?.value;

            if (!Array.isArray(answered)) {
              throw new MemberAnswerError(
                `the service answered the search for the member ${id} without a list of members; this member was not ` +
                  `removed (${getDone()})`
              );
            }

            // a user who is not a member is left out, as before
            if (answered.length > 0) {
              const named = answered.filter(
                (member) =>
                  typeof member?.userId === 'string' &&
                  member.userId.toLowerCase() === id.toLowerCase()
              );

              if (named.length !== 1) {
                throw new MemberAnswerError(
                  `the service answered the search for the member ${id} with ${answered.length} members, ` +
                    `${named.length} of them with this user ID; this member was not removed (${getDone()})`
                );
              }

              await client
                .api(
                  apiPath`${rawPath(channelPath)}/members/${encodePathId(named[0].id, 'removeMembers')}`
                )
                .delete();
              removedMembers.push(userId);
            }
          } catch (memberError) {
            if (memberError instanceof MemberAnswerError) {
              throw memberError;
            }
            stopIfUnconfirmed(memberError, getDone());
            console.error(`Failed to remove member ${userId}: ${memberError.message}`);
          }
        }
      }

      return {
        id: channelResponse.id,
        displayName: channelResponse.displayName,
        success: true,
        addedMembers,
        removedMembers,
        error: '',
      };
    } catch (error) {
      throw new Error(`Failed to update Teams channel: ${error.message}`);
    }
  },
  options,
  response_type,
});

export default UpdateTeamsChannel;
