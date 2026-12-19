// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { getHostNameUrl } from '../../global/helpers/host-name';
import { OdooError, OdooOptionError } from './constants';

/**
 * The connection options that name an Odoo database and the credentials for it.
 *
 * An Odoo Online database is named by its subdomain ("mycompany" in "https://mycompany.odoo.com"); a self-hosted
 * server by its base URL, with the database name when the server hosts more than one database.
 *
 * With an API key, the client uses the JSON-2 API of Odoo 19 and later (/json/2/<model>/<method>, the key as a
 * bearer token); otherwise it logs in with the user name and password (or an API key in place of the password)
 * through the JSON-RPC API (/jsonrpc), which older versions offer.
 */
export type TOdooConnection = {
  subdomain?: string;
  base_url?: string;
  database?: string;
  username?: string;
  password?: string;
  api_key?: string;
};

/**
 * An Odoo search domain: a list of conditions as Odoo takes it ([["name", "ilike", "acme"], "|", ...]), one
 * condition (["name", "ilike", "acme"]), or an object whose entries must each be equal ({ active: true })
 */
export type TOdooDomain = Record<string, unknown> | unknown[];

export type TOdooSearchReadOptions = {
  offset?: number;
  limit?: number;
  order?: string;
  context?: Record<string, unknown>;
};

/** Calls the methods of Odoo models */
export interface IOdooClient {
  /** Returns the records that match a domain, with the given fields (all fields when there are none) */
  searchRead<T = any>(
    model: string,
    domain?: TOdooDomain,
    fields?: string[],
    options?: TOdooSearchReadOptions
  ): Promise<T[]>;
  /** Returns records by ID, with the given fields (all fields when there are none) */
  read<T = any>(model: string, ids: number | number[], fields?: string[]): Promise<T[]>;
  /** Creates a record and returns its ID */
  create(
    model: string,
    values: Record<string, unknown>,
    context?: Record<string, unknown>
  ): Promise<number>;
  /** Writes the same values to the given records */
  update(model: string, ids: number | number[], values: Record<string, unknown>): Promise<boolean>;
  /** Deletes the given records */
  delete(model: string, ids: number | number[]): Promise<boolean>;
  /** Returns the field definitions of a model, with the given attributes (all attributes when there are none) */
  getFields(model: string, attributes?: string[]): Promise<Record<string, any>>;
  /** Returns Odoo's default field values for a new record of the given model */
  defaultGet(model: string, fields: string[]): Promise<Record<string, any>>;
  /**
   * Calls a method of the given records, as a button of Odoo's forms does (as "action_confirm" of a sales order),
   * and returns its result
   *
   * @param context the context of the call, which some methods read (as "skip_backorder" when validating a
   * transfer)
   */
  callMethod(
    model: string,
    method: string,
    ids: number | number[],
    context?: Record<string, unknown>
  ): Promise<any>;
}

/** The time allowed for each request to Odoo */
export const ODOO_REQUEST_TIMEOUT = 60_000;

// a database name, as Odoo accepts it when a database is created
const DATABASE_NAME = /^[a-z0-9][a-z0-9_.-]*$/i;
// an Odoo Online subdomain: one host name label
const SUBDOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i;

const isSet = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/**
 * Returns the URL of a self-hosted Odoo server from the "base_url" option: "http://" or "https://" (the default when
 * the value has no scheme), the host, an optional port and an optional path under which the server is published;
 * no query, fragment or credentials; no trailing "/"
 *
 * @throws OdooOptionError naming the option and the expected form when the value is not such a URL
 */
export const getOdooServerUrl = (value: unknown): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  const fail = (): never => {
    throw new OdooOptionError(
      `connection option "base_url" has the value ${JSON.stringify(value)}, which is not the URL of an Odoo ` +
        `server; enter the address you open Odoo at, for example "https://erp.example.com" or ` +
        `"http://192.168.1.20:8069"`,
      'base_url'
    );
  };
  if (!text || /\s/.test(text)) {
    return fail();
  }
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return fail();
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[?#]/.test(text)
  ) {
    return fail();
  }
  // the server's own pages are not part of its base URL: "https://erp.example.com/odoo" opens the web client
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/(odoo|web)(\/.*)?$/i, '');
  return `${url.protocol}//${url.host}${path}`;
};

