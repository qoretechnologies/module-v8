// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
'use strict';
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { createHash, createPublicKey, verify } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { Readable, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { runInNewContext } = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

/** Headers that follow-redirects sends with the request that follows a redirect to location. Its documented
 *  custom-protocol wrapper runs over an in-memory transport: nothing is resolved, connected or sent. */
function redirectedHeaders(followRedirects, location, options) {
  const sent = [];
  const transport = {
    request(requestOptions, onResponse) {
      const request = new EventEmitter();
      request.destroy = () => request;
      request.end = () => {
        sent.push({ ...requestOptions.headers });
        const redirect = sent.length === 1;
        setImmediate(onResponse, { statusCode: redirect ? 302 : 204, headers: redirect ? { location } : {}, destroy() {} });
      };
      return request;
    },
  };
  return new Promise((resolve, reject) => {
    const request = followRedirects.wrap({ http: transport }).http.request(
      { hostname: 'origin.invalid', path: '/', ...options }, () => resolve(sent[1]));
    request.on('error', reject);
    request.end();
  });
}

/** The cmd.exe metacharacters in text that are outside double quotes; cmd.exe toggles quoting at every quote. */
function unquotedMetaChars(text) {
  let quoted = false;
  return [...text].filter(char => {
    if (char === '"') {
      quoted = !quoted;
    }
    return !quoted && '&|<>^()'.includes(char);
  }).join('');
}

/** A Handlebars AST for {{#missing}}{{/missing}} whose block program has the given blockParams, if any. */
function templateAst(blockParams) {
  const loc = { start: { line: 1, column: 0 } };
  const strip = { open: false, close: false };
  const program = { type: 'Program', body: [], loc, ...(blockParams === undefined ? {} : { blockParams }) };
  return { type: 'Program', loc, body: [{ type: 'BlockStatement', params: [], program, loc,
    path: { type: 'PathExpression', data: false, depth: 0, parts: ['missing'], original: 'missing', loc },
    openStrip: strip, inverseStrip: strip, closeStrip: strip }] };
}

/** Exercise security fixes through the production SDK dependency paths, offline. */
async function verifyDependencies(root, includeBuildDependencies = false) {
  const fromRoot = createRequire(path.resolve(root, 'package.json'));
  for (const consumer of ['@cypress/request', 'quickbooks-node-promise', 'google-ads-api']) {
    const fromConsumer = createRequire(fromRoot.resolve(consumer));
    const uuid = fromConsumer('uuid');
    assert.equal(uuid.version(uuid.v4()), 4, consumer);
    assert.equal(uuid.v5('www.example.com', uuid.v5.DNS), '2ed6657d-e927-568b-95e1-2665a8aea6a2');
    for (const method of ['v3', 'v5']) {
      const buffer = Buffer.alloc(16, 0xa5);
      for (const offset of [-1, 1, 100]) {
        assert.throws(() => uuid[method]('x', uuid[method].DNS, buffer, offset), RangeError);
        assert.deepEqual(buffer, Buffer.alloc(16, 0xa5));
      }
      assert.throws(() => uuid[method]('x', uuid[method].DNS, Buffer.alloc(15)), RangeError);
    }
  }
  // @cypress/request's pinned qs: comma-format arrays of values without a primitive conversion no longer throw an
  // uncaught TypeError (GHSA-6pq8-jhm2-2vcw, fixed after 6.16.0)
  const requestQs = createRequire(fromRoot.resolve('@cypress/request'))('qs');
  for (const value of [Object.create(null), Symbol('qore')]) {
    assert.equal(typeof requestQs.stringify({ a: [value] }, { arrayFormat: 'comma' }), 'string');
  }
  assert.equal(requestQs.stringify({ a: ['x', 'y'] }, { arrayFormat: 'comma', encode: false }), 'a=x,y');
  // Exercise the request library itself, including its UUID-based MIME boundary.
  const { Multipart } = fromRoot('@cypress/request/lib/multipart');
  const multipart = new Multipart({});
  assert.match(multipart.boundary, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // google-ads-api 26 streams search results through stream-json 3 (an ES module, loaded here with require(), as the
  // catalogue's CommonJS code loads google-ads-api): its own copy must bound filter nesting (GHSA-528h-pc64-c93x) and
  // assemble "__proto__" keys as own properties (GHSA-mjw6-4jj6-33hc)
  const adsRequire = createRequire(fromRoot.resolve('google-ads-api'));
  const streamJsonVersion = JSON.parse(fs.readFileSync(path.join(path.dirname(adsRequire.resolve('stream-json')),
    '..', 'package.json'), 'utf8')).version;
  const [major, minor] = streamJsonVersion.split('.').map(Number);
  assert.ok(major > 3 || (major === 3 && minor >= 6), 'stream-json ' + streamJsonVersion + ' is older than 3.6.0');
  const { chain } = adsRequire('stream-chain');
  const { parser } = adsRequire('stream-json');
  const { streamArray } = adsRequire('stream-json/streamers/stream-array.js');
  const Assembler = adsRequire('stream-json/assembler.js').default;
  async function collect(input, ...stages) {
    const rows = [];
    await pipeline(Readable.from([input]), chain([parser.asStream(), ...stages]),
      new Writable({ objectMode: true, write(item, _, done) { rows.push(item); done(); } }));
    return rows;
  }
  // the consumer's own pipeline: a streamed array of result batches
  assert.deepEqual((await collect('[{"results":[{"id":1}]}]', streamArray.asStream())).map(x => x.value),
    [{ results: [{ id: 1 }] }]);
  for (const name of ['pick', 'ignore', 'filter', 'replace']) {
    const filter = adsRequire('stream-json/filters/' + name + '.js').default;
    const options = { filter: name === 'pick' || name === 'filter' ? 'target' : /target/ };
    await assert.rejects(collect('{"nested":'.repeat(1025) + '0' + '}'.repeat(1025), filter.asStream(options)),
      { name: 'RangeError', message: /exceeds maxDepth \(1024\)/ });
  }
  const pick = adsRequire('stream-json/filters/pick.js').default;
  assert.ok((await collect('{"target":42}', pick.asStream({ filter: 'target' }))).length);
  const tokens = await collect('{"__proto__":{"polluted":true},"a":1}');
  const assembler = new Assembler();
  for (const token of tokens) {
    assembler.consume(token);
  }
  assert.equal(Object.getPrototypeOf(assembler.current), Object.prototype);
  assert.deepEqual(Object.keys(assembler.current), ['__proto__', 'a']);
  assert.equal({}.polluted, undefined);
  assert.equal(assembler.current.polluted, undefined);

  // KaTeX, as Notion's Markdown conversion (martian -> remark-math -> micromark-extension-math) loads it: rendering
  // math still works, and a polluted Object.prototype.trust no longer enables untrusted commands (GHSA-238p-pmpm-9mq7,
  // fixed in 0.18.2; 0.16 renders the javascript: link below)
  const martianRequire = createRequire(fromRoot.resolve('@tryfabric/martian'));
  const remarkMathRequire = createRequire(martianRequire.resolve('remark-math'));
  const mathRequire = createRequire(remarkMathRequire.resolve('micromark-extension-math'));
  const katex = mathRequire('katex');
  assert.match(katex.renderToString('x^2', { throwOnError: false }), /class="katex"/);
  const renderLink = () => katex.renderToString('\\href{javascript:alert(1)}{x}', { throwOnError: false });
  assert.doesNotMatch(renderLink(), /<a /);
  Object.prototype.trust = true;
  let pollutedLink;
  try {
    pollutedLink = renderLink();
  } finally {
    delete Object.prototype.trust;
  }
  assert.doesNotMatch(pollutedLink, /<a /);

  const webflowRequire = createRequire(fromRoot.resolve('webflow-api'));
  const cryptoRequire = createRequire(webflowRequire.resolve('crypto-browserify'));
  const signRequire = createRequire(cryptoRequire.resolve('browserify-sign'));
  const EC = signRequire('elliptic').ec;
  const ec = new EC('p521');
  const key = ec.keyFromPrivate('1');
  const message = Buffer.from('Qore elliptic regression 888');
  const signature = key.sign(createHash('sha512').update(message).digest());
  // RFC 6979 HMAC-SHA512 reference calculation with fixed 66-byte nonce width;
  // independently derived using BigInt modular arithmetic and OpenSSL ECDH.
  assert.equal(signature.r.toString(16),
    '100048ae3f98f111521fe84a7b81f02cabb311360dc946b90d8d9e36e09b069b68254a16dd54881c15efb1a69913542a12af157aaf6262525fb1d0cabcd3170045d');
  assert.equal(signature.s.toString(16),
    '1bf4f4838e49fb9ded595125c7fd24ce524cd4e815ca67eb8d4ea51ea07f949c8c738900f2315f5c1fe0db69e2f238ad3f04ed6a169b1667d31a49c95cac190999e');
  const pub = key.getPublic();
  const jwk = { kty: 'EC', crv: 'P-521',
    x: Buffer.from(pub.getX().toArray('be', 66)).toString('base64url'),
    y: Buffer.from(pub.getY().toArray('be', 66)).toString('base64url') };
  assert.ok(verify('sha512', message, createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature.toDER())));
  assert.ok(!verify('sha512', Buffer.from('modified'), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature.toDER())));

  // follow-redirects, as axios resolves it: a cross-origin redirect drops credentials however the caller passes them.
  const followRedirects = createRequire(fromRoot.resolve('axios'))('follow-redirects');
  const credentials = { Authorization: 'Bearer token', Cookie: 'session=token', 'Proxy-Authorization': 'Basic token' };
  assert.deepEqual(await redirectedHeaders(followRedirects, 'http://origin.invalid/next', { headers: { ...credentials } }),
    credentials);
  const elsewhere = 'http://redirect.invalid/';
  assert.deepEqual(await redirectedHeaders(followRedirects, elsewhere, { headers: { ...credentials, 'X-Other': 'kept' } }),
    { 'X-Other': 'kept' });
  for (const [advisory, options, expected] of [
    ['GHSA-q3jh-wrc6-jgq8', { headers: [...Object.entries(credentials).flat(), 'X-Other', 'kept'] }, { 'X-Other': 'kept' }],
    ['GHSA-8r9p-f939-6h3c', { sensitiveHeaders: ['X-Api^Key', 'X-Token|Secret', "!#$%&'*+-.^_`|~token"],
      headers: { 'X-Api^Key': 'token', 'X-Token|Secret': 'token', "!#$%&'*+-.^_`|~token": 'token', 'X-Token': 'kept' } },
    { 'X-Token': 'kept' }],
    ['GHSA-mrwp-f3q8-3g9p', { sensitiveHeaders: runInNewContext("['X-Api-Key']"),
      headers: { 'X-Api-Key': 'token', 'X-Other': 'kept' } }, { 'X-Other': 'kept' }],
  ]) {
    assert.deepEqual(await redirectedHeaders(followRedirects, elsewhere, options), expected, advisory);
  }

  // cross-spawn, as google-auth-library resolves it through gaxios, rimraf, glob and foreground-child: the arguments of
  // a batch file stay inside double quotes for cmd.exe, which parses them twice, and line breaks, which cmd.exe cannot
  // escape, are refused. Only Windows runs commands through cmd.exe, so the escaping is checked directly.
  let spawnRequire = fromRoot;
  for (const consumer of ['google-auth-library', 'gaxios', 'rimraf', 'glob', 'foreground-child']) {
    spawnRequire = createRequire(spawnRequire.resolve(consumer));
  }
  const cmdEscape = spawnRequire('cross-spawn/lib/util/escape');
  assert.equal(typeof cmdEscape.batchArgument, 'function', 'GHSA-ghv9-86vm-4v8m');
  assert.equal(cmdEscape.batchArgument('two words'), '"two words"');
  assert.equal(unquotedMetaChars(cmdEscape.batchArgument('" & calc & "')), '', 'GHSA-ghv9-86vm-4v8m');
  for (const escapeFor of [cmdEscape.command, cmdEscape.argument, cmdEscape.batchCommand, cmdEscape.batchArgument]) {
    assert.throws(() => escapeFor('first\r\nsecond'), { name: 'TypeError', message: /line breaks/ }, 'GHSA-ghv9-86vm-4v8m');
  }
  if (includeBuildDependencies) {
    const braces = fromRoot('braces');
    assert.deepEqual(braces.expand('file-{a,b}.txt'), ['file-a.txt', 'file-b.txt']);
    for (const text of ['{'.repeat(200) + 'x' + '}'.repeat(200), '('.repeat(200) + 'x' + ')'.repeat(200)]) {
      for (const method of ['parse', 'compile', 'expand', 'stringify']) {
        assert.throws(() => braces[method](text), { name: 'RangeError', message: 'Brace nesting exceeds 128 levels' });
      }
    }
    // Direct AST APIs also need bounds, independent of the string parser.
    let ast = { type: 'text', value: 'x' };
    for (let i = 0; i < 200; ++i) ast = { type: 'root', nodes: [ast] };
    for (const method of ['compile', 'expand', 'stringify']) {
      assert.throws(() => braces[method](ast), { name: 'RangeError', message: 'Brace nesting exceeds 128 levels' });
    }
    const clone = fromRoot('@ungap/structured-clone').default;
    const input = { values: [1, 'text'] };
    const copied = clone(input);
    assert.equal(copied.values.length, 2);
    assert.equal(copied.values[0], 1);
    assert.equal(copied.values[1], 'text');
    copied.values[0] = 2;
    assert.equal(input.values[0], 1);

    // Handlebars, as ts-jest resolves it: a template cannot reach the Function constructor, a supplied AST cannot
    // inject code, and precompiled source can be inlined in a script element.
    const handlebars = createRequire(fromRoot.resolve('ts-jest'))('handlebars').create();
    handlebars.registerHelper('isFunction', value => String(value === Function));
    assert.equal(handlebars.compile('{{lookup person "name"}}')({ person: { name: 'Qore' } }), 'Qore');
    assert.equal(handlebars.compile('{{isFunction (lookup (lookup fn "__proto__") "constructor")}}')(
      { fn() {} }, { allowProtoMethodsByDefault: true }), 'false', 'GHSA-p8wg-vrv2-v86f');
    for (const blockParams of [undefined, ['item']]) {
      assert.equal(handlebars.compile(templateAst(blockParams))({}), '');
    }
    const marker = 'qoreHandlebarsInjection';
    try {
      const injected = () => templateAst({ length: `(globalThis.${marker} = 0)` });
      assert.throws(() => handlebars.compile(injected())({}), handlebars.Exception, 'GHSA-8r5x-fm3f-whwj');
      assert.throws(() => handlebars.precompile(injected()), handlebars.Exception, 'GHSA-8r5x-fm3f-whwj');
      assert.equal(marker in globalThis, false, 'GHSA-8r5x-fm3f-whwj');
    } finally {
      delete globalThis[marker];
    }
    const inline = 'text</script><script>code</script>';
    assert.equal(handlebars.compile(inline)(), inline);
    assert.doesNotMatch(handlebars.precompile(inline), /<\/script/i, 'GHSA-xw65-4hp5-5hc7');
  }
  return { uuid: 'PASS', qs: 'PASS', stream_json: 'PASS', katex: 'PASS', elliptic: 'PASS', follow_redirects: 'PASS', cross_spawn: 'PASS',
    ...(includeBuildDependencies ? { braces: 'PASS', structured_clone: 'PASS',
      handlebars: 'PASS' } : {}) };
}
module.exports = verifyDependencies;
if (require.main === module) {
  verifyDependencies(process.argv[2] || path.resolve(__dirname, '..'), process.argv.includes('--build'))
    .then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
