// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { ObjectSerializer } from '@getbrevo/brevo';
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import CreateBrevoCompany from '../apps/brevo/actions/create-company.action';
import CreateBrevoList from '../apps/brevo/actions/create-list.action';
import GetBrevoList from '../apps/brevo/actions/get-list.action';
import ListBrevoLists from '../apps/brevo/actions/list-lists.action';
import UpdateBrevoCompany from '../apps/brevo/actions/update-company.action';
import UpdateBrevoDeal from '../apps/brevo/actions/update-deal.action';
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

  it('should end the call with the error of the library that cannot read an answer', async () => {
    reply = { status: 200, data: { id: 7 } };
    const callback = jest.fn((_error: any, _response: any, _body: any) => {
      if (callback.mock.calls.length === 1) {
        throw new Error('the answer cannot be read');
      }
    });

    sendBrevoRequest({ method: 'GET', url: 'https://api.brevo.com/v3/x' }, callback);
    await new Promise(setImmediate);

    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[0][0]).toBeNull();
    expect(callback.mock.calls[1][0].message).toBe('the answer cannot be read');
    expect(callback.mock.calls[1][1]).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it('should give the library the error that it raises for an error of the service', async () => {
    reply = { status: 400, data: { message: 'bad' } };
    const callback = jest.fn((_error: any, _response: any, _body: any) => {
      if (callback.mock.calls.length === 1) {
        throw new Error('the error cannot be read');
      }
    });

    sendBrevoRequest({ method: 'GET', url: 'https://api.brevo.com/v3/x' }, callback);
    await new Promise(setImmediate);

    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[0][0].message).toBe('Request failed with status code 400');
    expect(callback.mock.calls[1][0].message).toBe('the error cannot be read');
    expect(callback.mock.calls[1][1]).toBeNull();
  });

  it('should end an action with the error of an answer that the library cannot read', async () => {
    reply = { status: 201, data: { id: 7 } };
    const deserialize = jest.spyOn(ObjectSerializer, 'deserialize').mockImplementation(() => {
      throw new Error('the answer cannot be read');
    });

    try {
      await expect(run(CreateBrevoList, { name: 'made up', folderId: 3 })).rejects.toThrow(
        'the answer cannot be read'
      );
    } finally {
      deserialize.mockRestore();
    }
    expect(requests).toHaveLength(1);
  });

  it('should link deals when updating a company via link-unlink', async () => {
    reply = { status: 204 };

    await expect(
      run(UpdateBrevoCompany, {
        companyId: 'comp-1',
        name: 'Acme',
        linkedDeals: ['deal-1', 'deal-2'],
        linkedContactsIds: [42],
      })
    ).resolves.toEqual({ success: true });

    expect(requests).toHaveLength(2);
    expect(requests[0].method).toBe('patch');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/companies/comp-1');
    expect(JSON.parse(requests[0].data)).toEqual({ name: 'Acme' });
    expect(requests[1].method).toBe('patch');
    expect(requests[1].url).toBe('https://api.brevo.com/v3/companies/link-unlink/comp-1');
    expect(JSON.parse(requests[1].data)).toEqual({
      linkDealsIds: ['deal-1', 'deal-2'],
      linkContactIds: [42],
    });
  });

  it('should link deals only when updating a company without field changes', async () => {
    reply = { status: 204 };

    await expect(
      run(UpdateBrevoCompany, {
        companyId: 'comp-1',
        linkedDeals: ['deal-9'],
      })
    ).resolves.toEqual({ success: true });

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('patch');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/companies/link-unlink/comp-1');
    expect(JSON.parse(requests[0].data)).toEqual({ linkDealsIds: ['deal-9'] });
  });

  it('should link companies when updating a deal via link-unlink', async () => {
    reply = { status: 204 };

    await expect(
      run(UpdateBrevoDeal, {
        dealId: 'deal-1',
        name: 'Renewal',
        linkedCompaniesIds: ['comp-1', 'comp-2'],
        linkedContactsIds: [7],
      })
    ).resolves.toEqual({ success: true });

    expect(requests).toHaveLength(2);
    expect(requests[0].method).toBe('patch');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/crm/deals/deal-1');
    expect(JSON.parse(requests[0].data)).toEqual({ name: 'Renewal' });
    expect(requests[1].method).toBe('patch');
    expect(requests[1].url).toBe('https://api.brevo.com/v3/crm/deals/link-unlink/deal-1');
    expect(JSON.parse(requests[1].data)).toEqual({
      linkCompanyIds: ['comp-1', 'comp-2'],
      linkContactIds: [7],
    });
  });

  it('should link companies only when updating a deal without field changes', async () => {
    reply = { status: 204 };

    await expect(
      run(UpdateBrevoDeal, {
        dealId: 'deal-1',
        linkedCompaniesIds: ['comp-9'],
      })
    ).resolves.toEqual({ success: true });

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('patch');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/crm/deals/link-unlink/deal-1');
    expect(JSON.parse(requests[0].data)).toEqual({ linkCompanyIds: ['comp-9'] });
  });

  it('should send linkedDealsIds when creating a company', async () => {
    reply = { status: 201, data: { id: 'comp-1' } };

    await expect(
      run(CreateBrevoCompany, { name: 'Acme', linkedDeals: ['deal-1'] })
    ).resolves.toEqual({ id: 'comp-1' });

    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('post');
    expect(requests[0].url).toBe('https://api.brevo.com/v3/companies');
    expect(JSON.parse(requests[0].data)).toEqual({ name: 'Acme', linkedDealsIds: ['deal-1'] });
  });

  it('should report that company fields were saved when link-unlink fails after the fields PATCH', async () => {
    const replies: IReply[] = [
      { status: 204 },
      { status: 400, data: { message: 'Deal not found' } },
    ];
    let idx = 0;
    const baseAdapter = axios.defaults.adapter!;
    axios.defaults.adapter = async (config) => {
      reply = replies[idx++];
      return (baseAdapter as any)(config);
    };

    await expect(
      run(UpdateBrevoCompany, {
        companyId: 'comp-1',
        name: 'Acme',
        linkedDeals: ['deal-missing'],
      })
    ).rejects.toThrow(
      'Failed to Update Company: company fields were saved, but links were not updated: Deal not found'
    );

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe('https://api.brevo.com/v3/companies/comp-1');
    expect(requests[1].url).toBe('https://api.brevo.com/v3/companies/link-unlink/comp-1');
  });

  it('should report that deal fields were saved when link-unlink fails after the fields PATCH', async () => {
    const replies: IReply[] = [
      { status: 204 },
      { status: 400, data: { message: 'Company not found' } },
    ];
    let idx = 0;
    const baseAdapter = axios.defaults.adapter!;
    axios.defaults.adapter = async (config) => {
      reply = replies[idx++];
      return (baseAdapter as any)(config);
    };

    await expect(
      run(UpdateBrevoDeal, {
        dealId: 'deal-1',
        name: 'Renewal',
        linkedCompaniesIds: ['comp-missing'],
      })
    ).rejects.toThrow(
      'Failed to Update Deal: deal fields were saved, but links were not updated: Company not found'
    );

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe('https://api.brevo.com/v3/crm/deals/deal-1');
    expect(requests[1].url).toBe('https://api.brevo.com/v3/crm/deals/link-unlink/deal-1');
  });
});