/**
 * Returns the URL and database of an Odoo connection, and the API it uses
 *
 * @throws OdooOptionError naming the missing or invalid option
 */
export const getOdooEndpoint = (
  connection: TOdooConnection
): { url: string; database?: string; api: 'json2' | 'jsonrpc' } => {
  let url: string;
  let database: string | undefined;
  if (isSet(connection.base_url)) {
    url = getOdooServerUrl(connection.base_url);
  } else if (isSet(connection.subdomain)) {
    // an Odoo Online database has its subdomain's name, in lower case as Odoo creates it
    let subdomainUrl: string;
    try {
      subdomainUrl = getHostNameUrl('subdomain', connection.subdomain, '.odoo.com', SUBDOMAIN);
    } catch (error) {
      throw new OdooOptionError((error as Error).message, 'subdomain');
    }
    database = new URL(subdomainUrl).hostname.slice(0, -'.odoo.com'.length);
    url = `https://${database}.odoo.com`;
  } else {
    throw new OdooOptionError(
      'the Odoo connection needs the "subdomain" option (for Odoo Online, as "mycompany" in ' +
        '"https://mycompany.odoo.com") or the "base_url" option (for a self-hosted server)'
    );
  }

  if (isSet(connection.database)) {
    database = connection.database.trim();
    if (!DATABASE_NAME.test(database)) {
      throw new OdooOptionError(
        `connection option "database" has the value ${JSON.stringify(connection.database)}, which is not an ` +
          `Odoo database name; enter the name shown in the database selector or in Settings, for example ` +
          `"mycompany"`,
        'database'
      );
    }
  }

  if (isSet(connection.api_key)) {
    return { url, database, api: 'json2' };
  }
  // one of the user name and password: name the missing one
  if (isSet(connection.username) !== isSet(connection.password)) {
    const [missing, given] = isSet(connection.username)
      ? ['password', 'username']
      : ['username', 'password'];
    throw new OdooOptionError(
      `the Odoo connection needs the "${missing}" option with the "${given}" option, or the "api_key" option ` +
        '(Odoo 19 and later) in their place',
      missing
    );
  }
  if (!isSet(connection.username)) {
    throw new OdooOptionError(
      'the Odoo connection needs the "api_key" option (Odoo 19 and later), or the "username" and "password" ' +
        'options'
    );
  }
  if (!database) {
    throw new OdooOptionError(
      'the Odoo connection needs the "database" option to log in with a user name and password to a ' +
        'self-hosted server',
      'database'
    );
  }
  return { url, database, api: 'jsonrpc' };
};

/** Returns an Odoo search domain as the list of conditions that Odoo takes */
export const getOdooDomain = (domain?: TOdooDomain): unknown[] => {
  if (!domain) {
    return [];
  }
  if (Array.isArray(domain)) {
    if (!domain.length) {
      return [];
    }
    // one condition, as ["name", "=", "acme"]: the operators "&", "|" and "!" start a list of conditions
    if (typeof domain[0] === 'string' && !['&', '|', '!'].includes(domain[0])) {
      return [domain];
    }
    return domain;
  }
  return Object.entries(domain).map(([key, value]) => [key, '=', value]);
};

const getIds = (ids: number | number[]): number[] => (Array.isArray(ids) ? ids : [ids]);

/** Returns the message of an error that Odoo returned, as JSON-RPC or JSON-2 report it */
const getOdooErrorMessage = (body: any): string | undefined => {
  const error = body?.error ?? body;
  const message = error?.data?.message ?? error?.message;
  if (typeof message === 'string' && message) {
    const name = error?.data?.name ?? error?.name;
    // an Odoo exception class is reported as "odoo.exceptions.AccessError"; its last part names the failure
    const kind = typeof name === 'string' ? name.split('.').pop() : undefined;
    return kind && kind !== message ? `${kind}: ${message}` : message;
  }
  return undefined;
};

/**
 * Returns why a request could not be sent: fetch() reports "fetch failed" and gives the reason (as a refused
 * connection or an unknown host) as its cause
 */
const getRequestFailure = (error: unknown): string => {
  const message = (value: unknown): string | undefined => {
    const text = (value as { message?: unknown })?.message;
    return typeof text === 'string' && text ? text : undefined;
  };
  const reason = message(error) ?? String(error);
  const cause = (error as { cause?: unknown })?.cause;
  const detail = message(cause) ?? (cause === undefined ? undefined : String(cause));
  return detail && detail !== reason ? `${reason} (${detail})` : reason;
};

