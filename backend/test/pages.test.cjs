const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');
const ts = require('typescript');
const { network, rejects } = require('./client.cjs');
const { testDatabase } = require('./database.cjs');
const { seed } = require('../dist/seed');
const readDemo = require('../../miniprogram/scripts/demo-data');
const defaults = require('../../tenants/default/tenant.config');
const root = path.resolve(__dirname, '../../miniprogram');
const cold = 'mock-spu-coldbrew';
const skuId = 'MOCK-SKU-CB-2';
const phone = '13' + '0'.repeat(9);
const shipping = { companyName: '顺丰', companyCode: 'SF', logisticsNo: 'local-01' };
const photo = fs.readFileSync(path.join(root, 'assets/mock/banner-coffee.png'));

// 加载真实小程序模块。只替换微信宿主、计时与 TDesign 反馈，网络经过本地 HTTP。
function mini(origin, values = new Map(), wechatAppId, options = {}) {
  const runtime = origin
    ? { ...defaults, api: { ...defaults.api, origin } }
    : { ...defaults, api: undefined, demoData: readDemo() };
  if (wechatAppId) {
    runtime.api.mode = 'wechat';
    runtime.wechat = { ...defaults.wechat, appId: wechatAppId };
  }
  const modules = new Map();
  const messages = [];
  const buffers = new Map();
  const dialogs = [];
  let sequence = 0;
  const unexpected = () => {
    throw new Error('离线模式发起网络请求');
  };
  const wx = {
    ...(origin ? network() : { request: unexpected, uploadFile: unexpected }),
    base64ToArrayBuffer: (value) => Buffer.from(value, 'base64'),
    createBufferURL(bytes) {
      const url = 'memory://proof-' + ++sequence;
      buffers.set(url, bytes);
      return url;
    },
    revokeBufferURL: (url) => buffers.delete(url),
    getStorageSync: (key) => values.get(key),
    setStorageSync: (key, value) => values.set(key, structuredClone(value)),
    removeStorageSync: (key) => values.delete(key),
    showToast: ({ title }) => messages.push(title),
    showModal: async () => ({ confirm: true }),
    showLoading() {},
    hideLoading() {},
    setNavigationBarTitle() {},
    pageScrollTo() {},
    stopPullDownRefresh() {},
    navigateTo() {},
    navigateBack() {},
    redirectTo() {},
    reLaunch() {},
    switchTab() {},
  };
  if (origin) {
    const send = wx.request;
    wx.request = (args) => {
      assert.equal(new URL(args.url).origin, origin);
      send(args);
    };
    const sendFile = wx.uploadFile;
    wx.uploadFile = (args) => {
      assert.equal(new URL(args.url).origin, origin);
      assert.equal(args.filePath, 'wxfile://test.png');
      sendFile({ ...args, filePath: photo });
    };
  }
  const bindings = {
    wx,
    console: {
      log() {},
      warn() {},
      error: (label, cause) => console.error(label?.message || label, cause?.message || ''),
    },
    getCurrentPages: () => [],
    setTimeout: (fn) => fn(),
  };
  function load(name, dir = root) {
    if (name === 'tdesign-miniprogram/dialog/index') {
      return {
        confirm(config) {
          dialogs.push(config);
          return Promise.resolve(options.confirmDialog ? options.confirmDialog(config) : undefined);
        },
      };
    }
    if (name.startsWith('tdesign-miniprogram/')) return ({ message }) => messages.push(message);
    if (name === 'dayjs') return require(require.resolve('dayjs', { paths: [root] }));
    const filename = require.resolve(path.resolve(dir, name));
    if (filename === path.join(root, 'config/runtime.js')) return runtime;
    if (modules.has(filename)) return modules.get(filename).exports;
    const mod = { exports: {} };
    modules.set(filename, mod);
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    });
    function register(page) {
      mod.exports = page;
    }
    const context = {
      ...bindings,
      module: mod,
      exports: mod.exports,
      Page: register,
      App: register,
      require: (id) => load(id, path.dirname(filename)),
    };
    compileFunction(outputText, Object.keys(context), { filename })(...Object.values(context));
    return mod.exports;
  }
  function page(name) {
    const source = load('pages/' + name);
    return {
      ...source,
      data: structuredClone(source.data),
      getTabBar: () => ({ init() {} }),
      setData(patch, callback) {
        for (const [key, value] of Object.entries(patch)) {
          const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
          const last = parts.pop();
          const target = parts.reduce((item, part) => item[part], this.data);
          target[last] = value;
        }
        if (callback) callback();
      },
    };
  }
  const mp = { page, load, wx, messages, buffers, dialogs, platform: load('services/platform') };
  options.setup?.(mp);
  const app = load('app');
  app.onLaunch({});
  return { ...mp, app };
}

function jwtFor(userId, expiresIn = 7200, tenant = 'local') {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issuedAt = Math.floor(Date.now() / 1000);
  return [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ tenant, sub: userId, iat: issuedAt, exp: issuedAt + expiresIn, jti: 'test' }),
    'test-signature',
  ].join('.');
}

const wechatProfile = {
  id: 'wx-user-1',
  nickName: '回访用户',
  gender: 0,
  avatarUrl: '',
  phoneNumber: '',
  role: 'buyer',
  distributorStatus: 'NONE',
};

const wechatOrderCounts = [
  'PENDING_PAYMENT',
  'PENDING_DELIVERY',
  'PENDING_RECEIPT',
  'COMPLETE',
].map((orderStatus) => ({ orderStatus, orderNum: 0 }));

// 每次启动都创建新的小程序进程，只共享微信本地存储。换码响应可挂起模拟弱网。
function wechatPages(values, { cancel, onAuth, profile = wechatProfile } = {}) {
  const calls = [];
  const tabs = [];
  const mp = mini('https://shop.test', values, 'wx' + '2'.repeat(16), {
    async confirmDialog() {
      if (cancel) throw new Error('cancel');
    },
    setup({ wx }) {
      wx.canIUse = () => false;
      wx.switchTab = ({ url }) => tabs.push(url);
      wx.login = ({ success }) => {
        calls.push('wx.login');
        success({ code: 'wx-code' });
      };
      wx.request = (request) => {
        const route = request.method + ' ' + new URL(request.url).pathname.slice('/api/v1/'.length);
        calls.push(route);
        if (route === 'POST auth/wechat') {
          const complete = () =>
            request.success({
              statusCode: 201,
              data: { tenant: 'local', accessToken: jwtFor(profile.id), user: profile },
            });
          if (onAuth) return onAuth(complete, request.fail);
          return complete();
        }
        const data = {
          'GET users/me': profile,
          'GET orders/counts': wechatOrderCounts,
          'GET cart': cartItems,
          'POST cart': {},
        };
        assert(Object.hasOwn(data, route), '意外请求 ' + route);
        assert.match(request.header.Authorization, /^Bearer /);
        if (route === 'POST cart') assert.equal(request.data.skuId, 'sku-1');
        request.success({ statusCode: 200, data: data[route] });
      };
    },
  });
  return { ...mp, calls, tabs };
}

async function wechatStorage(signedOut = false) {
  const values = new Map();
  const mp = wechatPages(values);
  await mp.load('services/common/login').dispatchLogin();
  if (signedOut) mp.platform.logout();
  return values;
}

