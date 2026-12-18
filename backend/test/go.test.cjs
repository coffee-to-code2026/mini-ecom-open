const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { testDatabase } = require('./database.cjs');
const { seed } = require('../dist/seed');
const { client, rejects } = require('./client.cjs');
const { createConsumer } = require('./consumer.cjs');
const cwd = path.resolve(__dirname, '../go');
const mock = path.resolve(__dirname, '../../miniprogram/assets/mock');
function go(...args) {
  const env = { ...process.env };
  delete env.GOROOT;
  delete env.PORT;
  execFileSync('go', args, { cwd, env, stdio: 'inherit' });
}
function startupChecks(binary) {
  const db = new URL(process.env.DATABASE_URL);
  const missing = new URL(db);
  missing.searchParams.set('schema', 'shop_' + randomBytes(16).toString('hex'));
  const offline = new URL(db);
  offline.searchParams.set('host', process.env.UPLOAD_DIR);
  for (const [overrides, message] of [
    [{ DATABASE_URL: missing.href }, /schema 或迁移不完整/],
    [
      {
        NODE_ENV: 'production',
        JWT_SECRET: randomBytes(32).toString('hex'),
        DATABASE_URL: offline.href,
      },
      /连接失败/,
    ],
    [{ DATABASE_URL: db.href + '&schema=public' }, /DATABASE_URL/],
    [{ MOCK_DIR: process.env.UPLOAD_DIR }, /缺少 PNG/],
    [{ PORT: '0' }, /PORT/],
  ]) {
    const result = spawnSync(binary, ['-test-port'], {
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, MOCK_DIR: mock, ...overrides },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
}
async function serve(binary, work, overrides = {}) {
  const child = spawn(binary, ['-test-port'], {
    cwd: path.dirname(binary),
    env: { ...process.env, MOCK_DIR: mock, ...overrides },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = new Promise((resolve) => child.once('close', resolve));
  let timer;
  try {
    const origin = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Go 启动超时')), 15000);
      child.once('error', reject);
      child.once('close', (code) => reject(Error('Go 提前退出 ' + code)));
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
        const url = output.match(/^http:\/\/127\.0\.0\.1:\d+(?=\n)/m);
        if (url) resolve(url[0]);
      });
    });
    clearTimeout(timer);
    return await work(origin);
  } finally {
    clearTimeout(timer);
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 10000);
    const code = await exited;
    clearTimeout(force);
    assert.equal(code, 0, 'Go 服务退出失败');
  }
}
const cold = 'mock-spu-coldbrew';