/** Sends a JSON request to Odoo and returns the parsed response body */
const postJson = async (
  url: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<any> => {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ODOO_REQUEST_TIMEOUT),
    });
    // the body is read under the same time limit: a server that stops sending it fails here
    text = await response.text();
  } catch (error) {
    throw new OdooError(`cannot reach the Odoo server at ${url}: ${getRequestFailure(error)}`);
  }
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!response.ok) {
    const odooMessage = getOdooErrorMessage(data);
    const message = odooMessage ?? (text.trim().slice(0, 200) || response.statusText);
    // a page that Odoo did not answer with an error of its own: the URL does not lead to the API
    const hint =
      response.status === 404 && !odooMessage
        ? '; check the server URL, and that the server is Odoo 19 or later when using an API key'
        : '';
    throw new OdooError(`Odoo returned HTTP ${response.status} for ${url}: ${message}${hint}`);
  }
  if (!text.trim()) {
    throw new OdooError(`Odoo returned an empty response for ${url}`);
  }
  if (data === undefined) {
    throw new OdooError(
      `Odoo returned a response that is not JSON for ${url}: ${text.trim().slice(0, 200)}`
    );
  }
  return data;
};

/** Calls models through the JSON-2 API (Odoo 19 and later): named arguments, the API key as a bearer token */
class OdooJson2Client implements IOdooClient {
  constructor(
    private readonly url: string,
    private readonly apiKey: string,
    private readonly database?: string
  ) {}

  private async call(model: string, method: string, args: Record<string, unknown>): Promise<any> {
    const headers: Record<string, string> = { Authorization: `bearer ${this.apiKey}` };
    if (this.database) {
      headers['X-Odoo-Database'] = this.database;
    }
    return postJson(
      `${this.url}/json/2/${encodeURIComponent(model)}/${encodeURIComponent(method)}`,
      args,
      headers
    );
  }

  async searchRead<T = any>(
    model: string,
    domain?: TOdooDomain,
    fields: string[] = [],
    options: TOdooSearchReadOptions = {}
  ): Promise<T[]> {
    return this.call(model, 'search_read', {
      domain: getOdooDomain(domain),
      ...(fields.length ? { fields } : {}),
      ...(options.offset ? { offset: options.offset } : {}),
      ...(options.limit ? { limit: options.limit } : {}),
      ...(options.order ? { order: options.order } : {}),
      ...(options.context ? { context: options.context } : {}),
    });
  }

  async read<T = any>(model: string, ids: number | number[], fields: string[] = []): Promise<T[]> {
    return this.call(model, 'read', { ids: getIds(ids), ...(fields.length ? { fields } : {}) });
  }

  async create(
    model: string,
    values: Record<string, unknown>,
    context?: Record<string, unknown>
  ): Promise<number> {
    const ids = await this.call(model, 'create', {
      vals_list: [values],
      ...(context ? { context } : {}),
    });
    const id = Array.isArray(ids) ? ids[0] : ids;
    if (typeof id !== 'number') {
      throw new OdooError(
        `Odoo did not return the ID of the new ${model} record: ${JSON.stringify(ids)}`
      );
    }
    return id;
  }

  async update(
    model: string,
    ids: number | number[],
    values: Record<string, unknown>
  ): Promise<boolean> {
    return (await this.call(model, 'write', { ids: getIds(ids), vals: values })) !== false;
  }

  async delete(model: string, ids: number | number[]): Promise<boolean> {
    await this.call(model, 'unlink', { ids: getIds(ids) });
    return true;
  }

  async getFields(model: string, attributes: string[] = []): Promise<Record<string, any>> {
    return this.call(model, 'fields_get', attributes.length ? { attributes } : {});
  }

  async defaultGet(model: string, fields: string[]): Promise<Record<string, any>> {
    // Odoo 19+ JSON-2 binds kwargs strictly by signature; BaseModel.default_get renamed `fields_list` to `fields` in 19.0
    return this.call(model, 'default_get', { fields });
  }

  async callMethod(
    model: string,
    method: string,
    ids: number | number[],
    context?: Record<string, unknown>
  ): Promise<any> {
    return this.call(model, method, { ids: getIds(ids), ...(context ? { context } : {}) });
  }
}

