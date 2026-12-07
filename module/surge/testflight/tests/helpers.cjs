const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const defaults = 'CountryCode=US&Universal=true&AlwaysShowInstall=false&MergeNotifications=false&LogLevel=OFF';

async function run(kind, options = {}) {
  const request = structuredClone(options.request || {
    url: 'https://testflight.apple.com/v1/session/authenticate',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeFrontIdentifier: '143465-19,29' }),
  });
  const reads = [], writes = [], logs = [];
  const response = structuredClone(options.response || {
    status: 200, headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const context = {
    $environment: { 'surge-version': '5.0' },
    $script: { startTime: Date.now() / 1000 },
    $request: request,
    $argument: options.argument === undefined ? defaults : options.argument,
    $persistentStore: {
      read(key) { reads.push(key); return options.storage || null; },
      write(value, key) { writes.push({ key, value }); return true; },
    },
    console: { log(...args) { logs.push(args.join(' ')); } },
    $done(value) { finish(value); },
  };
  if (kind === 'response') context.$response = response;
  const filename = path.join(root, `TestFlight.${kind}.js`);
  new vm.Script(fs.readFileSync(filename, 'utf8'), { filename }).runInNewContext(context, { timeout: 1000 });
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('$done was not called')), 1500);
  });
  try {
    const output = JSON.parse(JSON.stringify(await Promise.race([done, timeout])));
    return { output, reads, writes, logs };
  } finally {
    clearTimeout(timer);
  }
}

function request(url, body, headers = {}) {
  return { url: `https://testflight.apple.com${url}`, method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

function response(body) {
  return { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

module.exports = { root, defaults, run, request, response };
