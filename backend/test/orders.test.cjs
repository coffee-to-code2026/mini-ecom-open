const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { seed } = require('../dist/seed');
const { ShopConfig } = require('../dist/config');
const { testDatabase } = require('./database.cjs');
const { client, rejects } = require('./client.cjs');

const phone = '1'.repeat(11);
const address = {
  name: '甲',
  phone,
  provinceName: '省',
  cityName: '市',
  districtName: '区',
  detailAddress: '一号',
};
const cold = { skuId: 'MOCK-SKU-CB-2', priceCents: 2990, quantity: 1 };
const pickup = { deliveryType: 2, storeId: 'demo-store-0', pickupName: '甲', pickupPhone: phone };
const invoice = {
  invoiceType: 5,
  titleType: 1,
  contentType: 2,
  buyerName: '甲',
  buyerPhone: phone,
  email: 'a@example.test',
};

function product(skuId, priceCents, stock = 3) {
  return {
    title: skuId,
    categoryId: 'mock-c2-coldbrew',
    primaryImage: '/assets/mock/goods-coldbrew.png',
    isPutOnSale: true,
    specs: [],
    skus: [{ skuId, priceCents, stock, specValues: [] }],
  };
}

function assertPrivateFieldsHidden(row) {
  for (const key of [
    'userId',
    'identity',
    'submissionId',
    'requestHash',
    'distributorId',
    'distributorNickName',
  ])
    assert(!Object.hasOwn(row, key), key);
}

