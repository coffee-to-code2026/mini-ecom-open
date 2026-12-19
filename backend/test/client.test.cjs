const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('../../miniprogram/services/api');
const { cosThumb } = require('../../miniprogram/utils/image');
const origin = 'http://127.0.0.1:3100';

function wechatStore(t) {
  const values = new Map();
  const appId = 'wx1234567890abcdef';
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const advance = (minutes) => {
    now += minutes * 60000;
  };
  function client(overrides = {}) {
    const calls = [];
    const wx = {
      getStorageSync: (key) => structuredClone(values.get(key)),
      setStorageSync: (key, value) => values.set(key, structuredClone(value)),
      removeStorageSync: (key) => values.delete(key),
      base64ToArrayBuffer: (s) => Buffer.from(s, 'base64'),
      login: ({ success }) => success({ code: 'fresh' }),
      request: (req) => calls.push(req),
    };
    const api = createClient({ origin, tenant: 'local', wechatAppId: appId, wx, ...overrides });
    async function take(path) {
      await new Promise((resolve) => setImmediate(resolve));
      const req = calls.shift();
      assert(req, '缺少请求 ' + path);
      assert.equal(req.url, origin + '/api/v1/' + path);
      return req;
    }
    async function issue(id = 'a', minutes = 120) {
      const req = await take('auth/wechat');
      const iat = Math.floor(now / 1000);
      const claims = { sub: id, tenant: 'local', iat, exp: iat + minutes * 60 };
      const accessToken =
        'jwt.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig';
      const user = { id, nickName: '买家', role: 'admin', phoneNumber: '123' };
      req.success({ statusCode: 201, data: { tenant: 'local', user, accessToken } });
      return accessToken;
    }
    return { api, take, issue, calls };
  }
  return { client, advance, values };
}

test('微信登录记录隔离站点、租户和 AppID，旧 1 小时凭证在临期前复用', async (t) => {
  const { client, advance, values } = wechatStore(t);
  const first = client();
  const login = first.api.login();
  const token = await first.issue('a', 60);
  await login;
  assert.equal(values.size, 1);
  assert.doesNotMatch(JSON.stringify([...values.values()]), /phoneNumber|role/);
  for (const options of [
    { origin: 'https://other.test' },
    { tenant: 'other' },
    { wechatAppId: 'other' },
  ]) {
    const other = client(options);
    assert.equal(await other.api.resume(), undefined);
    assert.equal(other.calls.length, 0);
  }
  advance(54);
  const next = client();
  const resume = next.api.resume();
  const profile = await next.take('users/me');
  assert.equal(profile.header.Authorization, 'Bearer ' + token);
  profile.success({ statusCode: 200, data: { id: 'a', role: 'buyer' } });
  assert.equal((await resume).role, 'buyer');
  advance(1);
  const pending = Promise.all([next.api.resume(), next.api.addCart('sku'), next.api.cart()]);
  const renewed = await next.issue();
  for (const method of ['POST', 'GET']) {
    const req = await next.take('cart');
    assert.equal(req.method, method);
    assert.equal(req.header.Authorization, 'Bearer ' + renewed);
    req.success({ statusCode: 200, data: [] });
  }
  await pending;
  assert.equal(next.calls.length, 0);
});

test('微信冷启动 401 更新凭证，退出后迟到的资料不能重新写入缓存', async (t) => {
  const { client, advance } = wechatStore(t);
  const first = client();
  const login = first.api.login();
  await first.issue();
  await login;
  advance(1);
  const next = client();
  const restoring = next.api.resume();
  (await next.take('users/me')).success({ statusCode: 401, data: {} });
  const token = await next.issue();
  const retried = await next.take('users/me');
  assert.equal(retried.header.Authorization, 'Bearer ' + token);
  retried.success({ statusCode: 200, data: { id: 'a' } });
  await restoring;

  const fresh = client();
  const stale = assert.rejects(fresh.api.resume(), { code: 'SESSION_CHANGED' });
  const profile = await fresh.take('users/me');
  assert.equal(profile.header.Authorization, 'Bearer ' + token);
  fresh.api.logout();
  profile.success({ statusCode: 200, data: { id: 'a' } });
  await stale;
  assert.equal(client().api.signedOut(), true);
});

