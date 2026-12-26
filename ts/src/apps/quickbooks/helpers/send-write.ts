// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { randomUUID } from 'crypto';
import QuickBooks, { RequestOptions } from 'quickbooks-node-promise';
import { sendWrite } from '../../../global/helpers/send-write';
import {
  isReadMethod,
  UnconfirmedRequestError,
  UNREADABLE,
} from '../../../global/helpers/unconfirmed-request';

/** Sends a request that writes as the library does, but once, and follows redirects only to the same host */
const sendQuickbooksWrite = async (
  client: QuickBooks,
  method: string,
  options: RequestOptions,
  entity: any
): Promise<any> => {
  if (options.formData) {
    throw new Error('A file cannot be sent with this client');
  }
  const { access_token } = await client.getTokenWithRefresh();
  if (!access_token) {
    throw new Error('Access Token missing');
  }
  const { allowDuplicateDocNum, ...values } = entity ?? {};
  const { useProduction, minorversion } = client.config;
  const url = new URL(
    options.fullurl
      ? options.url
      : `${QuickBooks.getApiEndpoint(!!useProduction)}${client.realmID}${options.url}`
  );
  for (const [name, value] of Object.entries({
    ...options.qs,
    ...(allowDuplicateDocNum && { include: 'allowduplicatedocnum' }),
    ...(method === 'POST' && { requestid: randomUUID() }),
    ...(minorversion && { minorversion }),
  })) {
    if (value !== undefined) {
      url.searchParams.set(name, String(value ?? ''));
    }
  }
  const { response, data } = await sendWrite(url.href, {
    method,
    headers: {
      ...(options.headers as Record<string, string>),
      Authorization: `Bearer ${access_token}`,
      accept: 'application/json',
      ...(entity && { 'Content-Type': 'application/json' }),
    },
    ...(entity && { body: JSON.stringify(values) }),
  });
  if (!response.ok) {
    const fault = data?.Fault;
    throw fault?.Error
      ? Object.assign(new Error(`Error of type ${fault.type}`), { errorResponse: data })
      : Object.assign(new Error(response.statusText || `HTTP status ${response.status}`), {
          response,
        });
  }
  if (!data || typeof data !== 'object') {
    throw new UnconfirmedRequestError(response.status, UNREADABLE);
  }

  return options.returnHeadersInBody
    ? {
        ...data,
        specialHeaders: {
          intuitTid: response.headers.get('intuit_tid'),
          server: response.headers.get('Server'),
          qboVersion: response.headers.get('QBO-Version'),
          expires: response.headers.get('Expires'),
          date: response.headers.get('Date'),
        },
      }
    : data;
};

/** The library sends each request with this function of the client; those that only read are sent as before */
export const sendWritesOnce = (client: QuickBooks): QuickBooks => {
  const { request } = client;
  client.request = (verb, options, entity) =>
    isReadMethod(verb)
      ? request(verb, options, entity)
      : sendQuickbooksWrite(client, verb.toUpperCase(), options, entity);

  return client;
};
