// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import QuickBooks from 'quickbooks-node-promise';
import { QUICKBOOKS_CONN_OPTIONS } from '../apps/quickbooks/constants';
import { createQuickbooksClient } from '../apps/quickbooks/helpers/constants';
import { ConnectionOptionError } from '../global/helpers/connection-option-error';

jest.mock('quickbooks-node-promise', () => jest.fn());

describe('QuickBooks SDK environment', () => {
  const instance = QUICKBOOKS_CONN_OPTIONS.instance_type;
  const options = { realm_id: 'company', token: 'fixture' };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the production default when the instance type is omitted', () => {
    expect(instance.default_value).toBe('quickbooks');
    createQuickbooksClient(options);
    expect(jest.mocked(QuickBooks).mock.calls[0][0].useProduction).toBe(true);
  });

  it.each([
    ['quickbooks', true],
    ['sandbox-quickbooks', false],
  ] as const)('routes %s to its SDK environment', (instance_type, production) => {
    expect(instance.allowed_values.map(({ value }) => value)).toContain(instance_type);
    createQuickbooksClient({ ...options, instance_type });
    expect(jest.mocked(QuickBooks).mock.calls[0][0].useProduction).toBe(production);
  });

  it.each(['production', 'sandbox', '', 'other'])('rejects "%s" before creating a client', (instance_type) => {
    expect(() => createQuickbooksClient({ ...options, instance_type })).toThrow(ConnectionOptionError);
    expect(QuickBooks).not.toHaveBeenCalled();
  });
});