test('微信登录按活跃时间滚动 30 天，冷启动换码失败可重试，身份变化清空记录', async (t) => {
  const { client, advance } = wechatStore(t);
  const day = 24 * 60;
  const first = client();
  const login = first.api.login();
  await first.issue();
  await login;
  advance(29 * day);
  const next = client();
  const retry = assert.rejects(next.api.resume(), { code: 'NETWORK_ERROR' });
  (await next.take('auth/wechat')).fail({ errMsg: 'offline' });
  await retry;
  const fresh = client();
  const restored = fresh.api.resume();
  await fresh.issue();
  await restored;
  advance(29 * day);
  const mismatch = client();
  const denied = assert.rejects(mismatch.api.resume(), { code: 'IDENTITY_MISMATCH' });
  await mismatch.issue('b');
  await denied;
  assert.equal(await client().api.resume(), undefined);
  const explicit = mismatch.api.login();
  await mismatch.issue('b');
  await explicit;
  advance(30 * day);
  assert.equal(await client().api.resume(), undefined);
});

function fakeClient(onConflict, onCatalogChange) {
  const calls = [];
  const notices = [];
  const previews = [];
  const wx = {
    request: (req) => calls.push(req),
    uploadFile: (req) => calls.push(req),
    login: (req) => calls.push(req),
    showToast: ({ title }) => notices.push(title),
    previewImage: (args) => previews.push(args),
  };
  const api = createClient({ origin, tenant: 'local', wx, onConflict, onCatalogChange });
  async function take(path) {
    await new Promise((resolve) => setImmediate(resolve));
    const req = calls.shift();
    assert(req, '缺少请求 ' + path);
    if (path) assert.equal(req.url, origin + '/api/v1/' + path);
    return req;
  }
  function respond(
    req,
    statusCode,
    data = { code: 'E', message: '服务错误', requestId: 'request-1' }
  ) {
    req.success({ statusCode, data: req.filePath ? JSON.stringify(data) : data });
  }
  async function loggedIn() {
    const req = await take('auth/dev-login');
    respond(req, 201, { tenant: 'local', user: { id: req.data.account }, accessToken: 'same' });
  }
  async function start() {
    const login = api.login('buyer-a');
    await loggedIn();
    await login;
  }
  return { api, calls, notices, previews, respond, take, loggedIn, start };
}

test('并发和迟到 401 只重新登录一次，读取仅重发一次', async () => {
  const { api, start, take, respond, loggedIn, calls } = fakeClient();
  await start();
  const pending = Promise.allSettled([api.profile(), api.cart(), api.addresses()]);
  const first = await take('users/me');
  const second = await take('cart');
  const late = await take('addresses');
  respond(first, 401);
  respond(second, 401);
  await loggedIn();
  respond(await take('users/me'), 200, { id: 'buyer-a' });
  respond(await take('cart'), 401);
  respond(late, 401);
  respond(await take('addresses'), 200, []);
  const results = await pending;
  assert.equal(results[0].value.id, 'buyer-a');
  assert.equal(results[1].reason.status, 401);
  assert.deepEqual(results[2].value, []);
  assert.equal(calls.length, 0);
});

test('401 写请求和上传不自动重放，失败保留旧图', async () => {
  const { api, start, take, respond, loggedIn, calls, notices } = fakeClient();
  await start();
  let image = 'original';
  const done = Promise.allSettled([
    api.addCart('s'),
    api.upload('avatar', 'file.png').then((r) => {
      image = r.url;
    }),
  ]);
  respond(await take('cart'), 401);
  respond(await take('files/avatar'), 401);
  await loggedIn();
  for (const result of await done) assert.equal(result.reason.status, 401);
  assert.equal(image, 'original');
  assert.equal(calls.length, 0);
  assert.equal(notices.length, 1);
});

