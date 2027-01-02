// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// The check of the packaged catalogue (ts/debian/tests/production.js) knows all callbacks that the catalogue needs.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { checkRegistration } = require('../../ts/debian/tests/registration.js');

const expected = require('../../ts/debian/expected-inventory.json');

test('the catalogue registers the expected apps and actions', () => {
  const { apps, actions } = checkRegistration(require('../../ts/dist/index.js'), expected);
  assert.ok(apps > 0 && actions > apps);
});

test('an identity that is not registered is an error', () => {
  assert.throws(() => checkRegistration(require('../../ts/dist/index.js'), [...expected, { app: 'Invented' }]),
    { code: 'ERR_ASSERTION' });
});

test('CI runs each Node.js test of this directory on both systems', () => {
  const tests = fs.readdirSync(__dirname).filter((file) => /\.test\.[cm]?js$/.test(file));
  assert.ok(tests.includes(path.basename(__filename)));
  for (const script of ['test-ubuntu.sh', 'test-alpine.sh']) {
    const text = fs.readFileSync(path.join(__dirname, script), 'utf8');
    assert.deepEqual(tests.filter((file) => !text.includes(`/test/docker_test/${file}"`)), [], script);
  }
});
