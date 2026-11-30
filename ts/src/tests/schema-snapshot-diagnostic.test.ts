// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { appSchemaMetadata, SNAPSHOTS_ENV } from '../schema-cache/apps';
import { hubspotSchemaMetadata, schemaNames, SNAPSHOT_ENV } from '../schema-cache/hubspot';

const cases = [
  { app: 'hubspot', variable: SNAPSHOT_ENV, configure: (pin: string) => pin,
    metadata: hubspotSchemaMetadata, setup: 'qore-hubspot-schemas update' },
  { app: 'trello', variable: SNAPSHOTS_ENV, configure: (pin: string) => JSON.stringify({ trello: pin }),
    metadata: () => appSchemaMetadata('trello'), setup: 'qore-app-schemas update' },
];

it.each(cases)('Explains a superseded $app snapshot only when the cache selects another snapshot', (item) => {
  const cache = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qore-schema-cache-')));
  const previous = process.env[item.variable];
  try {
    const manifest = JSON.stringify({ format: 1, app: item.app, contract: 'previous-catalogue',
      files: Object.fromEntries(schemaNames.map(name => [name, {}])) });
    const id = createHash('sha256').update(manifest).digest('hex');
    const pin = path.join(cache, 'snapshots', id);
    fs.mkdirSync(pin, { recursive: true });
    fs.writeFileSync(path.join(pin, 'manifest.json'), manifest);
    process.env[item.variable] = item.configure(pin);

    const active = path.join(cache, 'active.json');
    for (const selection of [undefined, 'invalid JSON', JSON.stringify({ current: id })]) {
      if (selection) fs.writeFileSync(active, selection);
      expect(item.metadata().initialization_error?.desc).toContain(item.setup);
    }
    const current = 'a'.repeat(64);
    fs.mkdirSync(path.join(cache, 'snapshots', current));
    fs.writeFileSync(active, JSON.stringify({ current }));
    const error = item.metadata().initialization_error;
    expect(error?.desc).toContain('SCHEMA-INCOMPATIBLE');
    expect(error?.desc).toContain(pin);
    expect(error?.desc).toContain(path.join(cache, 'snapshots', current));
    expect(error?.desc).toContain(item.variable);
    expect(error?.desc).toMatch(/fresh shell/);
    expect(error?.desc).not.toContain(item.setup);
  } finally {
    if (previous === undefined) delete process.env[item.variable];
    else process.env[item.variable] = previous;
    fs.rmSync(cache, { recursive: true, force: true });
  }
});
