// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreTypeObjectNonList } from '@qoretechnologies/ts-toolkit';

/** An issue as the triggers for new issues deliver it: each issue is an event of its own */
export const SentryIssueEventType = {
  type: 'hash',
  fields: {
    id: { type: 'string' },
    shortId: { type: 'string' },
    title: { type: 'string' },
    culprit: { type: 'string' },
    permalink: { type: 'string' },
    logger: { type: 'string' },
    level: { type: 'string' },
    status: { type: 'string' },
    statusDetails: { type: 'hash' },
    isPublic: { type: 'bool' },
    platform: { type: 'string' },
    project: {
      type: {
        type: 'hash',
        fields: {
          id: { type: 'string' },
          name: { type: 'string' },
          slug: { type: 'string' },
          platform: { type: 'string' },
        },
      },
    },
    type: { type: 'string' },
    metadata: { type: 'hash' },
    numComments: { type: 'integer' },
    assignedTo: {
      type: {
        type: 'hash',
        fields: {
          id: { type: 'string' },
          name: { type: 'string' },
          type: { type: 'string' },
        },
      },
    },
    isBookmarked: { type: 'bool' },
    isSubscribed: { type: 'bool' },
    subscriptionDetails: { type: 'hash' },
    hasSeen: { type: 'bool' },
    annotations: {
      type: {
        type: 'list',
        element_type: 'string',
      },
    },
    isUnhandled: { type: 'bool' },
    count: { type: 'string' },
    userCount: { type: 'integer' },
    firstSeen: { type: 'string' },
    lastSeen: { type: 'string' },
    stats: { type: 'hash' },
    lifetime: {
      type: {
        type: 'hash',
        fields: {
          count: { type: 'string' },
          userCount: { type: 'integer' },
          firstSeen: { type: 'string' },
          lastSeen: { type: 'string' },
          stats: { type: 'hash' },
        },
      },
    },
    filtered: { type: 'hash' },
  },
} satisfies IQoreTypeObjectNonList;
