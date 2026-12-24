// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import hubspotApp from '../apps/hubspot';
import * as os from 'node:os';
import * as path from 'node:path';
import { hubspotContract, normalizeSchema, schemaCompatibilityDigest, schemaNames, verifySnapshot, readFile,
  verifySchemaCompatibility } from '../schema-cache/hubspot';
import {
  activateSnapshot, activeSnapshot, download, Inputs, installSnapshot, selectDownloads, withCacheLock,
} from '../schema-cache/hubspot-store';
import { EXIT_REFUSED, exitStatus, SchemaRefusedError } from '../schema-cache/schema-errors';
import compatibility from '../schema-cache/hubspot-compatibility.json';

// Qore-owned minimal fixtures. No upstream document, descriptions or data types are embedded.
function inputs(revision = 'one'): Inputs {
  return Object.fromEntries(schemaNames.map(name => {
    const paths: Record<string, any> = {};
    for (const operation of hubspotContract.schemas[name].operations) {
      const route = operation.sourcePaths[operation.sourcePaths.length - 1];
      (paths[route] ||= {})[operation.method] = {
        operationId: `upstream-${operation.action}-${revision}`,
        responses: { '200': { description: 'Synthetic response', content: {
          'application/json': { schema: { $ref: '#/components/schemas/Result' } },
        } } },
      };
    }
    return [name, { source: `fixture:${name}`, bytes: Buffer.from(JSON.stringify({
      openapi: '3.0.1', info: { title: 'Synthetic Qore test fixture', version: revision },
      servers: [{ url: 'https://api.hubapi.com' }], paths,
      components: { schemas: { Result: { type: 'object', properties: { id: { type: 'string' } } } } },
    })) }];
  }));
}