const cartItems = [
  {
    id: 'cart-1',
    skuId: 'sku-1',
    title: '冷萃咖啡',
    priceCents: 1200,
    quantity: 1,
    isSelected: true,
    valid: true,
    specInfo: [],
    thumb: '/assets/mock/goods.png',
  },
];

const simpleGoods = {
  spuId: 'spu-1',
  skuId: 'sku-1',
  title: '冷萃咖啡',
  thumb: '/assets/mock/goods.png',
  price: 12,
  hasStock: true,
  defaultSku: { skuId: 'sku-1', price: 12, stock: 5, specValues: [] },
};

function addTarget(mp, kind) {
  if (kind !== 'detail') {
    const page = mp.page(kind === 'home' ? 'home/home' : 'goods/list/index');
    page.setData({ goodsList: [simpleGoods] });
    return () => page.handleAddCart({ currentTarget: { dataset: { index: 0 } } });
  }
  const page = mp.page('goods/details/index');
  page.setData({
    isAllSelectedSku: true,
    selectItem: { skuId: 'sku-1', price: 12, quantity: 5 },
    buyNum: 1,
    details: {
      spuId: 'spu-1',
      title: '冷萃咖啡',
      primaryImage: '/assets/mock/goods.png',
      specList: [],
      minSalePrice: 12,
    },
    selectedSku: {},
    primaryImage: '/assets/mock/goods.png',
  });
  return () => page.handleAddToCartConfirm();
}

test('公开图缓存、版本更新和私有凭证隔离', async (t) => {
  const database = process.env.DATABASE_URL;
  t.after(() => {
    process.env.DATABASE_URL = database;
  });
  const { CatalogService } = require('../dist/catalog.service');
  const { db, origin, restart, service } = await testDatabase(t);
  await seed(db);
  const header = 'x-mock-assets-version';
  const first = await fetch(origin + '/api/v1/home');
  const version = first.headers.get(header);
  assert.equal(first.status, 200);
  assert.match(version, /^[a-f0-9]{16}$/);
  async function request(route, status, options) {
    const response = await fetch(origin + '/api/v1/' + route, options);
    assert.equal(response.status, status);
    assert.equal(response.headers.get(header), version);
    return response;
  }
  await request('users/me', 401);
  await request('missing', 404);
  const login = await request('auth/dev-login', 201, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: 'manager' }),
  });
  const headers = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  await request('users/me', 200, { headers });
  t.mock.method(
    service(CatalogService),
    'getCategories',
    () => {
      throw new Error('模拟分类读取失败');
    },
    { times: 1 }
  );
  await request('categories', 500);
  const mp = mini(origin, new Map([['shop:' + origin + ':local:account', 'manager']]));
  const api = await mp.platform.shop();
  const home = mp.page('home/home');
  await home.onShow();
  const category = mp.page('category/index');
  await category.onShow();
  const listing = mp.page('goods/list/index');
  await listing.onLoad({});
  await listing.onShow();
  const get = mp.wx.request;
  const calls = [];
  mp.wx.request = (args) => {
    calls.push(args.url);
    get(args);
  };
  await home.onShow();
  await category.onShow();
  await listing.onShow();
  assert.deepEqual(calls, []);
  await home.onPullDownRefresh();
  assert.deepEqual(calls, [origin + '/api/v1/home', origin + '/api/v1/goods']);
  for (const src of [
    home.data.goodsList[0].primaryImage,
    category.data.list[0].thumbnail,
    listing.data.goodsList[0].thumb,
  ]) {
    assert(src.endsWith('?v=' + version));
  }
  const image = origin + '/assets/mock/banner-coffee.png';
  const url = home.data.imgSrcs[0];
  assert.equal(url, image + '?v=' + version);
  assert.equal(mp.platform.imagePath(url), '/assets/mock/banner-coffee.png');
  assert.equal(mp.platform.imagePath(url + '&x=1'), url.slice(origin.length) + '&x=1');
  assert.equal(
    mp.platform.imagePath('https://cdn.test/a.png?v=' + version),
    'https://cdn.test/a.png?v=' + version
  );
  const editor = mp.load('pages/admin/services/homeConfigMgr');
  const config = await editor.getHomeConfig();
  assert.equal(config.swiper[0].image, url);
  await editor.saveHomeConfig(config);
  calls.length = 0;
  await home.onShow();
  assert.deepEqual(calls, [origin + '/api/v1/home', origin + '/api/v1/goods']);
  assert.equal((await api.storefront()).swiper[0].image, '/assets/mock/banner-coffee.png');

  const switched = browsing(new Map());
  switched.wx.request = get;
  const next = switched.platform.api;
  const former = next.imageUrl('/assets/mock/banner-coffee.png');
  next.switchTenant(origin + '/', 'local');
  await next.login('manager');
  const nextEditor = switched.load('pages/admin/services/homeConfigMgr');
  const nextConfig = await nextEditor.getHomeConfig();
  assert.equal(nextConfig.swiper[0].image, url);
  assert.equal(switched.platform.imagePath(former), former);
  assert.equal(switched.platform.imagePath(url), '/assets/mock/banner-coffee.png');
  await nextEditor.saveHomeConfig(nextConfig);
  assert.equal((await next.storefront()).swiper[0].image, '/assets/mock/banner-coffee.png');

  async function checkCache(address, seconds) {
    const response = await fetch(address);
    assert.equal(response.status, 200);
    const expected = 'public, max-age=' + seconds + (seconds ? ', immutable' : '');
    assert.equal(response.headers.get('cache-control'), expected);
    const conditional = await fetch(address, {
      cache: 'no-cache',
      headers: { 'If-None-Match': response.headers.get('etag') },
    });
    assert.equal(conditional.status, 304);
    assert.equal(conditional.headers.get('cache-control'), expected);
  }
  await checkCache(image, 0);
  await checkCache(image + '?v=obsolete', 0);
  await checkCache(url, 2592000);
  await checkCache(api.imageUrl('/assets/mock/avatar-1.png'), 604800);
  const upload = (purpose) => api.upload(purpose, 'wxfile://test.png');
  const product = await upload('catalog');
  assert.notEqual((await upload('catalog')).url, product.url);
  await checkCache(origin + product.url, 2592000);
  await checkCache(origin + (await upload('avatar')).url, 604800);
  await checkCache(origin + (await upload('comment')).url, 0);
  mp.platform.selectAccount('buyer-a');
  await mp.platform.shop();
  const buyer = await request('auth/dev-login', 201, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: 'buyer-a' }),
  });
  headers.Authorization = 'Bearer ' + (await buyer.json()).accessToken;
  for (const purpose of ['transfer', 'evidence']) {
    const proof = await upload(purpose);
    const response = await request('files/' + purpose + '/' + proof.key, 200, { headers });
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    await request('files/' + purpose + '/' + proof.key, 401);
  }

  const directory = path.join(process.env.UPLOAD_DIR, 'sample');
  fs.mkdirSync(directory);
  const file = path.join(directory, 'banner-coffee.png');
  async function release(bytes) {
    fs.writeFileSync(file, bytes);
    const site = await restart(0, directory);
    return (await fetch(site + '/api/v1/home')).headers.get(header);
  }
  const before = await release(photo);
  assert.equal(await release(photo), before);
  const after = await release(fs.readFileSync(path.join(root, 'assets/mock/banner-gift.png')));
  assert.match(after, /^[a-f0-9]{16}$/);
  assert.notEqual(before, after);
});