const { randomBytes } = require('node:crypto');
const { AuthService } = require('../dist/auth');
const png = fs.readFileSync(path.join(mock, 'banner-coffee.png'));
const skuId = 'MOCK-SKU-CB-2';
const buy = (submissionId) => ({
  submissionId,
  deliveryType: 2,
  storeId: 'demo-store-0',
  pickupName: '甲',
  pickupPhone: '1'.repeat(11),
  items: [{ skuId, quantity: 1, priceCents: 2990 }],
});
const devOnly = [
  'POST /api/v1/auth/dev-login',
  'PUT /api/v1/distribution/referrer',
  'POST /api/v1/orders/{id}/mock-pay',
  'POST /api/v1/admin/after-sales/{id}/mock-refund',
].sort();
async function operations(origin) {
  const { paths } = await (await fetch(origin + '/docs-json')).json();
  return Object.entries(paths)
    .flatMap(([route, methods]) =>
      Object.keys(methods).map((method) => method.toUpperCase() + ' ' + route)
    )
    .sort();
}
async function api(site, token, route, status, body, method = body ? 'POST' : 'GET') {
  const headers = { Authorization: 'Bearer ' + token };
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const response = await fetch(site + '/api/v1/' + route, { method, headers, body });
  assert.equal(response.status, status, route);
  if (route.startsWith('files/evidence/'))
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return response.json();
}
async function evidence(site, token) {
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'test.png');
  return (await api(site, token, 'files/evidence', 201, form)).key;
}
async function stock(db) {
  const sku = await db.goodsSku.findUniqueOrThrow({ where: { skuId } });
  const spu = await db.goodsSpu.findUniqueOrThrow({ where: { id: sku.spuId } });
  return [sku.stock, spu.spuStockQuantity];
}
async function trade(site, db) {
  const buyer = client(site),
    admin = client(site),
    other = client(site);
  const [alice, bob] = await Promise.all([
    buyer.login('buyer-a'),
    other.login('buyer-b'),
    admin.login('manager'),
  ]);
  await rejects(buyer.home(), 403);
  await rejects(buyer.updateProfile({ role: 'admin' }), 400);
  const distributor = await other.applyDistribution();
  await admin.reviewDistributor(bob.id, {
    applicationId: distributor.applicationId,
    status: 'APPROVED',
  });
  await buyer.setReferrer(bob.id);
  await Promise.all([buyer.addCart(skuId), buyer.addCart(skuId)]);
  assert.equal((await buyer.cart())[0].quantity, 2);
  const before = await stock(db);
  const [one, two] = await Promise.all([
    buyer.createOrder(buy('parallel')),
    buyer.createOrder(buy('parallel')),
  ]);
  assert.deepEqual(one, two);
  assert.deepEqual(
    await stock(db),
    before.map((n) => n - 1)
  );
  await buyer.cancelOrder(one.orderId);
  await rejects(buyer.cancelOrder(one.orderId), 409);
  assert.deepEqual(await stock(db), before);
  const { orderId } = await buyer.createOrder(buy('refund'));
  await buyer.payOrder(orderId);
  await admin.confirmPickup(orderId);
  const sale = await buyer.applyAfterSale({
    orderId,
    type: 10,
    reason: '退货',
    items: [{ skuId, quantity: 1 }],
  });
  await admin.reviewAfterSale(sale.id, { approve: true });
  await buyer.returnLogistics(sale.id, {
    companyCode: 'test',
    companyName: '测试',
    logisticsNo: '01',
  });
  await admin.receiveReturn(sale.id, { abnormal: false, items: [{ skuId, resalableQuantity: 1 }] });
  await admin.refundAfterSale(sale.id, { result: 'FAILED' });
  assert.deepEqual(
    await stock(db),
    before.map((n) => n - 1)
  );
  for (let i = 0; i < 2; i++) {
    assert.equal((await admin.refundAfterSale(sale.id)).status, 50);
    assert.deepEqual(await stock(db), before);
  }
  assert.equal(await db.refund.count({ where: { afterSaleId: sale.id, result: 'SUCCESS' } }), 1);
  const receipt = await buyer.createOrder(buy('receipt'));
  await buyer.payOrder(receipt.orderId);
  await admin.confirmPickup(receipt.orderId);
  for (const key of ['bad', 'expiry']) await buyer.createOrder(buy(key));
  const manualCode = path.join(process.env.UPLOAD_DIR, 'transfer.png');
  const invalid = Buffer.from(png);
  invalid[invalid.length - 1] ^= 1;
  fs.writeFileSync(manualCode, invalid, { flag: 'wx' });
  const initial = await stock(db);
  await rejects(buyer.createOrder(buy('manual')), 409);
  assert.deepEqual(await stock(db), initial);
  fs.writeFileSync(manualCode, png);
  const manual = await buyer.createOrder(buy('manual'));
  fs.writeFileSync(manualCode, fs.readFileSync(path.join(mock, 'avatar-1.png')));
  assert.equal((await buyer.transferCode(manual.orderId)).base64, png.toString('base64'));
  const proof = await buyer.upload('transfer', png);
  await rejects(admin.transferProof(proof.key), 404);
  await buyer.submitTransfer(manual.orderId, proof.key);
  await rejects(other.transferProof(proof.key), 404);
  assert.equal((await admin.transferProof(proof.key)).base64, png.toString('base64'));
  const reviews = await Promise.allSettled(
    [true, false].map((value) => admin.reviewTransfer(manual.orderId, value))
  );
  assert.equal(reviews.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(reviews.find((r) => r.status === 'rejected').reason.status, 409);
  const received = Boolean((await buyer.payment(manual.orderId)).payment);
  await admin.reviewTransfer(manual.orderId, received);
  assert.deepEqual(
    await stock(db),
    initial.map((n) => n - Number(received))
  );
  fs.renameSync(manualCode, manualCode + '.disabled');
  assert.equal((await admin.adminOrder(manual.orderId)).distributorId, bob.id);
  return alice.id;
}
const routes = [
  'home',
  'categories',
  'goods',
  'goods?keyword=%25',
  'goods?keyword=_',
  'goods?sort=priceDesc&minPriceCents=1',
  'goods?page=999',
  'goods?ids=missing,' + cold + ',' + cold,
  'goods/' + cold,
  'goods/' + cold + '/comments',
  'goods/' + cold + '/comments?queryType=image',
  'goods/' + cold + '/comments/summary',
  'stores',
  'goods/missing',
  'goods?extra=1',
  'goods?page=0',
];
async function catalog(origin) {
  const results = [];
  for (const route of routes) {
    const res = await fetch(origin + '/api/v1/' + route);
    const body = await res.json();
    const version = res.headers.get('x-mock-assets-version');
    assert.match(version, /^[a-f0-9]{16}$/);
    if (!res.ok) assert(body.code && body.requestId && body.message);
    results.push({ route, version, status: res.status, data: res.ok ? body : body.code });
  }
  return results;
}
test('Go 与原后端共享 PostgreSQL 及小程序契约', async (t) => {
  const fixture = await testDatabase(t);
  const { db, origin, stop } = fixture;
  await seed(db);
  const dev = await operations(origin);
  assert.equal(dev.length, 77);
  const old = client(origin);
  const alice = await old.login('buyer-a');
  const initial = await stock(db);
  const oldOrder = await old.createOrder(buy('legacy'));
  const oldImage = await old.upload('evidence', png);
  const baseline = await catalog(origin);
  await stop();
  const binary = path.join(process.env.UPLOAD_DIR, 'mini-ecom-go');
  go('build', '-o', binary, '.');
  startupChecks(binary);
  await serve(binary, async (site) => {
    assert.deepEqual(await operations(site), dev);
    assert.deepEqual(await catalog(site), baseline);
    assert.equal(
      createConsumer(site).detail(baseline.find((row) => row.route === 'goods/' + cold).data)
        .skuList[0].specInfo[0].specValue,
      '双瓶装'
    );
    const buyer = client(site);
    assert.equal((await buyer.login('buyer-a')).id, alice.id);
    assert.deepEqual(await buyer.createOrder(buy('legacy')), oldOrder);
    await rejects(buyer.createOrder({ ...buy('legacy'), orderRemark: 'changed' }), 409);
    assert.deepEqual(
      await stock(db),
      initial.map((n) => n - 1)
    );
    assert.equal((await buyer.evidence(oldImage.key)).base64, png.toString('base64'));
    await buyer.cancelOrder(oldOrder.orderId);
    assert.deepEqual(await stock(db), initial);
    const file = '/assets/mock/' + fs.readdirSync(mock).find((name) => name.endsWith('.png'));
    const url = site + file + '?v=' + baseline[0].version;
    const image = await fetch(url);
    assert.match(image.headers.get('cache-control'), /immutable/);
    assert.equal(
      (await fetch(url, { headers: { 'if-none-match': image.headers.get('etag') } })).status,
      304
    );
    assert.match((await fetch(site + file)).headers.get('cache-control'), /max-age=0/);
    assert.equal((await fetch(site + '/docs')).status, 200);
    assert.equal(await trade(site, db), alice.id);
  });
  const target = new URL(process.env.DATABASE_URL);
  process.env.GO_TEST_SCHEMA = target.searchParams.get('schema');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  go('test', '-count=1', '-v', '-run', '^Test(Config|Wechat|Integration)$', '.');
  const goToken = fs.readFileSync(path.join(process.env.UPLOAD_DIR, 'go-session'), 'utf8');
  process.env.NODE_ENV = 'production';
  const nest = await fixture.restart();
  const prod = await operations(nest);
  assert.equal(prod.length, 73);
  assert.deepEqual(
    dev.filter((op) => !prod.includes(op)),
    devOnly
  );
  assert.equal((await api(nest, goToken, 'users/me', 200)).id, alice.id);
  const auth = fixture.service(AuthService);
  const token = (await auth.login('dev:buyer-a')).accessToken;
  const other = (await auth.login('dev:buyer-b')).accessToken;
  const nestKey = await evidence(nest, token);
  await stop();
  let goKey, order;
  await serve(binary, async (site) => {
    assert.deepEqual(await operations(site), prod);
    for (const op of devOnly) {
      const [method, route] = op.split(' ');
      await api(site, token, route.slice(8).replace('{id}', 'fixture'), 404, {}, method);
    }
    assert.equal((await api(site, token, 'users/me', 200)).id, alice.id);
    assert.equal(
      (await api(site, token, 'files/evidence/' + nestKey, 200)).base64,
      png.toString('base64')
    );
    await api(site, other, 'files/evidence/' + nestKey, 404);
    goKey = await evidence(site, token);
    const before = await stock(db),
      count = await db.order.count();
    await api(site, token, 'orders', 409, buy('production'));
    assert.equal(await db.order.count(), count);
    assert.deepEqual(await stock(db), before);
    fs.writeFileSync(path.join(process.env.UPLOAD_DIR, 'transfer.png'), png, { flag: 'wx' });
    order = await api(site, token, 'orders', 201, buy('production'));
    assert.deepEqual(
      await stock(db),
      before.map((n) => n - 1)
    );
  });
  await serve(binary, (site) => api(site, token, 'users/me', 401), { TENANT_ID: 'other' });
  const rollback = await fixture.restart();
  assert.equal(
    (await api(rollback, goToken, 'files/evidence/' + goKey, 200)).base64,
    png.toString('base64')
  );
  assert.equal(
    (await api(rollback, goToken, 'orders/' + order.orderId, 200)).orderNo,
    order.orderNo
  );
  assert.deepEqual(await api(rollback, goToken, 'orders', 201, buy('production')), order);
});