test('本地商城下单与分销', async (t) => {
  delete process.env.SHIPPING_FEE_CENTS;
  delete process.env.FREE_SHIPPING_THRESHOLD_CENTS;
  const { origin, db, restart } = await testDatabase(t);
  await seed(db);
  const a = client(origin),
    b = client(origin),
    admin = client(origin);
  const [alice, bob, manager] = await Promise.all([
    a.login('buyer-a'),
    b.login('buyer-b'),
    admin.login('manager'),
  ]);
  assert.deepEqual(await a.shipping(), { shippingFeeCents: 1000, freeShippingThresholdCents: 9900 });
  const destination = await a.addAddress(address);
  const express = { deliveryType: 1, addressId: destination.id };
  const buy = { submissionId: 'coffee', ...express, items: [cold] };

  await t.test('新接口校验登录、管理角色和买家字段权限', async () => {
    const paths = [
      ['orders', 'GET'],
      ['orders', 'POST'],
      ['orders/counts', 'GET'],
      ['orders/shipping', 'GET'],
      ['orders/id', 'GET'],
      ['distribution/me', 'GET'],
      ['distribution/apply', 'POST'],
      ['distribution/referrer', 'PUT'],
      ['admin/distributors', 'GET'],
      ['admin/distributors/id/review', 'POST'],
      ['admin/orders', 'GET'],
      ['admin/orders/id', 'GET'],
    ];
    const docs = await (await fetch(origin + '/docs-json')).json();
    for (const [path, method] of paths) {
      const res = await fetch(origin + '/api/v1/' + path, { method });
      assert.equal(res.status, 401, path);
      const route = '/api/v1/' + path.replace('/id', '/{id}');
      assert(docs.paths[route][method.toLowerCase()].security.length);
    }
    await rejects(a.adminOrders(), 403);
    await rejects(a.adminOrder('any'), 403);
    await rejects(a.distributors(), 403);
    await rejects(a.reviewDistributor(bob.id, {}), 403);
    for (const forbidden of [
      { userId: bob.id },
      { payerId: bob.id },
      { status: 'COMPLETE' },
      { totalPayAmountCents: 1 },
      { distributorId: bob.id },
    ])
      await rejects(a.createOrder({ ...buy, ...forbidden }), 400);
    await rejects(a.orders({ userId: bob.id }), 400);
    await rejects(a.orders({ pageSize: 101 }), 400);
    assert.equal(await db.order.count(), 0);
  });

  await t.test('归属、配送、发票及商品校验失败时不扣库存', async () => {
    await rejects(b.createOrder(buy), 404);
    const other = await b.addCart(cold.skuId);
    const mine = await a.addCart(cold.skuId, 2);
    await rejects(a.createOrder({ ...buy, items: [{ ...cold, cartId: other.id }] }), 404);
    await rejects(a.createOrder({ ...buy, items: [{ ...cold, cartId: mine.id }] }), 409);
    await rejects(
      a.createOrder({
        ...buy,
        items: [
          { ...cold, skuId: 'MOCK-SKU-CB-6', cartId: mine.id, quantity: 2, priceCents: 6990 },
        ],
      }),
      409
    );
    await a.removeCart(cold.skuId);
    const invalid = [
      { submissionId: ' ' },
      { submissionId: 'a'.repeat(129) },
      { items: [] },
      { items: [cold, cold] },
      { items: [null] },
      { items: [[]] },
      { items: [{ ...cold, priceCents: '2990' }] },
      { items: [{ ...cold, quantity: 0 }] },
      { items: [{ ...cold, quantity: 1.5 }] },
      { items: [{ ...cold, title: '伪造' }] },
      { addressId: null },
      { deliveryType: 3 },
      { ...pickup },
      { ...pickup, addressId: undefined, pickupPhone: '123' },
      { ...pickup, addressId: undefined, pickupName: undefined },
      { addressId: undefined },
      { invoiceData: { ...invoice, titleType: 2 } },
      { invoiceData: { ...invoice, buyerPhone: '' } },
    ];
    for (const change of invalid) await rejects(a.createOrder({ ...buy, ...change }), 400);
    await rejects(a.createOrder({ ...buy, items: [{ ...cold, priceCents: 1 }] }), 409);
    await rejects(a.createOrder({ ...buy, items: [{ ...cold, quantity: 19 }] }), 409);
    await rejects(a.createOrder({ ...buy, items: [{ ...cold, skuId: 'missing' }] }), 404);
    await db.store.update({ where: { id: 'demo-store-1' }, data: { status: 0 } });
    await rejects(
      a.createOrder({
        ...pickup,
        submissionId: 'bad-store',
        storeId: 'demo-store-1',
        items: [cold],
      }),
      404
    );
    const off = product('off', 15);
    await admin.addGoods({ ...off, isPutOnSale: false });
    await rejects(
      a.createOrder({ ...buy, items: [{ ...cold, skuId: 'off', priceCents: 15 }] }),
      409
    );
    assert.equal((await db.goodsSku.findUniqueOrThrow({ where: { skuId: cold.skuId } })).stock, 18);
    assert.equal((await b.cart())[0].id, other.id);
    assert.equal(await db.order.count(), 0);
  });

  await t.test('分销申请去重、拒绝重提、过期和并发审核、推荐人权限', async () => {
    assert.equal((await admin.distributors()).total, 0);
    await rejects(a.setReferrer(alice.id), 409);
    await rejects(a.setReferrer('missing'), 404);
    const [first, repeated] = await Promise.all([b.applyDistribution(), b.applyDistribution()]);
    assert.deepEqual(first, repeated);
    assert.equal(first.distributorStatus, 'PENDING');
    await rejects(a.setReferrer(bob.id), 409);
    const pending = await admin.distributors({ status: 'PENDING', keyword: '乙', pageSize: 1 });
    assert.equal(pending.total, 1);
    assert.equal(pending.items[0].id, bob.id);
    assert(!('identity' in pending.items[0] || 'referrerId' in pending.items[0]));
    const review = { applicationId: first.applicationId, status: 'REJECTED' };
    await rejects(admin.reviewDistributor(bob.id, { ...review, status: 'approved' }), 400);
    await rejects(admin.reviewDistributor(bob.id, { ...review, reason: 'a'.repeat(501) }), 400);
    const declined = await admin.reviewDistributor(bob.id, review);
    assert.equal(declined.rejectReason, '审核拒绝');
    assert(declined.reviewedAt);
    const second = await b.applyDistribution();
    assert.notEqual(second.applicationId, first.applicationId);
    assert.equal(second.rejectReason, null);
    assert.equal(second.reviewedAt, null);
    await rejects(admin.reviewDistributor(bob.id, review), 409);
    const approve = { applicationId: second.applicationId, status: 'APPROVED' };
    const attempts = await Promise.allSettled([
      admin.reviewDistributor(bob.id, approve),
      admin.reviewDistributor(bob.id, approve),
    ]);
    assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(attempts.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await b.applyDistribution()).distributorStatus, 'APPROVED');
    assert.equal((await b.profile()).role, 'buyer');
    await rejects(b.adminOrders(), 403);
    assert.equal((await a.setReferrer(bob.id)).referrerId, bob.id);
    const foreign = await db.userInfo.create({
      data: { tenant: 'other', identity: 'test', distributorStatus: 'APPROVED' },
    });
    await rejects(a.setReferrer(foreign.id), 404);
    await rejects(admin.reviewDistributor(foreign.id, approve), 404);
    assert.equal((await admin.distributors()).total, 1);
    assert.equal((await a.distribution()).referrerId, bob.id);
  });

  await t.test('并发购物车结算、幂等重试、配送及推荐快照、角标与列表隔离', async () => {
    const row = await a.addCart(cold.skuId);
    const keep = await a.addCart('MOCK-SKU-CB-6');
    const body = {
      ...buy,
      items: [{ ...cold, cartId: row.id }],
      invoiceData: invoice,
      orderRemark: '送到前台',
    };
    const { id, ...previous } = await admin.product('mock-spu-coldbrew');
    const [saved, again] = await Promise.all([a.createOrder(body), a.createOrder(body)]);
    assert.deepEqual(again, saved);
    assert.equal(saved.status, 'PENDING_PAYMENT');
    assert.deepEqual(saved.orderSummary, {
      totalGoodsCount: 1,
      totalSalePriceCents: 2990,
      deliveryFeeCents: 1000,
      promotionAmountCents: 0,
      totalPayAmountCents: 3990,
    });
    assert.deepEqual(
      (await a.cart()).map((item) => item.id),
      [keep.id]
    );
    assert.equal((await b.cart()).length, 1);
    assert.equal((await db.goodsSku.findUniqueOrThrow({ where: { skuId: cold.skuId } })).stock, 17);
    assert.equal((await db.goodsSpu.findUniqueOrThrow({ where: { id } })).spuStockQuantity, 57);
    await rejects(admin.updateGoods(id, previous), 409);
    await rejects(a.createOrder({ ...body, orderRemark: '不同' }), 409);
    await rejects(b.order(saved.orderId), 404);
    assert.equal((await b.orders()).total, 0);
    assert.equal((await admin.adminOrders()).total, 0);
    const found = await admin.adminOrders({ status: 'PENDING_PAYMENT', keyword: saved.orderNo });
    assert.equal(found.total, 1);
    assert.equal(found.items[0].distributorId, bob.id);
    assert.equal((await a.orders({ page: 2, pageSize: 1 })).total, 1);
    assert.deepEqual((await a.orders({ page: 2, pageSize: 1 })).items, []);
    assert.deepEqual(
      (await a.orderCounts()).map((entry) => entry.orderNum),
      [1, 0, 0, 0]
    );
    await a.updateAddress(destination.id, { ...address, name: '已改名' });
    await b.updateProfile({ nickName: '新昵称' });
    const snapshot = await a.order(saved.orderId);
    assertPrivateFieldsHidden(snapshot);
    const [summary] = (await a.orders()).items;
    assertPrivateFieldsHidden(summary);
    assert(!('invoiceData' in summary));
    assert.deepEqual(snapshot.invoiceData, invoice);
    assert.equal(snapshot.userAddress.name, '甲');
    assert.equal(snapshot.orderRemark, '送到前台');
    assert.equal(snapshot.goodsList[0].specInfo[0].specValue, '双瓶装');
    assert.equal((await admin.adminOrder(saved.orderId)).distributorNickName, bob.nickName);
    assert.deepEqual(await a.createOrder({ ...body, items: [{ cartId: row.id, ...cold }] }), saved);
    const direct = await b.createOrder({
      submissionId: body.submissionId,
      ...pickup,
      items: [cold],
    });
    assert.notEqual(direct.orderId, saved.orderId);
    assert.equal(direct.orderSummary.totalPayAmountCents, 2990);
    const selected = await b.order(direct.orderId);
    assert.equal(selected.userAddress, null);
    assert.equal(selected.pickupStore.storeId, pickup.storeId);
    assert.equal(selected.pickupStore.pickupName, pickup.pickupName);
    assert.equal((await b.cart()).length, 1);
  });

  await t.test('切换来源仅作用于新单，分销资格失效可无归属成交', async () => {
    const { applicationId } = await admin.applyDistribution();
    await admin.reviewDistributor(manager.id, { applicationId, status: 'APPROVED' });
    assert.equal((await admin.profile()).role, 'admin');
    assert.equal((await admin.distributors({ pageSize: 1, page: 2 })).items.length, 1);
    await a.setReferrer(manager.id);
    const switched = await a.createOrder({ ...buy, submissionId: 'changed' });
    const snapshot = await admin.adminOrder(switched.orderId);
    assert.equal(snapshot.distributorId, manager.id);
    const previous = await db.order.findFirstOrThrow({
      where: { userId: alice.id, submissionId: 'coffee' },
    });
    assert.equal((await admin.adminOrder(previous.id)).distributorId, bob.id);
    await db.userInfo.update({
      where: { id: manager.id },
      data: { distributorStatus: 'REJECTED' },
    });
    const invalidated = await a.createOrder({ ...buy, submissionId: 'no-source' });
    assert.equal((await admin.adminOrder(invalidated.orderId)).distributorId, null);
    assert.equal((await admin.adminOrder(switched.orderId)).distributorId, manager.id);
    await db.userInfo.update({ where: { id: bob.id }, data: { distributorStatus: 'approved' } });
    assert.equal((await b.distribution()).distributorStatus, 'APPROVED');
    assert.equal((await admin.distributors({ status: 'APPROVED' })).total, 1);
    await a.setReferrer(bob.id);
    const legacy = await a.createOrder({ ...buy, submissionId: 'legacy' });
    assert.equal((await admin.adminOrder(legacy.orderId)).distributorId, bob.id);
  });

  await t.test('免邮临界值、多行求和、规格快照与已购 SKU 外键保护', async () => {
    for (const priceCents of [9899, 9900, 9901]) {
      const skuId = 'price-' + priceCents;
      await admin.addGoods(product(skuId, priceCents));
      const saved = await a.createOrder({
        ...buy,
        submissionId: skuId,
        items: [{ skuId, priceCents, quantity: 1 }],
      });
      assert.equal(saved.orderSummary.deliveryFeeCents, priceCents < 9900 ? 1000 : 0);
    }
    const multi = [
      { skuId: 'MOCK-SKU-CB-6', priceCents: 6990, quantity: 1 },
      cold,
      { skuId: 'price-9900', priceCents: 9900, quantity: 2 },
    ];
    const saved = await a.createOrder({ ...buy, submissionId: 'multi', items: multi });
    assert.equal(saved.orderSummary.totalPayAmountCents, 29780);
    assert.equal(saved.orderSummary.totalGoodsCount, 4);
    const snapshot = await a.order(saved.orderId);
    assert.deepEqual(
      snapshot.goodsList.map((item) => item.skuId),
      multi.map((item) => item.skuId)
    );
    await rejects(
      a.createOrder({ ...buy, submissionId: 'multi', items: multi.slice().reverse() }),
      409
    );
    const { id, ...current } = await admin.product(snapshot.goodsList[2].spuId);
    await rejects(admin.deleteGoods(id), 409);
    await rejects(
      admin.updateGoods(id, {
        ...current,
        title: '替换',
        skus: [{ ...current.skus[0], skuId: 'replacement' }],
      }),
      409
    );
    assert.equal((await admin.product(id)).title, current.title);
    await admin.updateGoods(id, {
      ...current,
      title: '更新标题',
      skus: [{ ...current.skus[0], priceCents: 10 }],
    });
    assert.deepEqual(await a.order(saved.orderId), snapshot);
    const massive = product('large', 2147483647);
    await admin.addGoods(massive);
    await rejects(
      a.createOrder({
        ...buy,
        submissionId: 'overflow',
        items: [{ skuId: 'large', priceCents: 2147483647, quantity: 2 }],
      }),
      400
    );
  });

  await t.test('两位买家同时争最后一件，库存和订单只写一次', async () => {
    const { id } = await admin.addGoods(product('last', 79, 1));
    const body = {
      ...pickup,
      submissionId: 'race',
      items: [{ skuId: 'last', priceCents: 79, quantity: 1 }],
    };
    const result = await Promise.allSettled([a.createOrder(body), b.createOrder(body)]);
    assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(result.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await admin.product(id)).skus[0].stock, 0);
    assert.equal((await db.goodsSpu.findUniqueOrThrow({ where: { id } })).spuStockQuantity, 0);
    assert.equal(await db.orderItem.count({ where: { skuId: 'last' } }), 1);
  });

  await t.test('清车失败回滚订单和两级库存，解除约束后原提交可重试', async () => {
    const { id } = await admin.addGoods(product('rollback', 250));
    const { id: cartId } = await a.addCart('rollback', 2);
    const body = {
      ...buy,
      submissionId: 'retry',
      items: [{ skuId: 'rollback', priceCents: 250, quantity: 2, cartId }],
    };
    const before = await admin.product(id);
    // 在隔离 schema 中让实际删除车行触发外键冲突。
    await db.$executeRaw`CREATE TABLE checkout_test_blocker (item TEXT REFERENCES cart(id))`;
    await db.$executeRaw`INSERT INTO checkout_test_blocker VALUES (${cartId})`;
    await rejects(a.createOrder(body), 409);
    assert.deepEqual(await admin.product(id), before);
    assert.equal((await db.goodsSpu.findUniqueOrThrow({ where: { id } })).spuStockQuantity, 3);
    assert.equal(await db.order.count({ where: { submissionId: 'retry' } }), 0);
    assert.equal(await db.orderItem.count({ where: { skuId: 'rollback' } }), 0);
    assert((await a.cart()).some((row) => row.id === cartId));
    await db.$executeRaw`UPDATE checkout_test_blocker SET item=NULL`;
    const order = await a.createOrder(body);
    assert.equal(order.orderSummary.totalPayAmountCents, 1500);
    assert.equal((await admin.product(id)).skus[0].stock, 1);
    assert(!(await a.cart()).some((row) => row.id === cartId));
  });

  await t.test('运费环境变量范围、重启持久化、正式模式排除开发推荐入口', async () => {
    const latest = (await a.orders({ pageSize: 1 })).items[0];
    for (const value of ['', '-1', '2.5', '2147483648']) {
      process.env.SHIPPING_FEE_CENTS = value;
      assert.throws(() => new ShopConfig(), /SHIPPING_FEE_CENTS/);
    }
    process.env.SHIPPING_FEE_CENTS = '0';
    process.env.FREE_SHIPPING_THRESHOLD_CENTS = 'no';
    assert.throws(() => new ShopConfig(), /FREE_SHIPPING_THRESHOLD_CENTS/);
    process.env.FREE_SHIPPING_THRESHOLD_CENTS = '2147483647';
    const next = await restart();
    const buyer = client(next);
    await buyer.login('buyer-a');
    assert.deepEqual(await buyer.shipping(), {
      shippingFeeCents: 0,
      freeShippingThresholdCents: 2147483647,
    });
    const { invoiceData, ...order } = await buyer.order(latest.orderId);
    assert.deepEqual(order, latest);
    assert.equal((await buyer.distribution()).referrerId, bob.id);
    const custom = await buyer.createOrder({ ...buy, submissionId: 'free' });
    assert.equal(custom.orderSummary.deliveryFeeCents, 0);
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    const prod = await restart();
    const docs = await (await fetch(prod + '/docs-json')).json();
    assert(!docs.paths['/api/v1/distribution/referrer']);
    assert.equal(
      (await fetch(prod + '/api/v1/distribution/referrer', { method: 'PUT' })).status,
      404
    );
  });
});