function browsing(values) {
  const mp = mini('https://shop.test', values, 'test');
  const calls = [];
  mp.wx.request = (request) => calls.push(request);
  async function take(path) {
    await new Promise((resolve) => setImmediate(resolve));
    const call = calls.shift();
    assert.equal(call?.url, 'https://shop.test/api/v1/' + path);
    return call;
  }
  return { ...mp, calls, take };
}

function reply(call, data, version = '0000000000000001') {
  call.success({ statusCode: 200, header: { 'X-Mock-Assets-Version': version }, data });
}

function productPage(id, page = 1) {
  return {
    items: [
      { id, title: id, primaryImage: '/assets/mock/goods.png', tags: [], minSalePriceCents: 100 },
    ],
    total: 2,
    page,
    pageSize: 1,
  };
}

test('首页跨启动复用，分组切换、过期刷新和部分失败不串商品', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const values = new Map();
  const coldStart = browsing(values);
  const home = coldStart.page('home/home');
  const first = home.onShow();
  const config = {
    swiper: [],
    tabList: [
      { text: '咖啡', spuIds: ['a'] },
      { text: '面包', spuIds: ['b'] },
    ],
  };
  reply(await coldStart.take('home'), config);
  const late = await coldStart.take('goods');
  const other = home.handleTabChange({ detail: { value: 1 } });
  assert.deepEqual(home.data.goodsList, []);
  reply(await coldStart.take('goods'), productPage('b'));
  await other;
  reply(late, productPage('a'));
  await first;
  assert.equal(home.data.goodsList[0].spuId, 'b');
  await home.onShow();
  assert.equal(home.data.selectedTabIndex, 1);
  assert.equal(coldStart.calls.length, 0);

  const warm = browsing(values);
  const page = warm.page('home/home');
  await page.onShow();
  assert.equal(page.data.goodsList[0].spuId, 'a');
  assert.equal(warm.calls.length, 0);
  time += 120000;
  const reload = page.onShow();
  reply(await warm.take('goods'), productPage('a'), '0000000000000002');
  await reload;
  assert(page.data.goodsList[0].primaryImage.endsWith('?v=0000000000000002'));

  time += 300000;
  const restored = browsing(values);
  const stale = restored.page('home/home');
  const loading = stale.onShow();
  assert.equal(stale.data.goodsList[0].spuId, 'a');
  assert.equal(stale.data.pageLoading, false);
  reply(await restored.take('home'), { swiper: [], tabList: [{ text: '新组', spuIds: ['c'] }] });
  const failed = await restored.take('goods');
  assert.equal(failed.data.ids, 'c');
  failed.fail({ errMsg: 'offline' });
  await loading;
  assert.deepEqual(stale.data.goodsList, []);
  assert.equal(stale.data.goodsListLoadStatus, 3);
  const retry = stale.handleRetry();
  reply(await restored.take('goods'), productPage('c'));
  await retry;
  const refresh = stale.onPullDownRefresh();
  (await restored.take('home')).fail({ errMsg: 'offline' });
  await refresh;
  assert.equal(stale.data.goodsList[0].spuId, 'c');
  assert.match(restored.messages.at(-1), /重试/);
});

test('商品首屏和分页、筛选乱序、下拉重试及关键词隔离', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const values = new Map();
  const mp = browsing(values);
  const list = mp.page('goods/list/index');
  list.pageSize = 1;
  const first = list.onLoad({ categoryId: 'fruit' });
  list.onShow();
  reply(await mp.take('goods'), productPage('a'));
  await first;
  const second = list.onReachBottom();
  const pageTwo = await mp.take('goods');
  assert.equal(pageTwo.data.page, 2);
  reply(pageTwo, productPage('b', 2));
  await second;
  await list.onShow();
  assert.equal(list.data.goodsList.length, 2);
  time += 120000;
  const refresh = list.onShow();
  list.onReachBottom();
  (await mp.take('goods')).fail({ errMsg: 'offline' });
  await refresh;
  assert.equal(list.data.goodsList.length, 2);
  assert.equal(mp.calls.length, 0);
  const retry = list.handleRetry();
  reply(await mp.take('goods'), productPage('c'));
  await retry;
  assert.deepEqual(
    list.data.goodsList.map((row) => row.spuId),
    ['c']
  );
  const slow = list.onPullDownRefresh();
  const late = await mp.take('goods');
  list.handlePriceSort();
  assert.deepEqual(list.data.goodsList, []);
  const sorted = await mp.take('goods');
  assert.equal(sorted.data.sort, 'priceAsc');
  reply(sorted, productPage('sorted'));
  reply(late, productPage('late'));
  await slow;
  assert.equal(list.data.goodsList[0].spuId, 'sorted');
  list.setData({ keyword: 'private-search' });
  const search = list.resetAndFetch();
  reply(await mp.take('goods'), productPage('private-result'));
  await search;
  assert.doesNotMatch(JSON.stringify([...values]), /private-/);
  for (const row of JSON.parse([...values.values()][0])) {
    assert.equal(JSON.parse(row.key)[1].pageNum, 1);
  }
});

test('分类普通请求合并、强刷优先、存储过期、容量与故障处理', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const values = new Map();
  const mp = browsing(values);
  const page = mp.page('category/index');
  const old = Promise.all([page.onShow(), page.onShow()]);
  const late = await mp.take('categories');
  assert.equal(mp.calls.length, 0);
  const forced = page.onPullDownRefresh();
  reply(await mp.take('categories'), [{ id: 'new', children: [] }]);
  await forced;
  reply(late, [{ id: 'old', children: [] }]);
  await old;
  assert.equal(page.data.list[0].groupId, 'new');
  const { createCatalogCache } = mp.load('services/catalogCache');
  const cache = (tenant = 'local') =>
    createCatalogCache({ origin: 'https://shop.test', tenant }, mp.wx);
  const categories = (instance) => instance.resource('categories', {}, async () => []);
  assert.equal(categories(cache()).data[0].groupId, 'new');
  assert.equal(categories(cache('other')).data, undefined);
  time += 1800000;
  assert.equal(categories(cache()).fresh, false);
  assert.equal(categories(cache()).data.length, 1);
  time += 86400000;
  assert.equal(categories(cache()).data, undefined);
  const instance = cache();
  const resource = (id, size = 1) =>
    instance.resource('goods', { categoryId: id }, async () => ({
      totalCount: 1,
      spuList: [{ spuId: 'a'.repeat(size) }],
    }));
  for (let i = 0; i < 17; i++) await resource(i).refresh();
  assert.equal(resource(0).data, undefined);
  assert(resource(1).fresh);
  await resource(1, 250000).refresh();
  assert.equal(resource(1).data, undefined);
  assert(resource(16).fresh);
  const [key] = values.keys();
  values.set(key, 'broken');
  assert.equal(categories(cache()).data, undefined);
  const pending = resource(3).refresh();
  mp.wx.removeStorageSync = () => {
    throw new Error('remove failed');
  };
  instance.clear();
  await assert.rejects(pending, /目录已变化/);
  assert.equal(resource(16).data, undefined);
  mp.wx.setStorageSync = () => {
    throw new Error('quota');
  };
  const full = cache();
  assert.deepEqual(await categories(full).refresh(), []);
  assert.equal(categories(full).data, undefined);
});

