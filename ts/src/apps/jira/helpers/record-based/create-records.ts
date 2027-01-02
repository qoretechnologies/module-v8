/**
 * Jira Create Records
 *
 * Creates new issues using bulk create API (up to 50 at a time).
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { QorusRequest, TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { RecordCreation } from '../../../../global/helpers/record-creation';
import {
  buildJiraAuthHeader,
  fetchCustomFields,
  JiraBulkCreateResponse,
  JiraIssue,
  JiraRecordError,
  MAX_BULK_CREATE,
  transformIssueToRecord,
  transformRecordToCreatePayload,
} from './constants';

/** Jira's text of an error: its messages and the messages of its fields */
const getJiraErrorText = (errors: any): string | undefined => {
  const messages = Array.isArray(errors?.errorMessages)
    ? errors.errorMessages.filter((message: unknown) => typeof message === 'string' && message)
    : [];
  const fields =
    errors?.errors && typeof errors.errors === 'object'
      ? Object.entries(errors.errors)
          .filter(([, message]) => typeof message === 'string' && message)
          .map(([field, message]) => `${field}: ${message}`)
      : [];
  return [...messages, ...fields].join('; ') || undefined;
};

/** Jira's answer in the error of a request, whose text is the answer */
const parseJiraAnswer = (error: any): any => {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!message.startsWith('{')) {
    return undefined;
  }
  try {
    return JSON.parse(message);
  } catch {
    return undefined;
  }
};

/**
 * Create new Jira issues (records) using bulk create API.
 *
 * Jira creates the issues of a request that it does not refuse, and names each refused one by its place in the
 * request; if it refuses all of them, it answers with an error status and the same body.  An answer of Jira's own error
 * form (errorMessages, errors) is a refusal of the whole request; after any other error the issues may exist.  The
 * first request with an issue that was not created ends the call with an error that says what became of each issue
 * (see RecordCreation); no other request is sent.  The created issues are read back for the result.
 */
export const createJiraRecords: TQoreCreateRecordsFunction = async (ctx, records, opts) => {
  const { cloud_id } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['cloud_id'],
    ErrorClass: JiraRecordError,
  });

  // Get auth credentials - support both OAuth2 (token) and Basic Auth (username/password)
  const connOpts = ctx?.conn_opts ?? {};
  const auth = {
    token: connOpts.token,
    username: connOpts.username,
    password: connOpts.password,
  };
  const authHeader = buildJiraAuthHeader(auth);

  const projectKey = opts?.table;

  if (!projectKey) {
    throw new JiraRecordError('Table path (project key) is required in opts.table');
  }

  let customFieldMap: Awaited<ReturnType<typeof fetchCustomFields>>;
  try {
    customFieldMap = await fetchCustomFields(auth, cloud_id);
  } catch (error) {
    throw new JiraRecordError(`Failed to create records: ${error}`);
  }

  const recordsArray = mapColumnFormatToObject(records);
  const creation = new RecordCreation(projectKey, recordsArray.length);
  const keys: string[] = [];

  // Process in batches of MAX_BULK_CREATE (50)
  for (let start = 0; start < recordsArray.length && !creation.failed; start += MAX_BULK_CREATE) {
    const batch = recordsArray.slice(start, start + MAX_BULK_CREATE);
    const issueUpdates = batch.map((record) =>
      transformRecordToCreatePayload(record, projectKey, customFieldMap)
    );

    let response: Partial<JiraBulkCreateResponse> | undefined;
    try {
      const { data } = await QorusRequest.post<any>(
        {
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          path: `/ex/jira/${cloud_id}/rest/api/3/issue/bulk`,
          data: { issueUpdates },
        },
        { url: 'https://api.atlassian.com', endpointId: 'Jira' }
      );
      response = data;
    } catch (error) {
      const answer = parseJiraAnswer(error);
      if (Array.isArray(answer?.errors)) {
        // Jira refused every issue of the request
        response = answer;
      } else {
        const text = getJiraErrorText(answer);
        batch.forEach((_, i) =>
          text
            ? creation.refused(start + i + 1, text)
            : creation.notConfirmed(start + i + 1, error instanceof Error ? error.message : error)
        );
        break;
      }
    }

    const issues = Array.isArray(response?.issues) ? response.issues : [];
    const errors = Array.isArray(response?.errors) ? response.errors : [];
    const refused = new Map<number, string>();
    for (const { failedElementNumber, elementErrors } of errors) {
      if (
        Number.isInteger(failedElementNumber) &&
        failedElementNumber! >= 0 &&
        failedElementNumber! < batch.length
      ) {
        refused.set(failedElementNumber!, getJiraErrorText(elementErrors) ?? 'refused');
      }
    }
    // the created issues stand for the issues that were not refused, in their order
    const others = batch.map((_, i) => i).filter((i) => !refused.has(i));
    if (
      refused.size !== errors.length ||
      issues.length !== others.length ||
      !issues.every((issue) => typeof issue?.id === 'string' && typeof issue?.key === 'string')
    ) {
      batch.forEach((_, i) =>
        creation.notConfirmed(start + i + 1, 'the answer does not have a result for each issue')
      );
      break;
    }
    refused.forEach((reason, i) => creation.refused(start + i + 1, reason));
    others.forEach((i, n) => {
      creation.created(start + i + 1, issues[n].id);
      keys[start + i] = issues[n].key;
    });
  }

  // Fetch created issues to get full data
  const createdRecords: Record<string, unknown>[] = [];
  if (!creation.failed) {
    try {
      for (const key of keys) {
        const { data: issueData } = await QorusRequest.get<any>(
          {
            headers: {
              Authorization: authHeader,
            },
            path: `/ex/jira/${cloud_id}/rest/api/3/issue/${key}`,
            params: { fields: '*all' },
          },
          { url: 'https://api.atlassian.com', endpointId: 'Jira' }
        );
        createdRecords.push(transformIssueToRecord(issueData as JiraIssue, customFieldMap));
      }
    } catch (error) {
      creation.afterwards(
        `reading the created issues failed: ${error instanceof Error ? error.message : error}`
      );
    }
  }

  creation.finish(JiraRecordError);

  return mapObjectToColumnFormat(createdRecords);
};
