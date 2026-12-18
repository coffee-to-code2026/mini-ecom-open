const { test } = require('node:test');
const assert = require('node:assert/strict');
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
function mini(origin, values = new Map()) {
  const runtime = origin
    ? { ...defaults, api: { ...defaults.api, origin } }
    : { ...defaults, api: undefined, demoData: readDemo() };
  const modules = new Map();
  const messages = [];
  const buffers = new Map();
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
  load('app').onLaunch({});
  return { page, load, wx, messages, buffers, platform: load('services/platform') };
}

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