describe('HubSpot schema snapshots', () => {
  let directory: string;
  // the cache refuses a symlinked directory, and os.tmpdir() is one on macOS (/var -> /private/var)
  beforeEach(() => { directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qore-hubspot-cache-'))); });
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  it('Keeps user-facing action presentation independent of downloaded schemas', () => {
    const actions = hubspotApp('en').actions;
    for (const schema of Object.values(hubspotContract.schemas)) {
      for (const operation of schema.operations) {
        const action = actions.find(candidate => candidate.action === operation.action);
        expect(action).toMatchObject(operation.presentation);
        expect(action?.display_name).not.toContain('/crm/');
        expect(action?.desc).toBeTruthy();
      }
    }
    expect(actions.find(action => action.action === 'get-crm-v3-objects-companies_getPage'))
      .toMatchObject({ display_name: 'Retrieve companies', short_desc: 'Retrieve companies' });
  });

  it('Ships a complete, well-formed reviewed fingerprint inventory', () => {
    expect(compatibility.version).toBe(1);
    expect(Object.keys(compatibility.schemas).sort()).toEqual([...schemaNames].sort());
    for (const name of schemaNames) {
      const fingerprints: string[] = (compatibility.schemas as Record<string, string[]>)[name];
      expect(Array.isArray(fingerprints)).toBe(true);
      expect(fingerprints.length).toBeGreaterThan(0);
      for (const fingerprint of fingerprints) {
        expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
      }
      // a duplicated entry would hide a mistyped or missing reviewed revision
      expect(new Set(fingerprints).size).toBe(fingerprints.length);
    }
    // the Lists revisions of 2026-11-10 and 2026-11-13 only add filter descriptions; all three remain accepted
    expect(compatibility.schemas.lists).toEqual([
      'c4da456dbe194f398623c2ddbe17c5ca872062492952733706121193d2ab7d85',
      '40635eb2278899ad8ae6773832aed448febe56a03d8585ad5b77a158424ac4a9',
      '27a94fc244bac5a0eaacebbd339c8f004e83db71439da74d7d250d7b132b33f8',
    ]);
    // the Forms revision of 2026-11-25 only adds get_forms query parameter descriptions, and the revision of
    // 2026-12-22 only rewords descriptions and operation summaries; all three remain accepted, the latest last
    expect(compatibility.schemas.forms).toEqual([
      '07d177d24f26b9dae1597bd86890ce16a0ca791206a25a568ca8ec029971449b',
      '5a9e312967141de2461dc0f6e34f5710aeba1c2b32e694104f81f34b375fa510',
      '60f5a215fddb3282f1dcad22f39c334fdf8e928234e1e674db6e7ccc2281bd16',
    ]);
    // the revision of 2026-12-04 replaces the legacy ticket scopes in HubSpot's shared OAuth scope catalogue, and the
    // revision of 2026-12-05 adds the deal plan and deal plan milestone scopes; the previous fingerprints stay accepted
    // and the reviewed one of 2026-12-05 is the latest
    const scopeRevision: Record<string, string> = {
      companies: '85e2728036845303c944774b3dbbb70bd4e806792458c3eaa3b795ad345c5c44',
      contacts: '47055d7a22c839979304f76bf5104d27a7b32099012e475119987369346d0f57',
      'custom-objects': '70d5fc4be265caeac77152b895fe72816fd442bc0721de2c2dc076055cadef58',
      deals: 'de188c4727657c919815a185a5d246120a83ada5dcd20986edcec53097c69666',
      leads: '9656ed57c3adc1cafbf08f1aeb725e9c9c8c760a05efb301a3ca2437578be32d',
      products: '2dfc47249ec0cb18bd186646d0c6f04d50eff2cf4a9d8f0236848148b90b6f7a',
      tickets: 'cf39d46f40cd9e3863a951cf3d6bfe1bb826119f98d7bc9e3df7a28286a90e09',
      users: 'c4ea26c5bd0503a270a45159c671ef9d1515b38dc7e672710623f1f9c11aa4a1',
    };
    const dealPlanRevision: Record<string, string> = {
      companies: 'ed13d05cb1509c0c45707b60a90e216c6117fe82d619cce51d940ee8cffaeb2f',
      contacts: 'ebb1d0bdbf1ca37d2cd61a7cb2ca5e4851a03ac4d026c8335399b5ea89620a94',
      'custom-objects': '3b2f35e77ebcb73c9102a4459b648c60bc0693f347a7aa90f7d0275f29e898da',
      deals: 'ac6234ca0ce9424514e85eab851462b4fde06ef076ece87c92808124d540966f',
      leads: '8e470d8edb7c220c8219b3d5a7f6debd77144d8e0f245c7de91d86d0f285dc3d',
      products: '8baa70177b90ec45df5ac68bb93f147f431fa65e389d5c496fb03b77d47d19ae',
      tickets: '9114fd2faac869239ce9c34da5ddc50096bac6adee27119b76c7f4c061e2fa40',
      users: '00d140704e7cd40e9a5b72664a5e77b45dfbbec194e3e35a80248983e7843a24',
    };
    expect(Object.keys(dealPlanRevision).sort()).toEqual(Object.keys(scopeRevision).sort());
    for (const [name, fingerprint] of Object.entries(scopeRevision)) {
      const fingerprints: string[] = (compatibility.schemas as Record<string, string[]>)[name];
      expect(fingerprints.length).toBeGreaterThan(2);
      expect(fingerprints[fingerprints.length - 2]).toBe(fingerprint);
      expect(fingerprints[fingerprints.length - 1]).toBe(dealPlanRevision[name]);
    }
  });

  it('Fingerprints the OAuth scope catalogue and the scope alternatives of every supported operation', () => {
    const scopes = (names: string[]) => Object.fromEntries(names.map(name => [name, '']));
    const legacy = ['crm.objects.custom.read', 'tickets.sensitive.v2', 'tickets.highly_sensitive.v2'];
    const current = ['crm.objects.custom.read', 'crm.objects.deal_splits.read', 'crm.objects.quote_templates.read'];
    const withScopes = (names: string[]) => {
      const doc = normalizeSchema('custom-objects', JSON.parse(inputs()['custom-objects'].bytes.toString()));
      doc.components.securitySchemes = { oauth2: { type: 'oauth2', flows: { authorizationCode: {
        authorizationUrl: 'https://app.hubspot.com/oauth/authorize', tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
        scopes: scopes(names) } } } };
      for (const methods of Object.values<any>(doc.paths)) {
        for (const operation of Object.values<any>(methods)) {
          operation.security = names.map(name => ({ oauth2: [name] }));
        }
      }
      return doc;
    };
    const before = withScopes(legacy);
    const after = withScopes(current);
    // only the authorization metadata differs: the routes and operation identities are the same
    expect(Object.keys(after.paths)).toEqual(Object.keys(before.paths));
    for (const [route, methods] of Object.entries<any>(after.paths)) {
      for (const [method, operation] of Object.entries<any>(methods)) {
        expect(operation.operationId).toBe(before.paths[route][method].operationId);
      }
    }
    const reviewed = schemaCompatibilityDigest(after);
    expect(reviewed).not.toBe(schemaCompatibilityDigest(before));
    // the digest is independent of the order of the catalogue's keys
    const reordered = withScopes(current);
    reordered.components.securitySchemes.oauth2.flows.authorizationCode.scopes = scopes([...current].reverse());
    expect(schemaCompatibilityDigest(reordered)).toBe(reviewed);
    // removing a scope from the catalogue or from one operation's alternatives is a further change
    for (const change of [
      (doc: any) => { delete doc.components.securitySchemes.oauth2.flows.authorizationCode.scopes[current[1]]; },
      (doc: any) => { Object.values<any>(Object.values<any>(doc.paths)[0])[0].security.pop(); },
    ]) {
      const changed = structuredClone(after);
      change(changed);
      expect(schemaCompatibilityDigest(changed)).not.toBe(reviewed);
    }
  });

  it('Rejects a named pipe without blocking while opening an offline input', () => {
    const filename = path.join(directory, 'pipe');
    execFileSync('mkfifo', [filename]);
    expect(() => readFile(filename)).toThrow(/invalid file/);
  });

  it('Preserves all stable operation identities across changed upstream IDs and known path aliases', () => {
    let count = 0;
    for (const [name, input] of Object.entries(inputs())) {
      const normalized = normalizeSchema(name, JSON.parse(input.bytes.toString()));
      for (const operation of hubspotContract.schemas[name].operations) {
        expect(normalized.paths[operation.path][operation.method].operationId).toBe(operation.action);
        ++count;
      }
    }
    expect(count).toBe(66);
    expect(hubspotContract.actions).toHaveLength(78);
    expect(new Set(hubspotContract.actions).size).toBe(78);
  });

  it('Rejects missing or ambiguous operations rather than silently reducing the catalogue', () => {
    const doc = JSON.parse(inputs().deals.bytes.toString());
    const route = Object.keys(doc.paths)[0];
    const missing = structuredClone(doc);
    delete missing.paths[route];
    expect(() => normalizeSchema('deals', missing)).toThrow(/INCOMPATIBLE/);
    doc.paths[route.replace('/deals', '/0-3')] = doc.paths[route];
    expect(() => normalizeSchema('deals', doc)).toThrow(/exactly one/);
  });

  it('Detects changes to referenced inputs, outputs and presentation but ignores unrelated publication changes', () => {
    const original = normalizeSchema('companies', JSON.parse(inputs().companies.bytes.toString()));
    const expected = schemaCompatibilityDigest(original);
    const changedPublication = structuredClone(original);
    changedPublication.info.version = 'new publication';
    changedPublication.components.schemas.Unused = { type: 'integer' };
    // Canonical object ordering is independent of JSON serialization order.
    changedPublication.components.schemas.Result = { properties: { id: { type: 'string' } }, type: 'object' };
    expect(schemaCompatibilityDigest(changedPublication)).toBe(expected);
    for (const change of [
      (doc: typeof original) => { doc.components.schemas.Result.properties.id.type = 'integer'; },
      (doc: typeof original) => { doc.components.schemas.Result.required = ['id']; },
      (doc: typeof original) => { doc.components.schemas.Result.properties.id.description = 'New presentation'; },
      (doc: typeof original) => { doc.components.schemas.Result.properties.id.enum = ['limited']; },
      (doc: typeof original) => { doc.components.schemas.Result.properties.extra = { type: 'string' }; },
      (doc: typeof original) => { Object.values<any>(doc.paths)[0].get.parameters = [
        { name: 'newRequired', in: 'query', required: true, schema: { type: 'string' } },
      ]; },
    ]) {
      const changed = structuredClone(original);
      change(changed);
      expect(schemaCompatibilityDigest(changed)).not.toBe(expected);
    }
    // Local reference cycles terminate and remain deterministic.
    original.components.schemas.Result.properties.child = { $ref: '#/components/schemas/Result' };
    expect(schemaCompatibilityDigest(original)).toBe(schemaCompatibilityDigest(structuredClone(original)));
  });

  it('Does not activate an unreviewed schema surface even when its operation inventory matches', async () => {
    const first = await installSnapshot(directory, inputs(), async () => {});
    const refused = await installSnapshot(directory, inputs('two'), async snapshot => {
      verifySchemaCompatibility(snapshot);
    }).catch((error: Error) => error);
    expect((refused as Error).message).toMatch(/supported operation metadata changed/);
    expect(refused).toBeInstanceOf(SchemaRefusedError);
    expect(exitStatus(refused)).toBe(EXIT_REFUSED);
    expect(activeSnapshot(directory)).toBe(first);
  });

  it('Retains reviewed Lists descriptions and permits both revisions while refusing further changes', async () => {
    const previous = inputs();
    const updated = inputs();
    const document = JSON.parse(updated.lists.bytes.toString());
    document.components.schemas.Result.description = 'Synthetic list result';
    document.components.schemas.Result.properties.id.description = 'Synthetic list identifier';
    updated.lists.bytes = Buffer.from(JSON.stringify(document));
    const fingerprint = (name: string, input: Inputs) =>
      schemaCompatibilityDigest(normalizeSchema(name, JSON.parse(input[name].bytes.toString())));
    const before = fingerprint('lists', previous);
    const after = fingerprint('lists', updated);
    expect(after).not.toBe(before);
    const normalized = normalizeSchema('lists', document);
    expect(normalized.components.schemas.Result).toEqual(document.components.schemas.Result);
    expect(Object.values<any>(normalized.paths).flatMap(methods => Object.values<any>(methods))
      .map(operation => operation.operationId).sort())
      .toEqual(hubspotContract.schemas.lists.operations.map(operation => operation.action).sort());

    const saved = compatibility.schemas;
    try {
      // Approve only the synthetic fixtures; downloaded documents never enter this regression suite.
      compatibility.schemas = Object.fromEntries(schemaNames.map(name => [name, [fingerprint(name, previous)]])) as
        typeof compatibility.schemas;
      compatibility.schemas.lists.push(after);
      const qualify = async (snapshot: string) => { verifySchemaCompatibility(snapshot); };
      const first = await installSnapshot(directory, previous, qualify);
      const second = await installSnapshot(directory, updated, qualify);
      expect(second).not.toBe(first);
      expect(activeSnapshot(directory)).toBe(second);

      for (const mutate of [
        (doc: typeof document) => { doc.components.schemas.Result.description = 'Unreviewed description'; },
        (doc: typeof document) => { doc.components.schemas.Result.properties.id.type = 'integer'; },
        (doc: typeof document) => { doc.components.schemas.Result.required = ['id']; },
      ]) {
        const unreviewed = inputs();
        const changed = structuredClone(document);
        mutate(changed);
        unreviewed.lists.bytes = Buffer.from(JSON.stringify(changed));
        await expect(installSnapshot(directory, unreviewed, qualify)).rejects.toThrow(/metadata changed/);
        expect(activeSnapshot(directory)).toBe(second);
      }
      // Rolling back to an older, still reviewed revision continues to qualify.
      verifySchemaCompatibility(first);
      activateSnapshot(directory, first);
      expect(activeSnapshot(directory)).toBe(first);
      expect(await installSnapshot(directory, previous, qualify)).toBe(first);
    } finally {
      compatibility.schemas = saved;
    }
  });

  it('Exits with the refused status for schemas the catalogue has not reviewed', async () => {
    const { cli } = require('../schema-cache/hubspot-cli');
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'qore-hubspot-input-'));
    const messages = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const [name, input] of Object.entries(inputs('unreviewed'))) {
        fs.writeFileSync(path.join(source, `${name}.swagger.json`), input.bytes);
      }
      expect(await cli(['--cache-dir', fs.realpathSync(directory), 'import', source])).toBe(EXIT_REFUSED);
      expect(messages.mock.calls.flat().join('\n')).toMatch(/HUBSPOT-SCHEMA-INCOMPATIBLE/);
    } finally {
      messages.mockRestore();
      fs.rmSync(source, { recursive: true, force: true });
    }
  });

  it('Rejects external and dangling references, unsupported formats and unexpected API servers', () => {
    for (const ref of ['https://example.org/schema.json', '#/components/schemas/Missing']) {
      const doc = JSON.parse(inputs().companies.bytes.toString());
      doc.components.schemas.Result = { $ref: ref };
      expect(() => normalizeSchema('companies', doc)).toThrow(/reference/);
    }
    const doc = JSON.parse(inputs().companies.bytes.toString());
    doc.servers[0].url = 'https://example.org';
    expect(() => normalizeSchema('companies', doc)).toThrow(/API server/);
    doc.openapi = '3.1.0';
    expect(() => normalizeSchema('companies', doc)).toThrow(/OpenAPI 3.0/);
  });

  it('Selects the supported generation rather than a dated LATEST API', () => {
    const catalogue = { results: schemaNames.map(name => ({
      name: hubspotContract.schemas[name].name, group: hubspotContract.schemas[name].group,
      versions: [{ version: '2026-09', stage: 'LATEST', openApi: 'wrong-generation' },
        { version: '3', stage: name === 'forms' ? 'DEVELOPER_PREVIEW' : 'STABLE', openApi: name }],
    })) };
    expect(Object.values(selectDownloads(catalogue))).toEqual(schemaNames);
    catalogue.results[0].versions = [catalogue.results[0].versions[0]];
    expect(() => selectDownloads(catalogue)).toThrow(/supported version missing/);
  });

  it('Rejects arbitrary download URLs before opening a connection', async () => {
    for (const url of ['http://api.hubspot.com/public/api/spec/v1/specs', 'https://example.org/schema',
      'https://user:password@api.hubspot.com/public/api/spec/v1/specs',
      'https://api.hubspot.com/public/api/spec/v2/specs/release/1/version/2026-09']) {
      await expect(download(url)).rejects.toThrow(/unexpected URL/);
    }
  });

  it('Activates only complete qualified snapshots and retains the previous selection on failure', async () => {
    const qualify = jest.fn(async () => {});
    const first = await withCacheLock(directory, () => installSnapshot(directory, inputs(), qualify));
    expect(qualify).toHaveBeenCalledWith(first);
    expect(activeSnapshot(directory)).toBe(first);
    const broken = inputs('two');
    delete broken.contacts;
    await expect(withCacheLock(directory, () => installSnapshot(directory, broken, qualify))).rejects.toThrow(/incomplete/);
    await expect(withCacheLock(directory, () => installSnapshot(directory, inputs('two'), async () => {
      throw new Error('runtime rejected types');
    }))).rejects.toThrow(/runtime rejected/);
    expect(activeSnapshot(directory)).toBe(first);
    const second = await withCacheLock(directory, () => installSnapshot(directory, inputs('two'), qualify));
    expect(second).not.toBe(first);
    expect(JSON.parse(readFile(path.join(directory, 'active.json')).toString()).previous).toBe(path.basename(first));
    await withCacheLock(directory, async () => activateSnapshot(directory, first));
    expect(activeSnapshot(directory)).toBe(first);
    expect(verifySnapshot(second)).toBe(second); // already-running processes can retain the old path
  });

  it('Detects tampering and symlinks and allows replacement of a corrupt older snapshot', async () => {
    const first = await withCacheLock(directory, () => installSnapshot(directory, inputs(), async () => {}));
    const filename = path.join(first, 'companies.json');
    fs.chmodSync(filename, 0o600);
    fs.appendFileSync(filename, ' ');
    expect(() => verifySnapshot(first)).toThrow(/checksum mismatch/);
    const second = await withCacheLock(directory, () => installSnapshot(directory, inputs('two'), async () => {}));
    expect(activeSnapshot(directory)).toBe(second);
    const alias = path.join(directory, 'alias'); fs.symlinkSync(second, alias);
    expect(() => verifySnapshot(alias)).toThrow(/not a symlink/);
    const link = path.join(directory, 'linked-file'); fs.symlinkSync(path.join(second, 'companies.json'), link);
    expect(() => readFile(link)).toThrow();
  });

  it('Serializes updates and releases the lock after an error', async () => {
    await withCacheLock(directory, async () => {
      await expect(withCacheLock(directory, async () => {})).rejects.toThrow(/another updater/);
    });
    await expect(withCacheLock(directory, async () => { throw new Error('test failure'); })).rejects.toThrow('test failure');
    await expect(withCacheLock(directory, async () => 42)).resolves.toBe(42);
  });
});