async function selectGoods(mp) {
  const home = mp.page('home/home');
  await home.fetchHomePageData();
  assert.equal(home.data.goodsList[0].spuId, cold);
  const category = mp.page('category/index');
  await category.loadCategoryList();
  const drinks = category.data.list.find((row) => row.groupId === 'mock-c1-coffee');
  assert(drinks.children[0].children.some((row) => row.groupId === 'mock-c2-coldbrew'));
  const search = mp.page('goods/list/index');
  search.categoryId = 'mock-c2-coldbrew';
  search.setData({ keyword: '冷萃', minVal: 29.9, maxVal: 29.9 });
  await search.fetchGoodsList();
  assert.equal(search.data.goodsList.length, 1);
  const detail = mp.page('goods/details/index');
  detail.setData({ spuId: cold });
  await detail.fetchGoodsDetails(cold);
  detail.handleSpecSelect({
    detail: { selectedSku: { 'MOCK-SPEC-CB': 'MOCK-VAL-CB-2' }, isAllSelectedSku: true },
  });
  assert.equal(detail.data.selectItem.skuId, skuId);
  await detail.handleAddToCartConfirm();
  const cart = mp.page('cart/index');
  await cart.loadCartData();
  assert.equal(cart.data.totalAmount, 29.9);
  cart.navigateToOrderConfirm();
  return detail;
}

async function checkout(mp, pickup = false) {
  const page = mp.page('order/order-confirm/index');
  await page.onLoad();
  if (pickup) {
    page.onDeliveryTypeChange({ detail: { value: 2 } });
    page.handleSelectStore({ currentTarget: { dataset: { index: 0 } } });
    page.handleContactName({ detail: { value: '甲' } });
    page.handleContactPhone({ detail: { value: phone } });
  }
  assert.equal(page.data.orderSummary.totalPayAmount, pickup ? '29.90' : '39.90');
  await page.handleSubmitOrder();
  const { nextList } = await mp.load('pages/order/services/orderList').fetchOrders({});
  assert(nextList.length, mp.messages.join(' '));
  return nextList[0];
}

test('微信个人中心按需建号、退出和重登，开发账号切换独立生效', async (t) => {
  const database = process.env.DATABASE_URL;
  t.after(() => {
    process.env.DATABASE_URL = database;
    delete process.env.WECHAT_APP_ID;
    delete process.env.WECHAT_APP_SECRET;
  });
  const { db, origin } = await testDatabase(t);
  const appId = 'wx' + '1'.repeat(16);
  process.env.WECHAT_APP_ID = appId;
  process.env.WECHAT_APP_SECRET = randomBytes(24).toString('hex');
  const localFetch = globalThis.fetch;
  let attempts = 0;
  let rejectCode = false;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (String(url).startsWith(origin + '/')) return localFetch(url, options);
    assert.equal(url.origin + url.pathname, 'https://api.weixin.qq.com/sns/jscode2session');
    assert.equal(url.searchParams.get('appid'), appId);
    assert.equal(url.searchParams.get('js_code'), 'code-' + ++attempts);
    return Response.json(rejectCode ? { errcode: 40029 } : { openid: 'same-user' });
  });
  let codes = 0;
  function wechatClient() {
    const mp = mini(origin, new Map(), appId);
    mp.wx.login = ({ success }) => success({ code: 'code-' + ++codes });
    return mp;
  }

  const mp = wechatClient();
  await mp.platform.api.products({});
  assert.equal(codes, 0);
  const center = mp.page('usercenter/index');
  await Promise.all([center.loadLoginStatus(), center.loadLoginStatus()]);
  assert.equal(attempts, 1, mp.messages.join(' '));
  assert.equal(center.data.account, '');
  assert.equal(center.data.userInfo.role, 'buyer');
  const id = center.data.userInfo.id;
  assert(id);
  await mp.load('services/usercenter/fetchUsercenter').updateUserInfo({ nickName: '测试昵称' });
  await center.loadLoginStatus();
  assert.equal(center.data.userInfo.nickName, '测试昵称');
  assert.equal(attempts, 1);

  mp.wx.showModal = ({ success }) => success({ confirm: true });
  mp.page('user/person-info/index').handleLogout();
  await center.loadLoginStatus();
  assert.equal(center.data.currAuthStep, 1);
  assert.equal(attempts, 1);
  rejectCode = true;
  await center.executeLogin();
  assert.match(mp.messages.at(-1), /微信登录码无效/);
  await center.loadLoginStatus();
  assert.equal(attempts, 2);
  assert.equal(center.data.currAuthStep, 1);
  rejectCode = false;
  await center.executeLogin();
  assert.equal(center.data.userInfo.id, id);
  assert.equal(attempts, 3);

  await db.userInfo.update({ where: { id }, data: { role: 'admin' } });
  mp.platform.logout();
  const restarted = wechatClient().page('usercenter/index');
  await restarted.loadLoginStatus();
  assert.equal(restarted.data.userInfo.id, id);
  assert.equal(restarted.data.userInfo.nickName, '测试昵称');
  assert.equal(restarted.data.isAdmin, true);
  assert.equal(await db.userInfo.count(), 1);
  assert.equal(attempts, 4);

  const dev = mini(origin);
  let current = dev.page('usercenter/index');
  await current.loadLoginStatus();
  dev.wx.reLaunch = ({ url }) => {
    assert.equal(url, '/pages/usercenter/index');
    current = dev.page('usercenter/index');
  };
  for (const account of ['manager', 'buyer-b']) {
    const tapIndex = dev.platform.accounts.indexOf(account);
    dev.wx.showActionSheet = ({ success }) => success({ tapIndex });
    current.switchAccount();
    await current.loadLoginStatus();
    assert.equal(current.data.account, account);
    assert.equal(current.data.userInfo.role, account === 'manager' ? 'admin' : 'buyer');
  }
  assert.equal(attempts, 4);
});

test('微信回访恢复会话，购物车和首页、列表、详情加购无需重新登录', async () => {
  const mp = wechatPages(await wechatStorage());
  const cart = mp.page('cart/index');
  const center = mp.page('usercenter/index');
  for (const [name, branch] of [
    ['cart', 'wx:elif="{{isLogin}}"'],
    ['usercenter', 'wx:elif="{{currAuthStep === 1}}"'],
  ]) {
    const wxml = fs.readFileSync(path.join(root, 'pages', name, 'index.wxml'), 'utf8');
    const loading = wxml.indexOf(`wx:if="{{authState === 'loading'}}"`);
    assert(loading >= 0 && loading < wxml.indexOf(branch));
    assert.match(wxml, /authState === 'error'/);
  }
  assert.equal(cart.data.authState, 'loading');
  assert.equal(center.data.authState, 'loading');
  assert.equal(center.data.isAdmin, false);
  // 在冷启动资料请求返回前立即加购。
  const adds = ['home', 'list', 'detail'].map((kind) => addTarget(mp, kind)());
  await Promise.all([cart.loadCartData(), center.loadLoginStatus(), ...adds]);
  assert.equal(cart.data.authState, 'ready');
  assert.equal(cart.data.isLogin, true);
  assert.equal(cart.data.totalAmount, 12);
  assert.equal(center.data.authState, 'ready');
  assert.equal(center.data.userInfo.nickName, '回访用户');
  assert.equal(center.data.currAuthStep, 2);
  assert.equal(center.data.isAdmin, false);
  assert.equal(mp.dialogs.length, 0);
  assert.equal(mp.calls.includes('wx.login'), false);
  assert.equal(mp.calls.filter((call) => call === 'GET users/me').length, 1);
  assert.equal(mp.calls.filter((call) => call === 'POST cart').length, 3);
});