test('403 提示，409 刷新最新状态，刷新失败仍保留原错误', async () => {
  const refreshed = [];
  const { api, start, take, respond, notices } = fakeClient((error, latest) =>
    refreshed.push({ error, latest })
  );
  await start();
  const denied = assert.rejects(api.goods(), { status: 403, requestId: 'request-1' });
  respond(await take('admin/goods'), 403);
  await denied;
  assert.equal(notices[0], '权限不足');
  for (const status of [200, 500]) {
    const result = api.addCart('s').catch((e) => e);
    respond(await take('cart'), 409);
    const refresh = await take('cart');
    assert.equal(refresh.method, 'GET');
    respond(refresh, status, status === 200 ? [{ quantity: 3 }] : undefined);
    const error = await result;
    assert.equal(error.status, 409);
    if (status === 200) assert.deepEqual(refreshed, [{ error, latest: [{ quantity: 3 }] }]);
    else assert.equal(error.refreshError.status, 500);
  }
  assert.deepEqual(notices.slice(1), ['服务错误', '服务错误']);
});

test('换账号、切换租户与退出丢弃旧响应和迟到登录', async () => {
  const { api, start, take, respond, loggedIn } = fakeClient();
  await start();
  const stale = Promise.allSettled([api.profile(), api.cart(), api.addresses()]);
  const reqs = [await take('users/me'), await take('cart'), await take('addresses')];
  const next = api.login('buyer-b');
  await loggedIn();
  assert.equal((await next).id, 'buyer-b');
  for (const req of reqs) respond(req, 200, { id: 'buyer-a' });
  for (const result of await stale) assert.equal(result.reason.code, 'SESSION_CHANGED');
  const late = assert.rejects(api.login('buyer-a'), { code: 'SESSION_CHANGED' });
  api.switchTenant(origin, 'other');
  await loggedIn();
  await late;
  for (const method of ['profile', 'cart', 'addresses'])
    await assert.rejects(api[method](), { status: 401 });
  const mismatched = assert.rejects(api.login('buyer-b'), { code: 'IDENTITY_MISMATCH' });
  await loggedIn();
  await mismatched;
  api.logout();
  await assert.rejects(api.profile(), { status: 401 });
});

test('微信重登重新取码，身份改变时拒绝旧请求', async () => {
  const { api, take, respond } = fakeClient();
  async function wxLogin(code, userId) {
    (await take()).success({ code });
    const req = await take('auth/wechat');
    assert.deepEqual(req.data, { code });
    respond(req, 201, { tenant: 'local', user: { id: userId }, accessToken: 'session' });
  }
  const first = api.login();
  await wxLogin('fresh', 'a');
  await first;
  const stale = assert.rejects(api.cart(), { code: 'IDENTITY_MISMATCH' });
  respond(await take('cart'), 401);
  await wxLogin('renewed', 'b');
  await stale;
  await assert.rejects(api.addresses(), { status: 401 });
});

test('重登失败后清空会话，写操作仍返回最初的 401', async () => {
  const { api, start, take, respond } = fakeClient();
  await start();
  const done = api.addCart('s').catch((e) => e);
  respond(await take('cart'), 401);
  respond(await take('auth/dev-login'), 503);
  const error = await done;
  assert.equal(error.status, 401);
  assert.equal(error.loginError.status, 503);
  await assert.rejects(api.profile(), { status: 401 });
});

