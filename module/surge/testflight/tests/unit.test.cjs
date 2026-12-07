const test = require('node:test');
const assert = require('node:assert/strict');
const { defaults, run, request, response } = require('./helpers.cjs');

test('module country overrides old BoxJS settings without reading or writing storage', async () => {
  const result = await run('request', {
    argument: defaults.replace('CountryCode=US', 'CountryCode=JP'),
    storage: JSON.stringify({ TestFlight: { Settings: { CountryCode: 'CN', MultiAccount: true } } }),
  });
  assert.equal(JSON.parse(result.output.body).storeFrontIdentifier, '143462-19,29');
  assert.deepEqual(result.reads, []);
  assert.deepEqual(result.writes, []);
});

test('new account installation endpoint follows the country parameter', async () => {
  const result = await run('request', {
    request: request('/v1/accounts/account-id/apps/app-id/install', { storefrontId: '143465-19,29', token: 'keep' }),
    argument: defaults.replace('CountryCode=US', 'CountryCode=HK'),
  });
  assert.deepEqual(JSON.parse(result.output.body), { storefrontId: '143463-19,29', token: 'keep' });
});

test('new account installation endpoint supplies missing storefrontId', async () => {
  const result = await run('request', { request: request('/v2/accounts/account-id/install', { appId: 'app-id' }) });
  assert.deepEqual(JSON.parse(result.output.body), { appId: 'app-id', storefrontId: '143441-19,29' });
});

test('AUTO leaves both login and installation country untouched', async () => {
  for (const req of [request('/v1/session/authenticate', { storeFrontIdentifier: '143465-19,29' }),
    request('/v3/accounts/account-id/apps/app-id/install', { storefrontId: '143465-19,29' })]) {
    const result = await run('request', { request: req, argument: defaults.replace('CountryCode=US', 'CountryCode=AUTO') });
    assert.deepEqual(JSON.parse(result.output.body), JSON.parse(req.body));
  }
});

test('legacy build installation endpoint also follows the target country', async () => {
  const result = await run('request', {
    request: request('/v1/accounts/account-id/apps/app-id/builds/build-id/install', { storefrontId: '143465-19,29' }),
  });
  assert.equal(JSON.parse(result.output.body).storefrontId, '143441-19,29');
});

test('non-install account requests keep their storefront', async () => {
  const result = await run('request', { request: request('/v1/accounts/account-id/settings', { storefrontId: '143465' }) });
  assert.equal(JSON.parse(result.output.body).storefrontId, '143465');
});

test('MultiAccount cannot enable cached authentication even when passed manually', async () => {
  const req = request('/v1/accounts/11111111-1111-1111-1111-111111111111/apps', {});
  req.method = 'GET';
  req.headers['X-Session-Id'] = 'live-session';
  const storage = JSON.stringify({ TestFlight: { Settings: { MultiAccount: true }, Caches: {
    data: { accountId: '22222222-2222-2222-2222-222222222222' }, headers: { 'X-Session-Id': 'cached-session' },
  } } });
  const result = await run('request', { request: req, storage, argument: defaults + '&MultiAccount=true' });
  assert.equal(result.output.url, req.url);
  assert.deepEqual(result.output.headers, req.headers);
  assert.deepEqual(result.reads, []);
  assert.deepEqual(result.writes, []);
});

test('authentication responses never save account tokens', async () => {
  const body = { data: { accountId: 'account-id', termsAndConditions: 'keep', hasNewTermsAndConditions: true } };
  const result = await run('response', { response: response(body), argument: defaults + '&MultiAccount=true' });
  assert.deepEqual(JSON.parse(result.output.body), body);
  assert.deepEqual(result.reads, []);
  assert.deepEqual(result.writes, []);
});

function build(platform, appleSilicon) {
  return { platform, compatible: false, platformCompatible: false, hardwareCompatible: false,
    osCompatible: false, permission: 'view', deviceFamilyInfo: [], compatibilityData: { compatibleDeviceFamilies: [] },
    ...(platform === 'osx' ? { macBuildCompatibility: { runsOnAppleSilicon: appleSilicon, runsOnIntel: false } } : {}) };
}