test('微信凭证过期并发只换码一次，临时失败有重试入口并刷新资料', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const values = await wechatStorage();
  time += 7201000;
  let failLogin;
  const mp = wechatPages(values, {
    profile: { ...wechatProfile, nickName: '已刷新' },
    onAuth(complete, fail) {
      if (failLogin) return complete();
      failLogin = fail;
    },
  });
  const cart = mp.page('cart/index');
  const center = mp.page('usercenter/index');
  const load = () => Promise.all([cart.loadCartData(), center.loadLoginStatus()]);
  const pending = load();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cart.data.authState, 'loading');
  assert.equal(center.data.authState, 'loading');
  assert.deepEqual(mp.calls, ['wx.login', 'POST auth/wechat']);
  failLogin({ errMsg: 'request:fail network' });
  await pending;
  assert.equal(cart.data.authState, 'error');
  assert.equal(center.data.authState, 'error');
  assert.equal(center.data.isAdmin, false);
  assert.equal(mp.dialogs.length, 0);
  assert.equal(mp.calls.length, 2);
  await load();
  assert.equal(cart.data.isLogin, true);
  assert.equal(cart.data.authState, 'ready');
  assert.equal(center.data.authState, 'ready');
  assert.equal(center.data.userInfo.nickName, '已刷新');
  assert.equal(mp.calls.filter((call) => call === 'wx.login').length, 2);
});

test('微信回访进入前台提前五分钟续期，购物车和我的共用续登', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const mp = wechatPages(await wechatStorage());
  await mp.platform.returningUser();
  time += 115 * 60000;
  mp.app.onShow();
  assert.equal(mp.calls.at(-1), 'wx.login');
  const cart = mp.page('cart/index');
  const center = mp.page('usercenter/index');
  await Promise.all([cart.loadCartData(), center.loadLoginStatus()]);
  assert.equal(cart.data.isLogin, true);
  assert.equal(center.data.currAuthStep, 2);
  assert.equal(mp.calls.filter((call) => call === 'wx.login').length, 1);
  assert.equal(mp.calls.filter((call) => call === 'POST auth/wechat').length, 1);
});

test('微信续登挂起时退出，迟到响应不能恢复会话或继续购物车请求', async (t) => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const values = await wechatStorage();
  let finish;
  const mp = wechatPages(values, {
    onAuth(complete) {
      finish = complete;
    },
  });
  const cart = mp.page('cart/index');
  await cart.loadCartData();
  assert.equal(cart.data.isLogin, true);
  time += 115 * 60000;
  const pending = cart.loadCartData();
  await new Promise((resolve) => setImmediate(resolve));
  mp.platform.logout();
  finish();
  await pending;
  assert.equal(mp.calls.filter((call) => call === 'GET cart').length, 1);
  assert.equal(mp.platform.storage.getStorageSync('userInfo'), undefined);
  const restarted = wechatPages(values);
  const center = restarted.page('usercenter/index');
  await center.loadLoginStatus();
  assert.equal(center.data.currAuthStep, 1);
  assert.deepEqual(restarted.calls, []);
});

test('微信主动退出跨启动保持退出，购物车显式登录留在本页', async () => {
  const values = await wechatStorage(true);
  const mp = wechatPages(new Map(values), { cancel: true });
  const center = mp.page('usercenter/index');
  await center.loadLoginStatus();
  assert.equal(center.data.authState, 'ready');
  assert.equal(center.data.currAuthStep, 1);
  await assert.rejects(mp.platform.shop(), { status: 401 });
  assert.deepEqual(mp.tabs, ['/pages/usercenter/index']);
  assert.match(mp.messages.at(-1), /请先登录/);
  const cart = mp.page('cart/index');
  await cart.loadCartData();
  assert.equal(cart.data.isLogin, false);
  assert.equal(mp.tabs.at(-1), '/pages/home/home');
  assert.deepEqual(mp.calls, []);
  assert.match(mp.dialogs[0].content, /登录后即可查看您的购物车商品/);
  await cart.navigateToLogin();
  assert.equal(cart.data.totalAmount, 12);
  assert.equal(mp.tabs.length, 2);
  const confirm = wechatPages(values);
  const page = confirm.page('cart/index');
  await page.loadCartData();
  assert.equal(page.data.isLogin, true);
  assert.equal(page.data.totalAmount, 12);
  assert.deepEqual(confirm.tabs, []);
  assert.deepEqual(confirm.calls, ['wx.login', 'POST auth/wechat', 'GET cart']);
});

test('微信主动退出后个人中心和三处加购显式登录，取消不建号', async () => {
  const values = await wechatStorage(true);
  const mp = wechatPages(new Map(values));
  const center = mp.page('usercenter/index');
  await center.loadLoginStatus();
  assert.deepEqual(mp.calls, []);
  await center.handleUserCardClick();
  assert.equal(center.data.currAuthStep, 2);
  assert.equal(center.data.userInfo.id, wechatProfile.id);
  for (const kind of ['home', 'list', 'detail']) {
    const confirmed = wechatPages(new Map(values));
    await addTarget(confirmed, kind)();
    assert.match(confirmed.dialogs[0].content, /登录后即可将商品加入购物车/);
    assert.deepEqual(confirmed.calls, ['wx.login', 'POST auth/wechat', 'POST cart'], kind);
    const canceled = wechatPages(new Map(values), { cancel: true });
    await addTarget(canceled, kind)();
    assert.equal(canceled.dialogs.length, 1);
    assert.deepEqual(canceled.calls, [], kind);
    assert.equal(canceled.platform.api.authenticated(), false);
  }
});