test('仅影响公开目录的成功写操作触发本机失效', async () => {
  let count = 0;
  const { api, start, take, respond } = fakeClient(undefined, () => count++);
  await start();
  for (const [method, ...args] of [
    ['saveHome', {}],
    ['addCategory', 1, {}],
    ['updateCategory', 1, 'c', {}],
    ['deleteCategory', 1, 'c'],
    ['addGoods', {}],
    ['updateGoods', 'p', {}],
    ['deleteGoods', 'p'],
    ['addStock', 's', 1],
    ['createOrder', {}],
    ['cancelOrder', 'o'],
    ['reviewTransfer', 'o', false],
    ['refundAfterSale', 'r'],
  ]) {
    const before = count;
    const write = api[method](...args);
    assert.equal(count, before);
    respond(await take(), 200, {});
    await write;
    assert.equal(count, before + 1, method);
  }
  const failed = api.addStock('s', 1);
  respond(await take(), 403);
  await assert.rejects(failed, { status: 403 });
  const cart = api.addCart('s');
  respond(await take(), 200, {});
  await cart;
  assert.equal(count, 12);
});

test('站点版本跟随 HTTP 响应，忽略上传、网络失败及换站前的响应', async () => {
  const { api, take } = fakeClient();
  const image = '/assets/mock/goods.png';
  const version = '1234567890abcdef';
  const header = { 'X-Mock-ASSETS-Version': version };
  const versioned = origin + image + '?v=' + version;
  const login = api.login('buyer-a');
  (await take('auth/dev-login')).success({
    statusCode: 201,
    header,
    data: { tenant: 'local', user: { id: 'buyer-a' }, accessToken: 'a' },
  });
  await login;
  assert.equal(api.imageUrl(image), versioned);
  for (const path of [image + '?x=1', '/uploads/avatar/x.png', '/uploads/catalog/x.png']) {
    assert.equal(api.imageUrl(path), origin + path);
  }
  for (const path of ['https://cdn.test/a.png', '/api/v1/files/evidence/key']) {
    assert.equal(api.imageUrl(path), path);
  }
  const upload = api.upload('avatar', 'test.png');
  (await take('files/avatar')).success({ statusCode: 201, data: '{}' });
  await upload;
  const offline = api.storefront();
  (await take('home')).fail({ errMsg: 'offline' });
  await assert.rejects(offline, { code: 'NETWORK_ERROR' });
  assert.equal(api.imageUrl(image), versioned);
  for (const invalid of [undefined, { 'x-mock-assets-version': version.toUpperCase() }]) {
    const profile = api.profile();
    (await take('users/me')).success({ statusCode: 200, header: invalid, data: {} });
    await profile;
    assert.equal(api.imageUrl(image), origin + image);
    const denied = api.storefront();
    (await take('home')).success({ statusCode: 500, header, data: {} });
    await assert.rejects(denied, { status: 500 });
    assert.equal(api.imageUrl(image), versioned);
  }
  const late = api.storefront();
  const old = await take('home');
  api.switchTenant(origin, 'next');
  api.switchTenant(origin, 'local');
  old.success({ statusCode: 200, header, data: {} });
  await assert.rejects(late, { code: 'SESSION_CHANGED' });
  assert.equal(api.imageUrl(image), origin + image);
});

test('预览与缩略图保留 API 路径、协议和已有 COS 行为', () => {
  const { api, previews } = fakeClient();
  for (const path of ['/uploads/catalog/example.png', '/assets/mock/banner.png']) {
    assert.equal(cosThumb(path, 60), path);
    assert.equal(cosThumb(api.imageUrl(path), 60), origin + path);
    api.preview(path);
    assert.deepEqual(previews.at(-1), { current: origin + path, urls: [origin + path] });
  }
  for (const url of [
    'cloud://demo',
    'wxfile://tmp/a',
    'http://tmp/image',
    'https://cdn.test/a.png?size=1',
  ])
    assert.equal(cosThumb(url, 60), url);
  assert.equal(
    cosThumb('http://cdn.test/a.png', 60),
    'https://cdn.test/a.png?imageMogr2/thumbnail/60x60'
  );
});