test('universal application list enables iOS and Apple Silicon builds only', async () => {
  const platforms = [build('ios'), build('osx', true), build('osx', false), build('appletvos')].map(build => ({ build }));
  const body = { error: null, data: [{ platforms }, { previouslyTested: false, platforms: [{ build: build('ios') }] }] };
  const result = await run('response', { request: request('/v1/accounts/account-id/apps', {}), response: response(body) });
  const apps = JSON.parse(result.output.body).data;
  for (const index of [0, 1]) {
    const actual = apps[0].platforms[index].build;
    assert.equal(actual.compatible, true);
    assert.equal(actual.permission, 'install');
    assert.equal(actual.compatibilityData.compatibleDeviceFamilies.length, 4);
    assert.equal(actual.deviceFamilyInfo.length, 3);
  }
  assert.equal(apps[0].platforms[1].build.macBuildCompatibility.runsOnIntel, true);
  assert.equal(apps[0].platforms[2].build.compatible, false);
  assert.equal(apps[0].platforms[3].build.compatible, false);
  assert.equal(apps[1].platforms[0].build.compatible, false);
});

test('Universal=false preserves compatibility even with an old BoxJS override', async () => {
  const body = { error: null, data: [{ platforms: [{ build: build('ios') }] }] };
  const result = await run('response', {
    request: request('/v1/accounts/account-id/apps', {}), response: response(body),
    argument: defaults.replace('Universal=true', 'Universal=false'),
    storage: JSON.stringify({ TestFlight: { Settings: { Universal: true } } }),
  });
  assert.deepEqual(JSON.parse(result.output.body), body);
});

test('universal support applies to build history and train endpoints', async () => {
  const cases = [
    ['/v1/accounts/account-id/apps/app-id/builds', { currentBuild: build('ios'), builds: [build('ios')] }],
    ['/v2/accounts/account-id/apps/app-id/platforms/ios/trains/train-id/builds', [build('ios')]],
  ];
  for (const [url, data] of cases) {
    const result = await run('response', { request: request(url, {}), response: response({ error: null, data }) });
    const actual = JSON.parse(result.output.body).data;
    for (const item of Array.isArray(actual) ? actual : [actual.currentBuild, ...actual.builds]) assert.equal(item.compatible, true);
  }
});

test('AlwaysShowInstall changes FULL only when enabled', async () => {
  const body = { error: null, data: { status: 'FULL', app: { eligibility: { status: 'INELIGIBLE' } } } };
  for (const enabled of [false, true]) {
    const result = await run('response', {
      request: request('/v1/accounts/account-id/ru/invite-id', {}), response: response(body),
      argument: defaults.replace('AlwaysShowInstall=false', `AlwaysShowInstall=${enabled}`),
    });
    const actual = JSON.parse(result.output.body).data;
    assert.equal(actual.status, enabled ? 'OPEN' : 'FULL');
    if (enabled) assert.deepEqual(actual.app.eligibility, { status: 'NO_CRITERIA', criteria: null });
  }
});

test('MergeNotifications copies the current platform email preference only when enabled', async () => {
  const body = { platformUpdates: { ios: { emailEnabled: false }, osx: { emailEnabled: true } } };
  for (const enabled of [false, true]) {
    const result = await run('request', {
      request: request('/v1/accounts/settings/notifications/apps/app-id', body, { 'User-Agent': 'TestFlight iPhone' }),
      argument: defaults.replace('MergeNotifications=false', `MergeNotifications=${enabled}`),
    });
    const actual = JSON.parse(result.output.body);
    if (enabled) for (const platform of ['ios', 'osx', 'appletvos', 'xros']) assert.equal(actual.platformUpdates[platform].emailEnabled, false);
    else assert.deepEqual(actual, body);
  }
});

test('invalid JSON and non-JSON pass through unchanged', async () => {
  for (const kind of ['request', 'response']) {
    for (const contentType of ['application/json', 'text/plain']) {
      const input = { headers: { 'Content-Type': contentType }, body: 'not json' };
      const result = await run(kind, kind === 'request'
        ? { request: { ...request('/v1/session/authenticate', {}), ...input } }
        : { response: { status: 200, ...input } });
      assert.equal(result.output.body, 'not json');
    }
  }
});
