const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, run, request, response } = require('./helpers.cjs');

const moduleText = fs.readFileSync(path.join(root, 'TestFlight-NoBoxJS.sgmodule'), 'utf8');
const argumentDefaults = Object.fromEntries(moduleText.match(/^#!arguments=(.+)$/m)[1].split(',').map(pair => pair.split(':')));

function scriptRule(kind, overrides = {}) {
  const line = moduleText.split('\n').find(line => line.includes(`type=http-${kind},`));
  assert.ok(line, `${kind} rule exists`);
  const rule = {};
  for (const item of line.slice(line.indexOf('=') + 1).split(/,\s*/)) {
    const index = item.indexOf('=');
    rule[item.slice(0, index).trim()] = item.slice(index + 1).trim();
  }
  const params = { ...argumentDefaults, ...overrides };
  rule.argument = rule.argument.replace(/\{\{\{(\w+)\}\}\}/g, (_, name) => {
    assert.ok(Object.hasOwn(params, name), `module supplies ${name}`);
    return params[name];
  });
  assert.ok(fs.existsSync(path.join(root, rule['script-path'])), 'local script is bundled');
  return rule;
}

test('module defaults rewrite login and install requests through the bundled request script', async () => {
  const rule = scriptRule('request');
  const pattern = new RegExp(rule.pattern.replaceAll('\\/', '/'));
  assert.equal(rule['requires-body'], '1');
  for (const [url, body, key] of [
    ['/v1/session/authenticate', { storeFrontIdentifier: '143465-19,29' }, 'storeFrontIdentifier'],
    ['/v1/accounts/account-id/apps/app-id/install', { storefrontId: '143465-19,29' }, 'storefrontId'],
  ]) {
    const req = request(url, body);
    assert.ok(pattern.test(req.url));
    const result = await run('request', { request: req, argument: rule.argument });
    assert.equal(JSON.parse(result.output.body)[key], '143441-19,29');
    assert.deepEqual(result.reads, []);
    assert.deepEqual(result.writes, []);
  }
  assert.equal(pattern.test('https://testflight.apple.com.evil.example/v1/session/authenticate'), false);
});

test('module parameter overrides reach both request and response scripts', async () => {
  const overrides = { CountryCode: 'JP', Universal: 'false', AlwaysShowInstall: 'true', MergeNotifications: 'true', LogLevel: 'OFF' };
  const reqRule = scriptRule('request', overrides);
  const resRule = scriptRule('response', overrides);
  const result = await run('request', {
    request: request('/v3/accounts/account-id/install', { storefrontId: '143465-19,29' }), argument: reqRule.argument,
  });
  assert.equal(JSON.parse(result.output.body).storefrontId, '143462-19,29');
  const body = { error: null, data: [{ platforms: [{ build: { platform: 'ios', compatible: false } }] }] };
  const unchanged = await run('response', {
    request: request('/v1/accounts/account-id/apps', {}), response: response(body), argument: resRule.argument,
  });
  assert.deepEqual(JSON.parse(unchanged.output.body), body);
  const install = await run('response', {
    request: request('/v1/accounts/account-id/ru/invite-id', {}),
    response: response({ error: null, data: { status: 'FULL', app: {} } }), argument: resRule.argument,
  });
  assert.equal(JSON.parse(install.output.body).data.status, 'OPEN');
});

test('module response defaults enable compatible app builds', async () => {
  const rule = scriptRule('response');
  const req = request('/v1/accounts/account-id/apps/app-id/builds', {});
  const result = await run('response', {
    request: req, argument: rule.argument,
    response: response({ error: null, data: { currentBuild: { platform: 'ios', compatible: false }, builds: [] } }),
  });
  assert.equal(JSON.parse(result.output.body).data.currentBuild.compatible, true);
  assert.deepEqual(result.reads, []);
  assert.deepEqual(result.writes, []);
});