/** Calls models through the JSON-RPC API (/jsonrpc, "execute_kw") as a user logged in with a password */
class OdooJsonRpcClient implements IOdooClient {
  private uid?: number;
  private requestId = 0;

  constructor(
    private readonly url: string,
    private readonly database: string,
    private readonly username: string,
    private readonly password: string
  ) {}

  private async rpc(service: string, method: string, args: unknown[]): Promise<any> {
    const body = await postJson(`${this.url}/jsonrpc`, {
      jsonrpc: '2.0',
      method: 'call',
      params: { service, method, args },
      id: ++this.requestId,
    });
    if (body?.error) {
      throw new OdooError(
        getOdooErrorMessage(body) ?? `Odoo returned an error: ${JSON.stringify(body.error)}`
      );
    }
    return body?.result;
  }

  /** Logs in; Odoo answers a refused login with false rather than an error */
  async connect(): Promise<number> {
    const uid = await this.rpc('common', 'login', [this.database, this.username, this.password]);
    if (typeof uid !== 'number' || uid <= 0) {
      throw new OdooError(
        `Odoo refused the user name or password for database "${this.database}" at ${this.url}; check them, ` +
          'or use an API key in place of the password'
      );
    }
    this.uid = uid;
    return uid;
  }

  private async execute(
    model: string,
    method: string,
    args: unknown[],
    kwargs: Record<string, unknown> = {}
  ): Promise<any> {
    const uid = this.uid ?? (await this.connect());
    return this.rpc('object', 'execute_kw', [
      this.database,
      uid,
      this.password,
      model,
      method,
      args,
      kwargs,
    ]);
  }

  async searchRead<T = any>(
    model: string,
    domain?: TOdooDomain,
    fields: string[] = [],
    options: TOdooSearchReadOptions = {}
  ): Promise<T[]> {
    return this.execute(model, 'search_read', [getOdooDomain(domain)], {
      ...(fields.length ? { fields } : {}),
      ...(options.offset ? { offset: options.offset } : {}),
      ...(options.limit ? { limit: options.limit } : {}),
      ...(options.order ? { order: options.order } : {}),
      ...(options.context ? { context: options.context } : {}),
    });
  }

  async read<T = any>(model: string, ids: number | number[], fields: string[] = []): Promise<T[]> {
    return this.execute(model, 'read', [getIds(ids)], fields.length ? { fields } : {});
  }

  async create(
    model: string,
    values: Record<string, unknown>,
    context?: Record<string, unknown>
  ): Promise<number> {
    const id = await this.execute(model, 'create', [values], context ? { context } : {});
    const recordId = Array.isArray(id) ? id[0] : id;
    if (typeof recordId !== 'number') {
      throw new OdooError(
        `Odoo did not return the ID of the new ${model} record: ${JSON.stringify(id)}`
      );
    }
    return recordId;
  }

  async update(
    model: string,
    ids: number | number[],
    values: Record<string, unknown>
  ): Promise<boolean> {
    return (await this.execute(model, 'write', [getIds(ids), values])) !== false;
  }

  async delete(model: string, ids: number | number[]): Promise<boolean> {
    await this.execute(model, 'unlink', [getIds(ids)]);
    return true;
  }

  async getFields(model: string, attributes: string[] = []): Promise<Record<string, any>> {
    return this.execute(model, 'fields_get', [], attributes.length ? { attributes } : {});
  }

  async defaultGet(model: string, fields: string[]): Promise<Record<string, any>> {
    return this.execute(model, 'default_get', [fields], {});
  }

  async callMethod(
    model: string,
    method: string,
    ids: number | number[],
    context?: Record<string, unknown>
  ): Promise<any> {
    return this.execute(model, method, [getIds(ids)], context ? { context } : {});
  }
}

/**
 * Returns a client for an Odoo connection; a client that logs in with a password has logged in
 *
 * @throws OdooError when an option is missing or invalid, a request fails or Odoo reports an error
 */
export const createOdooClient = async (connection: TOdooConnection): Promise<IOdooClient> => {
  const { url, database, api } = getOdooEndpoint(connection);
  if (api === 'json2') {
    return new OdooJson2Client(url, (connection.api_key as string).trim(), database);
  }
  const client = new OdooJsonRpcClient(
    url,
    database as string,
    (connection.username as string).trim(),
    connection.password as string
  );
  await client.connect();
  return client;
};
