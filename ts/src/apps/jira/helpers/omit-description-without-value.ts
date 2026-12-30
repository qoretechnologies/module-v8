// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreRequestDataConverterFunction } from '@qoretechnologies/ts-toolkit';

/**
 * Leaves out a description without a value: Jira takes null as the request to clear the description. An empty document
 * clears it.
 */
export const omitJiraDescriptionWithoutValue: TQoreRequestDataConverterFunction = (request) => {
  const fields = request?.body?.fields;
  if (!fields || fields.description != null) {
    return request;
  }
  const { description: _description, ...rest } = fields;
  return { ...request, body: { ...request.body, fields: rest } };
};
