// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// A PayPal connection uses the servers that are stored with it and no others: without a stored environment no
// request is sent, so that nothing runs on the production account unless it was chosen (qoretechnologies/qore#10113)

import { IQoreAppActionWithFunction, QorusRequest } from '@qoretechnologies/ts-toolkit';
import paypal from '../apps/paypal';
import { CapturePayPalOrder, GetPayPalOrder } from '../apps/paypal/actions';
import { PAYPAL_CONN_OPTIONS } from '../apps/paypal/constants';
import { PayPalSubscriptionTrigger } from '../apps/paypal/triggers';

type TRequestSpy = jest.SpyInstance;

describe('PayPal environment', () => {
  let get: TRequestSpy;
  let post: TRequestSpy;

  beforeEach(() => {
    const answer = async () => ({ data: { id: 'X1', links: [], status: 'COMPLETED' } });
    get = jest.spyOn(QorusRequest, 'get').mockImplementation(answer as any);
    post = jest.spyOn(QorusRequest, 'post').mockImplementation(answer as any);
  });
  afterEach(() => jest.restoreAllMocks());

  const context = (environment?: string) =>
    ({
      conn_opts: { token: 'fixture', ...(environment !== undefined && { environment }) },
    }) as any;

  // the URLs of all requests that were sent
  const urls = () =>
    [...get.mock.calls, ...post.mock.calls].map(
      ([config, endpoint]) => `${endpoint.url}${config.path}`
    );

  const calls: [string, (environment?: string) => Promise<unknown>][] = [
    [
      'an action that reads',
      (env) =>
        (GetPayPalOrder as IQoreAppActionWithFunction).api_function(
          { order_id: 'O1' },
          undefined,
          context(env)
        ),
    ],
    [
      'an action that moves money',
      (env) =>
        (CapturePayPalOrder as IQoreAppActionWithFunction).api_function(
          { order_id: 'O1' },
          undefined,
          context(env)
        ),
    ],
    [
      'a trigger',
      (env) =>
        (PayPalSubscriptionTrigger as any).webhook_register(
          { ...context(env), opts: { event_name: 'BILLING.SUBSCRIPTION.CREATED' } },
          'https://hooks.example.test/pp'
        ),
    ],
  ];

  it('has no default value for the option, which is required and has two values', () => {
    expect(PAYPAL_CONN_OPTIONS.environment).not.toHaveProperty('default_value');
    expect(PAYPAL_CONN_OPTIONS.environment.allowed_values.map((v) => v.value)).toEqual([
      'api-m',
      'api-m.sandbox',
    ]);
    const app = paypal('en') as any;
    expect(app.rest_modifiers.required_options.split(',')).toContain('environment');
    expect(app.rest_modifiers.url_template_options).toEqual(['environment']);
    expect(app.rest.url).toBe('https://{{environment}}.paypal.com');
    expect(app.rest.oauth2_token_url).toBe('https://{{environment}}.paypal.com/v1/oauth2/token');
  });

  it.each(calls)('%s without an environment sends no request', async (_name, call) => {
    await expect(call()).rejects.toThrow(/environment/);
    expect(urls()).toEqual([]);
  });

  it.each(calls)('%s with an empty environment sends no request', async (_name, call) => {
    await expect(call('')).rejects.toThrow(/environment/);
    expect(urls()).toEqual([]);
  });

  it.each(
    calls.flatMap(([name, call]) => [
      [name, call, 'api-m', 'https://api-m.paypal.com/'],
      [name, call, 'api-m.sandbox', 'https://api-m.sandbox.paypal.com/'],
    ]) as [string, (environment?: string) => Promise<unknown>, string, string][]
  )('%s uses the stored environment %s', async (_name, call, environment, prefix) => {
    await call(environment);
    expect(urls().length).toBeGreaterThan(0);
    for (const url of urls()) {
      expect(url.startsWith(prefix)).toBe(true);
    }
  });
});
