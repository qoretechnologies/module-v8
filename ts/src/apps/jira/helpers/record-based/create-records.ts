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
import { apiPath } from '../../../../global/helpers/path-id';
import { isUsableCreatedId, RecordCreation } from '../../../../global/helpers/record-creation';
import { sendWrite } from '../../../../global/helpers/send-write';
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

/**
 * Create new Jira issues (records) using bulk create API.
 *
 * Jira creates the issues of a request that it does not refuse, and names each refused one by its place in the
 * request; if it refuses all of them, it answers with an error status and the same body.  An issue whose own status is
 * 500 or more, or 408, may exist.  Any other answer with a
 * status below 500 other than 408 refuses the whole request; after a server error, also in Jira's own error form, or
 * without an answer, the issues may exist (see sendWrite()).  The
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
    const issueUpdates: Record<string, unknown>[] = [];
    for (let i = 0; i < batch.length; ++i) {
      try {
        const payload = transformRecordToCreatePayload(batch[i], projectKey, customFieldMap);
        JSON.stringify(payload);
        issueUpdates.push(payload);
      } catch (error) {
        creation.refused(start + i + 1, error instanceof Error ? error.message : error);
        break;
      }
    }
    if (creation.failed) {
      break;
    }
    const body = JSON.stringify({ issueUpdates });

    let response: Partial<JiraBulkCreateResponse> | undefined;
    try {
      // sent here, as the library's error loses the status of the answer
      const {
        response: answer,
        text,
        data,
      } = await sendWrite(
        `https://api.atlassian.com${apiPath`/ex/jira/${cloud_id}/rest/api/3/issue/bulk`}`,
        {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body,
        }
      );
      if (answer.ok || Array.isArray(data?.errors)) {
        // an answer with an error for each refused issue, also if Jira refused all of them
        response = data;
      } else {
        // a status below 500 other than 408: Jira refused the request
        const reason = getJiraErrorText(data) ?? (text.trim() || `HTTP status ${answer.status}`);
        batch.forEach((_, i) => creation.refused(start + i + 1, reason));
        break;
      }
    } catch (error) {
      // a server error, or no answer: the issues may have been created
      batch.forEach((_, i) =>
        creation.notConfirmed(start + i + 1, error instanceof Error ? error.message : error)
      );
      break;
    }

    const issues = Array.isArray(response?.issues) ? response.issues : [];
    const errors = Array.isArray(response?.errors) ? response.errors : [];
    const refused = new Map<number, string>();
    /** the issues for which Jira's own status is a server error or a time limit: they may exist */
    const unclear = new Set<number>();
    for (const entry of errors) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const { failedElementNumber, elementErrors, status } = entry;
      if (
        Number.isInteger(failedElementNumber) &&
        failedElementNumber! >= 0 &&
        failedElementNumber! < batch.length
      ) {
        refused.set(failedElementNumber!, getJiraErrorText(elementErrors) ?? 'refused');
        if (Number(status) >= 500 || Number(status) === 408) {
          unclear.add(failedElementNumber!);
        }
      }
    }
    // the created issues stand for the issues that were not refused, in their order
    const others = batch.map((_, i) => i).filter((i) => !refused.has(i));
    if (
      refused.size !== errors.length ||
      issues.length !== others.length ||
      !issues.every(
        (issue) =>
          typeof issue?.id === 'string' &&
          isUsableCreatedId(issue.id) &&
          typeof issue?.key === 'string' &&
          issue.key.trim().length > 0
      )
    ) {
      batch.forEach((_, i) =>
        creation.notConfirmed(start + i + 1, 'the answer does not have a result for each issue')
      );
      break;
    }
    refused.forEach((reason, i) =>
      unclear.has(i)
        ? creation.notConfirmed(start + i + 1, reason)
        : creation.refused(start + i + 1, reason)
    );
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
