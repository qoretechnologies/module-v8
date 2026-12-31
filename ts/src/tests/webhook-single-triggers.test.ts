// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { ActionsCatalogue, CATALOGUE_PROTOCOL_VERSION } from '../ActionsCatalogue';

const registered: any[] = [];

beforeAll(() => {
  const catalogue = new ActionsCatalogue();
  catalogue.initializeCatalogue();
  catalogue.loadAllNewApps();
  catalogue.registerAppActions({
    getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
    registerDiscoveryInventory: () => undefined,
    registerApp: () => undefined,
    registerExistingApp: () => undefined,
    registerAction: (action) => registered.push(action),
    registerOrSkipApp: (_folder, register) => register(),
    registerOrSkipExistingApp: (_name, register) => register(),
  });
});

describe('triggers of services that keep one webhook for an account', () => {
  it('marks them for the module, and nothing else', () => {
    expect(
      registered
        .filter((action) => 'webhook_single' in action)
        .map(({ app, action, webhook_single }) => [app, action, webhook_single])
    ).toEqual([['Messenger360', 'new_message', true]]);
  });

  it('marks each trigger whose removal names no webhook', () => {
    const webhooks = registered.filter((action) => typeof action.webhook_deregister === 'function');
    expect(webhooks.length).toBeGreaterThan(10);

    // a function that takes the context only cannot tell the service which webhook it removes
    expect(
      webhooks
        .filter(
          ({ webhook_deregister, webhook_single }) =>
            webhook_deregister.length < 2 && !webhook_single
        )
        .map(({ app, action }) => [app, action])
    ).toEqual([]);
  });
});