test('人工转账：结算、待付重进、上传、店长看图核款及买家状态', async (t) => {
  const database = process.env.DATABASE_URL;
  t.after(() => {
    process.env.DATABASE_URL = database;
  });
  const { db, origin } = await testDatabase(t);
  await seed(db);
  fs.writeFileSync(path.join(process.env.UPLOAD_DIR, 'transfer.png'), photo);
  const mp = mini(origin);
  const { wx, page, platform, buffers } = mp;
  let target;
  wx.redirectTo = wx.navigateTo = ({ url }) => {
    target = url;
  };
  wx.showModal = async () => {
    throw new Error('转账下单不应触发模拟支付');
  };
  await selectGoods(mp);
  const order = await checkout(mp, true);
  const id = order._id;
  assert.equal(order.status, 'PENDING_PAYMENT');
  assert.equal(target, '/pages/order/order-detail/index?orderId=' + id);
  const list = page('order/order-list/index');
  target = '';
  await list.handlePay({ detail: { order: { orderId: id } } });
  assert.equal(target, '/pages/order/order-detail/index?orderId=' + id);
  const detail = page('order/order-detail/index');
  detail.setData({ orderId: id });
  await detail.fetchDetail();
  assert.deepEqual(buffers.get(detail.data.transferCode), photo);
  assert.equal(detail.data.order.orderSummary.totalPayAmount, '29.90');
  assert.deepEqual(detail.data.order.buttons, []);
  wx.chooseMedia = async () => ({
    tempFiles: [{ tempFilePath: 'wxfile://test.png', size: photo.length }],
  });
  await detail.chooseProof();
  const upload = wx.uploadFile;
  wx.uploadFile = ({ fail }) => fail({ errMsg: '测试断网' });
  await detail.submitProof();
  assert.equal(detail.data.order.status, 'PENDING_PAYMENT');
  assert.equal(detail.data.submitting, false);
  wx.uploadFile = upload;
  const request = wx.request;
  wx.request = (opt) =>
    opt.url.endsWith('/transfer') && opt.method === 'POST'
      ? request({ ...opt, success: () => opt.fail({ errMsg: '测试丢失回执' }) })
      : request(opt);
  await Promise.all([detail.submitProof(), detail.submitProof()]);
  wx.request = request;
  assert.equal(detail.data.orderStatusDesc, '待核款');
  assert.equal(detail.data.order.orderSummary.isPaid, false);
  assert.equal(detail.data.countdownTime, 0);
  assert.equal(buffers.size, 0);
  assert.equal(await db.manualTransfer.count(), 1);
  await list.reloadPageData('ALL');
  assert.equal(list.data.orderList[0].statusDesc, '待核款');
  assert.deepEqual(list.data.orderList[0].buttons, []);
  assert.equal((await platform.api.orderCounts()).length, 4);
  assert.equal(list.data.tabs.find((row) => row.key === 'PENDING_PAYMENT').info, 0);
  platform.selectAccount('manager');
  const admin = page('admin/order/list/index');
  await admin.refresh();
  assert.equal(admin.data.orderList[0].actionMode, 'review');
  await admin.openProof(id);
  assert.deepEqual(buffers.get(admin.data.proofUrl), photo);
  admin.onProofLoad({ currentTarget: { dataset: { url: admin.data.proofUrl } } });
  const event = { currentTarget: { dataset: { id, received: true } } };
  wx.showModal = async () => ({ confirm: false });
  await admin.onReviewTap(event);
  assert.equal(await db.payment.count(), 0);
  wx.showModal = async () => ({ confirm: true });
  await Promise.all([admin.onReviewTap(event), admin.onReviewTap(event)]);
  assert.equal(buffers.size, 0);
  assert.equal(admin.data.orderList[0].actionMode, 'pickup');
  assert.equal(await db.payment.count(), 1);
  platform.selectAccount('buyer-a');
  await detail.fetchDetail();
  assert.equal(detail.data.orderStatusDesc, '待提货');
  assert.equal(detail.data.order.orderSummary.isPaid, true);
  assert.deepEqual(detail.data.order.buttons, []);
  await list.reloadPageData('ALL');
  assert.deepEqual(list.data.orderList[0].buttons, []);
  await selectGoods(mp);
  const unpaid = await checkout(mp, true);
  const pending = page('order/order-detail/index');
  pending.setData({ orderId: unpaid._id });
  await pending.fetchDetail();
  await pending.chooseProof();
  await pending.submitProof();
  platform.selectAccount('manager');
  admin.setData({ currentStatus: 'PENDING_REVIEW' });
  await admin.refresh();
  assert.equal(admin.data.orderList.length, 1);
  await admin.openProof(unpaid._id);
  const close = { currentTarget: { dataset: { id: unpaid._id, received: false } } };
  await admin.onReviewTap(close);
  assert.equal((await platform.api.adminOrder(unpaid._id)).status, 'PENDING_REVIEW');
  admin.onProofLoad({ currentTarget: { dataset: { url: admin.data.proofUrl } } });
  await admin.onReviewTap(close);
  assert.equal(admin.data.orderList.length, 0);
  platform.selectAccount('buyer-a');
  await pending.fetchDetail();
  assert.equal(pending.data.order.cancelReason, 'TRANSFER_NOT_RECEIVED');
  assert.equal(pending.data.order.status, 'CANCELED_NOT_PAYMENT');
  assert.equal(pending.data.order.orderSummary.isPaid, false);
  assert.equal(await db.payment.count(), 1);
  assert.equal(buffers.size, 0);
  pending.onUnload();
  admin.onUnload();
  detail.onUnload();
});

test('独立离线构建从首页到下单，重启读取已支付订单', async () => {
  const values = new Map();
  const mp = mini(null, values);
  await selectGoods(mp);
  const order = await checkout(mp);
  assert.equal(order.status, 'PENDING_DELIVERY', mp.messages.join(' '));
  const reloaded = mini(null, values);
  const detail = await reloaded
    .load('pages/admin/services/orderMgr')
    .fetchAdminOrderDetail(order._id);
  assert.equal(detail.orderNo, order.orderNo);
  assert.equal((await reloaded.load('services/cart/cart').fetchCartList('local-user')).length, 0);
});

