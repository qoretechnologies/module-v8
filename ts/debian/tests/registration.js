// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
'use strict';
const assert = require('node:assert/strict');

/**
 * Registers all apps of a catalogue with a stand-in for the Qore module, and checks that they are the expected ones.
 *
 * An app that cannot be registered raises its error here; the module logs it and leaves the app out.
 *
 * Used by production.js for the packaged catalogue, and by test/docker_test/catalogue-registration.test.cjs in CI.
 *
 * @param catalogue the exports of the catalogue's dist/index.js
 * @param expected the identities of expected-inventory.json
 * @returns the number of apps and of actions
 */
exports.checkRegistration = ({ actionsCatalogue, CATALOGUE_PROTOCOL_VERSION }, expected) => {
  const name = ({ app, action }) => (action === undefined ? app : `${app}/${action}`);
  const inventory = [];
  const registered = [];
  const register = (_name, call) => call();
  actionsCatalogue.initializeCatalogue();
  actionsCatalogue.loadAllNewApps();
  actionsCatalogue.registerAppActions({
    getCatalogueProtocolVersion: () => CATALOGUE_PROTOCOL_VERSION,
    registerDiscoveryInventory: (batch) => inventory.push(...batch.map(name)),
    registerApp: (app) => registered.push(app.name),
    registerExistingApp: (app) => registered.push(app.name),
    registerAction: (action) => registered.push(name(action)),
    registerOrSkipApp: register,
    registerOrSkipExistingApp: register,
  });
  const identities = expected.map(name).sort();
  assert.deepEqual(inventory.sort(), identities);
  assert.deepEqual(registered.sort(), identities);
  const apps = expected.filter(({ action }) => action === undefined).length;
  return { apps, actions: expected.length - apps };
};
