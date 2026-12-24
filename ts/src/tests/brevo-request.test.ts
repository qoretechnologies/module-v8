// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { ObjectSerializer } from '@getbrevo/brevo/dist/model/models';
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import CreateBrevoList from '../apps/brevo/actions/create-list.action';
import GetBrevoList from '../apps/brevo/actions/get-list.action';
import ListBrevoLists from '../apps/brevo/actions/list-lists.action';
import UpdateBrevoList from '../apps/brevo/actions/update-list.action';
import { getBrevoListAllowedValues } from '../apps/brevo/helpers/get-list-allowed-values';
import { sendBrevoRequest } from '../apps/brevo/helpers/request';

// The http module of a tenant's program: its IncomingMessage takes an answer of that program's own request, with
// headers, and nothing else (src/restricted-bootstrap.js)
jest.mock('http', () => {
  const { Readable } = jest.requireActual('stream');

  return {
    ...jest.requireActual('http'),
    IncomingMessage: class extends Readable {
      constructor(answer: any) {
        super({ read() {} });
        Object.keys(answer.headers);
      }
    },
  };
});

interface IReply {
  status: number;
  data?: unknown;
}

const context = { conn_opts: { token: 'fixture' } } as any;

const run = async (action: object, obj: Record<string, unknown>) => {
  if (!('api_function' in action) || typeof action.api_function !== 'function')
    throw new Error('api_function not found in action');

  return action.api_function(obj, undefined, context);
};

describe('Brevo in a program whose http.IncomingMessage takes no socket', () => {
  const adapter = axios.defaults.adapter;
  let requests: InternalAxiosRequestConfig[];
  let reply: IReply | Error;

  beforeEach(() => {
    requests = [];
    // the answers of the service, without a connection
    axios.defaults.adapter = async (config) => {
      requests.push(config);

      if (reply instanceof Error) {
        throw reply;
      }

      const response = {
        status: reply.status,
        statusText: 'made up',
        headers: { 'content-type': 'application/json' },
        data: reply.data === undefined ? '' : JSON.stringify(reply.data),
        config,
      };

      if (reply.status > 299) {
        throw new AxiosError(
          `Request failed with status code ${reply.status}`,
          AxiosError.ERR_BAD_REQUEST,
          config,
          null,
          { ...response, data: reply.data }
        );
      }

      return response;
    };
  });

  afterAll(() => {
    axios.defaults.adapter = adapter;
  });

  it('should return the answer of an action that creates something, after one request', async () => {
    reply = { status: 201, data: { id: 7 } };

    await expect(run(CreateBrevoList, { name: 'made up', folderId: 3 })).resolves.toEqual({
      id: 7,
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('post');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/contacts/lists');
    expect(requests[0].headers['api-key']).toBe('fixture');
    expect(requests[0].headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(requests[0].data)).toEqual({ name: 'made up', folderId: 3 });
  });

  it('should return the answer of actions that read', async () => {
    reply = { status: 200, data: { id: 7, name: 'made up' } };
    await expect(run(GetBrevoList, { listId: 7 })).resolves.toMatchObject({
      id: 7,
      name: 'made up',
    });
    expect(requests[0].method).toBe('get');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/contacts/lists/7');

    reply = { status: 200, data: { lists: [{ id: 7, name: 'made up' }], count: 1 } };
    await expect(run(ListBrevoLists, { limit: 5, offset: 10 })).resolves.toEqual(expect.anything());
    expect(requests[1].params).toMatchObject({ limit: 5, offset: 10 });
  });

  it('should return the values of a list to choose from', async () => {
    reply = { status: 200, data: { lists: [{ id: 7, name: 'made up' }], count: 1 } };

    const values = await getBrevoListAllowedValues(context);

    expect(values).toHaveLength(1);
    expect(values[0].value).toBe(7);
  });

  it('should take an answer without a body', async () => {
    reply = { status: 204 };

    await expect(run(UpdateBrevoList, { listId: 7, name: 'new' })).resolves.toEqual({
      success: true,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('put');
  });

  it('should report the error that the service gives', async () => {
    reply = { status: 400, data: { code: 'invalid_parameter', message: 'Folder is unknown' } };

    await expect(run(CreateBrevoList, { name: 'made up', folderId: 3 })).rejects.toThrow(
      'Failed to Create List: Folder is unknown'
    );
    expect(requests).toHaveLength(1);
  });

  it('should report that the service gave no answer', async () => {
    reply = new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED');

    await expect(run(CreateBrevoList, { name: 'made up', folderId: 3 })).rejects.toThrow(
      'connect ECONNREFUSED'
    );
  });

  it('should report an error that the library has with the answer', async () => {
    reply = { status: 200, data: { id: 7 } };
    const fault = new Error('the answer cannot be converted');
    // as a callback of the library: it rejects with an error that it gets, and can throw when it converts an answer
    const callback = jest.fn();

    await expect(
      new Promise((_resolve, reject) =>
        sendBrevoRequest({ method: 'GET', url: 'https://api.brevo.com/v3/x' }, (...args) => {
          callback(...args);
          if (args[0]) {
            reject(args[0]);
            return;
          }
          throw fault;
        })
      )
    ).rejects.toBe(fault);

    expect(requests).toHaveLength(1);
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback).toHaveBeenLastCalledWith(fault, null, null);
  });

  it('should end the call of an action whose answer the library cannot convert', async () => {
    reply = { status: 201, data: { id: 7 } };
    const convert = jest.spyOn(ObjectSerializer, 'deserialize').mockImplementation(() => {
      throw new Error('the answer cannot be converted');
    });

    try {
      await expect(run(CreateBrevoList, { name: 'made up', folderId: 3 })).rejects.toThrow(
        'the answer cannot be converted'
      );
      expect(convert).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(1);
    } finally {
      convert.mockRestore();
    }
  });

  it('should refuse a form and send nothing', () => {
    const callback = jest.fn();

    sendBrevoRequest(
      { method: 'POST', url: 'https://api.brevo.com/v3/x', form: { a: 1 } },
      callback
    );

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0].message).toBe('A form cannot be sent to Brevo');
    expect(requests).toHaveLength(0);
  });
});