test('小程序主包与分包接入独立 PostgreSQL', async (t) => {
  const { origin, db, stop, restart } = await testDatabase(t);
  await seed(db);
  const values = new Map();
  const mp = mini(origin, values);
  const { load, page, platform, wx } = mp;
  const login = load('services/common/login').dispatchLogin;
  const switchUser = async (account) => {
    wx.showActionSheet = ({ itemList, success }) => {
      const tapIndex = itemList.findIndex((item) => item.endsWith(account));
      assert(tapIndex >= 0);
      success({ tapIndex });
    };
    page('usercenter/index').switchAccount();
    assert.equal(platform.currentAccount(), account);
    assert.equal(platform.storage.getStorageSync('userInfo'), undefined);
    return login();
  };
  const address = load('services/address/address');
  const admin = load('pages/admin/services/orderMgr');
  const buyer = load('pages/order/services/orderDetail');
  const sale = load('pages/order/services/afterService');
  const review = load('pages/admin/services/afterServiceMgr');
  const distributor = load('services/usercenter/qrcode');
  const merch = load('pages/admin/services/goodsMgr');
  const stock = load('pages/admin/services/stockMgr');
  const profile = load('services/usercenter/fetchUsercenter');
  const cart = load('services/cart/cart');
  const alice = await login();
  assert.equal(alice.role, 'buyer');
  await rejects(admin.fetchAdminOrders({}), 403);
  const user = page('usercenter/index');
  await user.loadLoginStatus();
  assert.equal(user.data.isAdmin, false);
  const person = page('user/person-info/index');
  person.onShow();
  await person.handleChooseAvatar({ detail: { avatarUrl: 'wxfile://test.png' } });
  assert(person.data.personInfo.avatarUrl.startsWith(origin + '/uploads/'));
  const saved = await profile.updateUserInfo({ nickName: '甲' });
  assert(saved.avatarUrl.startsWith(origin + '/uploads/'));
  const editAddress = page('user/address/edit/index');
  editAddress.onLoad({});
  for (const [item, value] of Object.entries({ name: '甲', phone, detailAddress: '一号' })) {
    editAddress.handleFormInput({ currentTarget: { dataset: { item } }, detail: { value } });
  }
  const province = editAddress.data.areaData[0];
  const city = province.children[0];
  const district = city.children[0];
  editAddress.handleFormInput({
    currentTarget: { dataset: { item: 'address', type: '1' } },
    detail: { value: district.value, selectedOptions: [province, city, district] },
  });
  editAddress.handleDefaultToggle({ detail: { value: true } });
  assert(editAddress.data.submitActive);
  await editAddress.handleFormSubmit();
  assert.equal(mp.messages.at(-1), '地址保存成功');
  const addresses = page('user/address/list/index');
  await addresses.fetchAddressList();
  assert.equal(addresses.data.addressList[0].districtName, district.label);
  assert.equal((await address.getDefaultAddress()).id, addresses.data.addressList[0].id);
  const detail = await selectGoods(mp);
  assert(detail.data.primaryImage.startsWith(origin + '/assets/'));
  const bob = await switchUser('buyer-b');
  assert.equal((await address.fetchUserAddressList()).length, 0);
  assert.equal((await cart.fetchCartList()).length, 0);
  const application = await distributor.applyDistributor();
  await switchUser('manager');
  await user.loadLoginStatus();
  assert.equal(user.data.isAdmin, true);
  const dist = load('pages/admin/services/distributorMgr');
  const pending = (await dist.fetchDistributorList({ status: 'PENDING' })).list[0];
  assert.equal(pending.applicationId, application.applicationId);
  await dist.approveDistributor(pending._openid, pending.applicationId);
  await switchUser('buyer-a');
  await distributor.setReferrer(bob.id);
  const cartPage = page('cart/index');
  await cartPage.loadCartData();
  cartPage.navigateToOrderConfirm();
  wx.showModal = async () => ({ confirm: false });
  const order = await checkout(mp);
  assert.equal(order.status, 'PENDING_PAYMENT');
  assert.equal((await cart.fetchCartList()).length, 0);
  wx.showModal = async () => ({ confirm: true });
  const payment = await load('pages/order/services/payment').getPaymentParams({
    orderId: order._id,
  });
  assert.equal(payment.amount, '39.90');
  await platform.requestPayment(payment);
  await switchUser('manager');
  const waiting = await admin.fetchAdminOrders({});
  assert.equal(waiting.list[0]._id, order._id);
  const ship = page('admin/order/ship/index');
  ship.orderId = order._id;
  await ship.loadOrderDetail();
  await ship.loadCompanies();
  ship.onCompanyPickerChange({ detail: { value: ['SF'] } });
  ship.setData({ logisticsNo: shipping.logisticsNo });
  await ship.onSubmit();
  assert.equal(mp.messages.at(-1), '保存成功');
  await switchUser('buyer-a');
  await buyer.confirmReceipt(order._id);
  const completed = await buyer.fetchOrderDetail(order._id);
  assert.equal(completed.status, 'COMPLETE');
  platform.storage.setStorageSync('currentEvaluateOrder', completed);
  const comment = page('goods/comments/create/index');
  comment.onLoad();
  comment.setData({
    'goodsList[0].textAreaValue': '新评价',
    'goodsList[0].uploadFiles': [{ url: 'wxfile://test.png', type: 'image' }],
  });
  await comment.handleSubmit();
  const latest = await load(
    'pages/goods/services/fetchGoodsDetailsComments'
  ).getGoodsDetailsCommentsList(cold);
  assert.equal(latest.homePageComments[0].commentContent, '新评价');
  assert(
    latest.homePageComments[0].commentResources[0].src.startsWith(origin + '/uploads/comment/')
  );
  assert.equal(latest.homePageComments[0].specInfo[0].specValue, '双瓶装');
  detail.handleBuyNowConfirm();
  const pickup = await checkout(mp, true);
  await switchUser('manager');
  const collect = page('admin/order/ship/index');
  collect.orderId = pickup._id;
  await collect.loadOrderDetail();
  await collect.onSubmit();
  assert.equal(mp.messages.at(-1), '已确认提货');
  const report = load('pages/admin/services/reportMgr');
  assert.equal((await report.fetchReportOverview()).summary.day.salesAmount, '69.80');
  assert.equal((await report.fetchDistributorOrders({ openid: bob.id })).total, 2);
  await switchUser('buyer-a');
  await buyer.confirmReceipt(pickup._id);
  detail.handleBuyNowConfirm();
  const refund = await checkout(mp);
  const apply = page('order/apply-service/index');
  apply.query = { orderId: refund._id };
  apply.handleApplyOnlyRefund();
  await apply.fetchInitialData();
  assert.equal(apply.data.formData.amount.current, 39.9);
  apply.setData({ 'formData.reason': { type: 1, desc: '退订' } });
  apply.validate();
  await apply.handleSubmit();
  const claim = (await sale.fetchServiceList()).list[0];
  assert.equal(claim.orderId, refund._id);
  await switchUser('manager');
  const decision = page('admin/after-service/detail/index');
  decision.rightsNo = claim.rightsNo;
  await decision.loadDetail();
  await decision.handleApprove();
  await decision.handleRefund();
  assert.equal((await review.fetchAdminAfterServiceDetail({ id: claim.id })).status, 50);
  assert.equal((await merch.getGoodsDetail(cold)).spuStockQuantity, 56);
  const editor = page('admin/goods/edit/index');
  await editor.loadCategories();
  await editor.loadDetail(cold);
  editor.setData({ id: cold, 'formData.title': '新版冷萃' });
  await editor.onSubmit();
  assert.equal((await merch.getGoodsDetail(cold)).title, '新版冷萃', mp.messages.join(' '));
  const inventory = page('admin/stock/index');
  await inventory.loadList(true);
  const spuIndex = inventory.data.list.findIndex((item) => item._id === cold);
  const skuIndex = inventory.data.list[spuIndex].skuList.findIndex((item) => item.skuId === skuId);
  inventory.openStockPopup({ currentTarget: { dataset: { spuIndex, skuIndex } } });
  inventory.setData({ stockInput: '1' });
  await inventory.confirmAddStock();
  assert.equal(inventory.data.list[spuIndex].spuStockQuantity, 57);
  await rejects(merch.updateGoods(cold, editor.data.formData), 409);
  const home = load('pages/admin/services/homeConfigMgr');
  const settings = await home.getHomeConfig();
  await home.saveHomeConfig(settings);
  const results = page('goods/list/index');
  results.setData({ keyword: '冷萃' });
  inventory.openStockPopup({ currentTarget: { dataset: { spuIndex, skuIndex } } });
  inventory.onStockInputChange({ detail: { value: '1' } });
  await stop();
  await results.resetAndFetch();
  assert.equal(results.data.loadMoreStatus, 3);
  assert.equal(results.data.hasLoaded, false);
  await inventory.confirmAddStock();
  assert.equal(inventory.data.list[spuIndex].spuStockQuantity, 57);
  assert.equal(inventory.data.stockPopupVisible, true);
  assert.equal(inventory.data.stockInput, '1');
  await assert.rejects(load('services/home/home').fetchHome(), { code: 'NETWORK_ERROR' });
  await assert.rejects(stock.addSkuStock({ skuId, amount: 1 }), { code: 'NETWORK_ERROR' });
  await restart(Number(new URL(origin).port));
  const refreshed = mini(origin, values);
  assert.equal((await refreshed.load('services/common/login').dispatchLogin()).role, 'admin');
  assert.equal(
    (await refreshed.load('pages/admin/services/goodsMgr').getGoodsDetail(cold)).spuStockQuantity,
    57
  );
  assert.equal(
    (await refreshed.load('pages/admin/services/orderMgr').fetchAdminOrderDetail(refund._id))
      .status,
    'CANCELED_PAYMENT'
  );
  await results.handleRetry();
  assert.equal(results.data.goodsList[0].spuId, cold);
  // 重启导致旧会话失效，首次写入只刷新凭证，须再次主动确认。
  await inventory.confirmAddStock();
  assert.equal(mp.messages.at(-1), '登录已更新，请重新确认补货');
  assert.equal(inventory.data.stockPopupVisible, true);
  assert.equal((await merch.getGoodsDetail(cold)).spuStockQuantity, 57);
  await Promise.all([inventory.confirmAddStock(), inventory.confirmAddStock()]);
  assert.equal(inventory.data.stockPopupVisible, false);
  assert.equal((await merch.getGoodsDetail(cold)).spuStockQuantity, 58);

  await t.test('新建无规格商品，按单一 SKU 取价和库存', async () => {
    const simple = await merch.createGoods({
      ...editor.data.formData,
      title: '单规格',
      skuList: [],
      specList: [],
      minSalePrice: 12.8,
      spuStockQuantity: 3,
    });
    const product = await merch.getGoodsDetail(simple);
    const single = page('goods/details/index');
    await single.fetchGoodsDetails(simple);
    assert(single.validateSelection(), mp.messages.join(' '));
    assert.equal(single.data.selectItem.skuId, product.skuList[0].skuId);
    assert.equal(single.data.selectItem.quantity, 3);
    assert.equal(single.data.selectItem.price, 12.8);
  });

  async function buyTwo() {
    await switchUser('buyer-a');
    detail.setData({ buyNum: 2 });
    detail.handleBuyNowConfirm();
    const confirm = page('order/order-confirm/index');
    await confirm.onLoad();
    assert.equal(confirm.data.orderSummary.totalPayAmount, '69.80');
    return confirm;
  }

  async function applyClaim(orderId, returnGoods) {
    const form = page('order/apply-service/index');
    form.query = { orderId };
    await form.fetchInitialData();
    if (returnGoods) {
      form.handleApplyReturnGoods();
      form.setData({ 'formData.images': [{ url: 'wxfile://test.png' }] });
    } else {
      form.handleApplyOnlyRefund();
      form.handleChangeReturnNum({
        currentTarget: { dataset: { index: 0 } },
        detail: { value: 1 },
      });
    }
    assert.equal(form.data.formData.amount.current, returnGoods ? 59.8 : 29.9);
    form.setData({ 'formData.reason': { type: 1, desc: '退订' } });
    await form.handleSubmit();
    const [claim] = (await platform.api.afterSales({ orderId })).items;
    assert(claim, mp.messages.join(' '));
    return claim;
  }

  await t.test('提交和支付回执丢失，原内容重试仅建一单，部分退款后按剩余数量发货', async () => {
    const confirm = await buyTwo();
    const before = (await platform.api.orders({})).total;
    const ids = [];
    const request = wx.request;
    wx.request = (options) => {
      if (options.method !== 'POST') return request(options);
      const create = options.url.endsWith('/orders');
      if (create) {
        ids.push(options.data.submissionId);
        assert(!('cartId' in options.data.items[0]));
      }
      if ((create && ids.length === 1) || options.url.endsWith('/mock-pay')) {
        return request({ ...options, success: () => options.fail({ errMsg: '模拟响应丢失' }) });
      }
      return request(options);
    };
    try {
      await Promise.all([confirm.handleSubmitOrder(), confirm.handleSubmitOrder()]);
      assert.equal(ids.length, 1);
      assert(confirm.data.canSubmit);
      await confirm.handleSubmitOrder();
    } finally {
      wx.request = request;
    }
    assert.equal(ids.length, 2);
    assert.equal(ids[0], ids[1]);
    const { items, total } = await platform.api.orders({});
    assert.equal(total, before + 1);
    const [order] = items;
    assert.equal(order.status, 'PENDING_DELIVERY');
    assert.equal(mp.messages.at(-1), '模拟支付成功');
    const claim = await applyClaim(order.orderId, false);
    await switchUser('manager');
    await review.approveAfterService({ id: claim.id });
    await review.refundAfterService({ id: claim.id });
    const remaining = await admin.fetchAdminOrderDetail(order.orderId);
    assert.equal(remaining.goodsList[0].quantity, 1);
    await admin.shipOrder({ orderId: order.orderId, ...shipping });
    assert.equal((await merch.getGoodsDetail(cold)).spuStockQuantity, 57);
  });

  await t.test('发货后寄回两件，凭证按身份读取，店长验收仅回补一件', async () => {
    const confirm = await buyTwo();
    await confirm.handleSubmitOrder();
    const [order] = (await platform.api.orders({})).items;
    const { orderId } = order;
    await switchUser('manager');
    const before = (await merch.getGoodsDetail(cold)).spuStockQuantity;
    await admin.shipOrder({ orderId, ...shipping });
    await switchUser('buyer-a');
    const claim = await applyClaim(orderId, true);
    const proof = page('order/after-service-detail/index');
    proof.rightsNo = claim.rightsNo;
    await proof.fetchServiceData();
    assert.deepEqual(mp.buffers.get(proof.data.gallery.proofs[0]), photo);
    proof.onUnload();
    assert.equal(mp.buffers.size, 0);
    await switchUser('buyer-b');
    await rejects(platform.api.evidence(claim.images[0]), 404);
    await switchUser('manager');
    await review.approveAfterService({ id: claim.id });
    await switchUser('buyer-a');
    await load('services/order/logistics').updateLogistics({
      rightsNo: claim.rightsNo,
      logisticsCompanyCode: 'SF',
      logisticsCompanyName: '顺丰',
      logisticsNo: 'return-01',
    });
    await switchUser('manager');
    const receipt = page('admin/after-service/detail/index');
    receipt.rightsNo = claim.rightsNo;
    await receipt.loadDetail();
    assert(receipt.data.actionState.canConfirmReceive, mp.messages.join(' '));
    assert.deepEqual(mp.buffers.get(receipt.data.service.images[0]), photo);
    receipt.onResalableChange({ currentTarget: { dataset: { index: 0 } }, detail: { value: '1' } });
    await receipt.handleConfirmReceive();
    assert.equal(receipt.data.service.status, 30, mp.messages.join(' '));
    await receipt.handleRefund();
    assert.equal(receipt.data.service.status, 50, mp.messages.join(' '));
    assert.equal((await merch.getGoodsDetail(cold)).spuStockQuantity, before + 1);
    receipt.onUnload();
    assert.equal(mp.buffers.size, 0);
  });
});
