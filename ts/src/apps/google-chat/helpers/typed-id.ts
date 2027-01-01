// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { apiPath, checkPathId, checkResourceName } from '../../../global/helpers/path-id';
import { GoogleChatError } from '../constants';

/**
 * Returns the address of a space of Google Chat, or of something in it.
 *
 * @param space the name of the space, such as "spaces/AAAA"
 * @param option the name of the option, for the error
 * @param part what is asked for in the space, such as "messages"
 */
export const spacePath = (
  space: unknown,
  option: string,
  part?: 'members' | 'messages'
): string => {
  const name = String(space).trim();
  checkResourceName(name, 'spaces', option, GoogleChatError);
  const id = name.split('/')[1];

  return part ? apiPath`/v1/spaces/${id}/${part}` : apiPath`/v1/spaces/${id}`;
};

/** Returns the address of a member, whose name is such as "spaces/AAAA/members/123" */
export const memberPath = (member: unknown, option: string): string => {
  const [, space, id] =
    String(member)
      .trim()
      .match(/^spaces\/([\w-]+)\/members\/([^/\s]+)$/) ?? [];

  checkPathId(member, option, GoogleChatError);

  if (!space || !id) {
    throw new GoogleChatError(
      `The option "${option}" needs an ID such as "spaces/AAAA/members/123"`
    );
  }

  return apiPath`/v1/spaces/${space}/members/${id}`;
};

/** Returns the address of a message, whose name is such as "spaces/AAAA/messages/BBBB" */
export const messagePath = (message: unknown, option: string): string => {
  const [, space, id] =
    String(message)
      .trim()
      .match(/^spaces\/([^/]+)\/messages\/([^/]+)$/) ?? [];

  // a shorter name would be the one of a space
  if (!space || !id) {
    throw new GoogleChatError(
      'The message must be given by its full name, such as "spaces/AAAA/messages/BBBB"'
    );
  }

  checkPathId(space, option, GoogleChatError);
  checkPathId(id, option, GoogleChatError);

  return apiPath`/v1/spaces/${space}/messages/${id}`;
};
