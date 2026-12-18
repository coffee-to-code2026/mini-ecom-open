const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync, writeFileSync, renameSync } = require('node:fs');
const { join } = require('node:path');
const { testDatabase } = require('./database.cjs');
const { client, rejects } = require('./client.cjs');
const { seed } = require('../dist/seed');
const { OrderJobs } = require('../dist/order-jobs');
const { OrdersService } = require('../dist/orders.service');
const { ReportsService } = require('../dist/reports');

const phone = '1'.repeat(11);
const skuId = 'MOCK-SKU-CB-2';
const cold = { skuId, quantity: 1, priceCents: 2990 };
const large = { skuId: 'MOCK-SKU-CB-6', quantity: 1, priceCents: 6990 };
const pickup = { deliveryType: 2, storeId: 'demo-store-0', pickupName: '甲', pickupPhone: phone };
const shipping = { companyCode: 'SF', companyName: '测试快递', logisticsNo: 'local001' };
const png = readFileSync('../miniprogram/assets/mock/banner-coffee.png');
const hour = 3600000;
const day = 24 * hour;
const claim = (orderId, type = 20, quantity = 1) => ({
  orderId,
  type,
  items: [{ skuId, quantity }],
  reason: '退订',
});
const success = { approve: true };
const buyerScore = { skuId, commentScore: 5 };

async function oneSuccess(promises) {
  const results = await Promise.allSettled(promises);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
}

test('固定收款码与人工核款', async (t) => {
  const database = process.env.DATABASE_URL;
  t.after(() => {
    process.env.DATABASE_URL = database;
  });
  const { db, origin, restart, service } = await testDatabase(t);
  await seed(db);
  const code = join(process.env.UPLOAD_DIR, 'transfer.png');
  const second = readFileSync('../miniprogram/assets/mock/avatar-1.png');
  const a = client(origin);
  await a.login('buyer-a');
  let seq = 0;
  const buy = async (buyer = a) =>
    (
      await buyer.createOrder({
        ...pickup,
        items: [cold],
        submissionId: 'manual-' + ++seq,
      })
    ).orderId;
  const stock = async () => (await db.goodsSku.findUniqueOrThrow({ where: { skuId } })).stock;
  const old = await buy();
  writeFileSync(code, 'invalid');
  const before = await stock();
  await rejects(buy(), 409);
  assert.equal(await stock(), before);
  writeFileSync(code, png);
  const firstId = await buy();
  writeFileSync(code, second);
  const retried = await a.createOrder({ ...pickup, items: [cold], submissionId: 'manual-' + seq });
  assert.equal(retried.orderId, firstId);
  const nextId = await buy();
  const corrupt = await buy();
  assert.equal(await db.transferCode.count(), 2);
  renameSync(code, code + '.disabled');
  const url = await restart();
  const alice = client(url),
    bob = client(url),
    manager = client(url);
  const [, user, admin] = await Promise.all([
    alice.login('buyer-a'),
    bob.login('buyer-b'),
    manager.login('manager'),
  ]);
  await t.test('换码、移除和重启保留旧快照，损坏时仍可取消，模拟单沿用原渠道', async () => {
    assert.equal((await alice.transferCode(firstId)).base64, png.toString('base64'));
    assert.equal((await alice.transferCode(nextId)).base64, second.toString('base64'));
    await rejects(bob.transferCode(firstId), 404);
    await rejects(alice.payOrder(firstId), 409);
    await rejects(alice.transferCode(old), 409);
    assert.equal((await alice.payOrder(old)).status, 'PENDING_DELIVERY');
    const { codeHash } = await db.manualTransfer.findUniqueOrThrow({ where: { orderId: corrupt } });
    await db.transferCode.update({ where: { hash: codeHash }, data: { png } });
    await rejects(alice.transferCode(corrupt), 409);
    await alice.cancelOrder(corrupt);
    await alice.cancelOrder(nextId);
    const noCode = await buy(alice);
    assert(!('manualTransfer' in (await alice.payment(noCode))));
    await alice.cancelOrder(noCode);
  });
  writeFileSync(code, png);
  const proof = await alice.upload('transfer', png);
  const other = await bob.upload('transfer', png);
  const alternate = await alice.upload('transfer', second);
  await t.test('截图私有、用途隔离，禁止店长自审和买家代审', async () => {
    const own = await buy(manager);
    await rejects(manager.transferCode(own), 403);
    await rejects(manager.submitTransfer(own, proof.key), 403);
    await rejects(manager.reviewTransfer(own, true), 403);
    await manager.cancelOrder(own);
    await rejects(manager.transferProof(proof.key), 404);
    await rejects(bob.transferProof(proof.key), 404);
    await rejects(alice.evidence(proof.key), 404);
    await rejects(alice.submitTransfer(firstId, other.key), 404);
    await rejects(bob.submitTransfer(firstId, other.key), 404);
    const sale = await alice.upload('evidence', png);
    await rejects(alice.submitTransfer(firstId, sale.key), 404);
    await rejects(alice.reviewTransfer(firstId, true), 403);
    await rejects(manager.reviewTransfer(firstId, true), 409);
    assert.equal((await fetch(url + '/uploads/transfer/' + proof.key + '.png')).status, 404);
    const expired = await buy(alice);
    await db.order.update({
      where: { id: expired },
      data: { createdAt: new Date(Date.now() - hour - 1000) },
    });
    await rejects(alice.submitTransfer(expired, proof.key), 409);
    await rejects(alice.transferCode(expired), 409);
    await service(OrderJobs).run();
    assert.equal((await alice.order(expired)).status, 'PAYMENT_TIMEOUT');
  });
  const app = await bob.applyDistribution();
  await manager.reviewDistributor(user.id, {
    applicationId: app.applicationId,
    status: 'APPROVED',
  });
  await alice.setReferrer(user.id);
  const reportCount = async () => (await manager.reportOverview()).summary.month.orderCount;
  const distributorCount = async () => (await manager.distributorOrders(user.id)).total;
  const baseline = await reportCount();
  await t.test('提交幂等，跨单复用失败，待核款不超时，未到账关单只恢复一次库存', async () => {
    const beforeClose = await stock();
    const submit = () => alice.submitTransfer(firstId, proof.key);
    const [one, two] = await Promise.all([submit(), submit()]);
    assert.deepEqual(one, two);
    assert.equal(one.status, 'PENDING_REVIEW');
    assert.equal((await manager.transferProof(proof.key)).base64, png.toString('base64'));
    await rejects(bob.transferProof(proof.key), 404);
    assert.equal((await alice.transferProof(proof.key)).base64, png.toString('base64'));
    await rejects(alice.transferCode(firstId), 409);
    await rejects(alice.reviewTransfer(firstId, true), 403);
    await rejects(alice.submitTransfer(firstId, alternate.key), 409);
    const another = await buy(alice);
    await rejects(alice.submitTransfer(another, proof.key), 409);
    await alice.cancelOrder(another);
    await rejects(alice.cancelOrder(firstId), 409);
    await rejects(alice.payOrder(firstId), 409);
    await rejects(manager.confirmPickup(firstId), 409);
    await service(OrderJobs).run(new Date(Date.now() + 2 * hour));
    assert.equal((await alice.payment(firstId)).status, 'PENDING_REVIEW');
    assert.equal((await alice.payment(firstId)).payment, null);
    assert.equal(await stock(), beforeClose);
    assert.equal((await manager.adminOrders({ status: 'PENDING_REVIEW' })).total, 1);
    const close = () => manager.reviewTransfer(firstId, false);
    await Promise.all([close(), close()]);
    await rejects(manager.reviewTransfer(firstId, true), 409);
    const closed = await alice.order(firstId);
    assert.equal(closed.cancelReason, 'TRANSFER_NOT_RECEIVED');
    assert.equal((await alice.payment(firstId)).consistent, true);
    assert.equal(await stock(), beforeClose + 1);
    assert.equal(await reportCount(), baseline);
    assert.equal(await distributorCount(), 0);
  });
  await t.test('到账确认只记一次，分销、履约及报表按已收金额处理，拒绝模拟退款', async () => {
    const id = await buy(alice);
    await alice.submitTransfer(id, alternate.key);
    assert.equal(await distributorCount(), 0);
    assert.equal(await reportCount(), baseline);
    const confirm = () => manager.reviewTransfer(id, true);
    const [one, two] = await Promise.all([confirm(), confirm()]);
    assert.deepEqual(one, two);
    assert.equal(one.status, 'PENDING_DELIVERY');
    await rejects(manager.reviewTransfer(id, false), 409);
    const { payment, consistent } = await alice.payment(id);
    assert(consistent);
    assert.match(payment.transactionId, /^MANUAL-/);
    assert.equal(payment.amountCents, 2990);
    assert.equal(await db.tradeNotification.count({ where: { paymentId: id } }), 0);
    const row = await db.manualTransfer.findUniqueOrThrow({ where: { orderId: id } });
    assert.equal(row.reviewerId, admin.id);
    assert.equal(row.reviewedAt.toISOString(), payment.paidAt);
    assert.equal(await reportCount(), baseline + 1);
    assert.equal(await distributorCount(), 1);
    await rejects(alice.payOrder(id), 409);
    await rejects(alice.applyAfterSale(claim(id)), 409);
    await rejects(manager.refundAfterSale(id), 404);
    await db.payment.update({ where: { orderId: id }, data: { amountCents: 1 } });
    assert.equal((await alice.payment(id)).consistent, false);
    await rejects(manager.confirmPickup(id), 409);
    await db.payment.update({ where: { orderId: id }, data: { amountCents: 2990 } });
    await manager.confirmPickup(id);
    await alice.confirmReceipt(id);
    const testSale = await db.afterSale.create({
      data: {
        orderId: id,
        rightsNo: 'invalid',
        type: 20,
        status: 20,
        reason: 'test',
        images: [],
        applyAmountCents: 2990,
        approvedAmountCents: 2990,
      },
    });
    await rejects(manager.refundAfterSale(testSale.id), 409);
    assert.equal(await db.refund.count(), 0);
  });
  await t.test('并发确认和关单互斥', async () => {
    const initial = await stock();
    const id = await buy(alice);
    await alice.submitTransfer(id, (await alice.upload('transfer', png)).key);
    await oneSuccess([manager.reviewTransfer(id, true), manager.reviewTransfer(id, false)]);
    const result = await alice.payment(id);
    assert(result.consistent);
    assert.equal(await stock(), initial - (result.payment ? 1 : 0));
    assert.equal(result.status, result.payment ? 'PENDING_DELIVERY' : 'CANCELED_NOT_PAYMENT');
  });
});

test('第三阶段交易闭环', async (t) => {
  delete process.env.SHIPPING_FEE_CENTS;
  delete process.env.FREE_SHIPPING_THRESHOLD_CENTS;
  const { db, origin, restart, service } = await testDatabase(t);
  await seed(db);
  const jobs = service(OrderJobs);
  const a = client(origin),
    b = client(origin),
    manager = client(origin);
  const [alice, bob, admin] = await Promise.all([
    a.login('buyer-a'),
    b.login('buyer-b'),
    manager.login('manager'),
  ]);
  const address = await a.addAddress({
    name: '甲',
    phone,
    provinceName: '省',
    cityName: '市',
    districtName: '区',
    detailAddress: '一号',
  });
  const express = { deliveryType: 1, addressId: address.id };
  let sequence = 0;
  async function buy(items = [cold], delivery = express) {
    const submissionId = 'trade-' + ++sequence;
    return (await a.createOrder({ submissionId, items, ...delivery })).orderId;
  }
  async function paid(items, delivery) {
    const id = await buy(items, delivery);
    await a.payOrder(id);
    return id;
  }
  async function stock(key = skuId) {
    const sku = await db.goodsSku.findUniqueOrThrow({
      where: { skuId: key },
      include: { spu: true },
    });
    const totals = await db.goodsSku.aggregate({
      where: { spuId: sku.spuId },
      _sum: { stock: true },
    });
    assert.equal(sku.spu.spuStockQuantity, totals._sum.stock);
    return sku.stock;
  }
  const setDate = (id, data) => db.order.update({ where: { id }, data });
  const get = async (path) => (await fetch(origin + '/api/v1/' + path)).json();
  const login = await fetch(origin + '/api/v1/auth/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: 'buyer-a' }),
  });
  const { accessToken } = await login.json();
  const post = (path, body) =>
    fetch(origin + '/api/v1/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  await t.test('待付款可退出、重试和查单，拒绝伪造与越权，支付仅入账一次', async () => {
    const id = await buy();
    assert.deepEqual(await a.payment(id), {
      orderId: id,
      status: 'PENDING_PAYMENT',
      totalPayAmountCents: 3990,
      payTime: null,
      payment: null,
      consistent: true,
    });
    await rejects(b.payOrder(id), 404);
    await rejects(b.payment(id), 404);
    await rejects(b.cancelOrder(id), 404);
    await rejects(a.deleteOrder(id), 409);
    await rejects(a.shipOrder(id, shipping), 403);
    await rejects(a.adminAfterSales(), 403);
    await rejects(a.reportOverview(), 403);
    await rejects(a.distributorOrders(bob.id), 403);
    await rejects(a.applyAfterSale(claim(id)), 409);
    assert.equal(
      (await post('orders/' + id + '/mock-pay', { confirm: true, amountCents: 1, payerId: bob.id }))
        .status,
      400
    );
    assert.equal((await a.payOrder(id, false)).status, 'PENDING_PAYMENT');
    assert.equal((await a.payment(id)).payment, null);
    const [first, again] = await Promise.all([a.payOrder(id), a.payOrder(id)]);
    assert.deepEqual(first, again);
    assert.equal(first.status, 'PENDING_DELIVERY');
    const check = await a.payment(id);
    assert(check.consistent);
    assert.equal(check.payment.amountCents, 3990);
    assert.equal(check.payTime, check.payment.paidAt);
    assert.equal(await db.tradeNotification.count({ where: { paymentId: id } }), 1);
    await rejects(a.cancelOrder(id), 409);
    await db.payment.update({ where: { orderId: id }, data: { amountCents: 1 } });
    assert.equal((await a.payment(id)).consistent, false);
    await rejects(a.payOrder(id), 409);
    await rejects(manager.shipOrder(id, shipping), 409);
    await rejects(a.applyAfterSale(claim(id)), 409);
    await db.payment.update({ where: { orderId: id }, data: { amountCents: 3990 } });
  });

  await t.test('主动取消和软删除，仅回补一次，删除后原标识不可重建', async () => {
    const before = await stock();
    const body = { submissionId: 'deleted', items: [{ ...cold, quantity: 2 }, large], ...pickup };
    const { orderId: id } = await a.createOrder(body);
    assert.equal(await stock(), before - 2);
    await oneSuccess([a.cancelOrder(id, '改买别的'), a.cancelOrder(id, '改买别的')]);
    const order = await a.order(id);
    assert.equal(order.status, 'CANCELED_NOT_PAYMENT');
    assert.equal(order.cancelReason, '改买别的');
    assert(order.goodsList.every((row) => row.fulfillQuantity === 0));
    assert.equal(await stock(), before);
    assert.equal((await a.payment(id)).consistent, true);
    await rejects(a.payOrder(id), 409);
    await rejects(b.deleteOrder(id), 404);
    assert.deepEqual(await a.deleteOrder(id), { count: 1 });
    await rejects(a.order(id), 404);
    await rejects(manager.adminOrder(id), 404);
    await rejects(a.createOrder(body), 404);
    assert.equal((await a.orders({ status: 'CANCELED_NOT_PAYMENT' })).total, 0);
  });

  await t.test('并发支付和取消只生效一次，严格超过一小时才关单，重复调度无副作用', async () => {
    const before = await stock();
    const race = await buy();
    await oneSuccess([a.payOrder(race), a.cancelOrder(race)]);
    const lookup = await a.payment(race);
    assert(lookup.consistent);
    assert.equal(await stock(), before - (lookup.payment ? 1 : 0));
    const id = await buy();
    const now = new Date();
    await setDate(id, { createdAt: new Date(+now - hour) });
    assert.equal((await jobs.run(now)).timeouts.changed, 0);
    await rejects(a.payOrder(id), 409);
    const later = new Date(+now + 1);
    const [one, two] = await Promise.all([jobs.run(later), jobs.run(later)]);
    assert.equal(one.timeouts.changed + two.timeouts.changed, 1);
    assert.equal((await a.payment(id)).status, 'PAYMENT_TIMEOUT');
    assert.equal((await a.payment(id)).payment, null);
    assert.equal((await jobs.run(later)).timeouts.changed, 0);
    assert.equal(await stock(), before - (lookup.payment ? 1 : 0));
    const other = await buy();
    const created = Date.parse((await a.order(other)).createdAt);
    const [payment] = await Promise.allSettled([
      a.payOrder(other),
      jobs.run(new Date(created + hour + 1)),
    ]);
    const result = await a.payment(other);
    assert(result.consistent);
    assert.equal(
      result.status,
      payment.status === 'fulfilled' ? 'PENDING_DELIVERY' : 'PAYMENT_TIMEOUT'
    );
    if (payment.status === 'rejected') assert.equal(payment.reason.status, 409);
  });

  await t.test('零元单支付被拒绝，部分零价行不可退款，整单含运费', async () => {
    await manager.addGoods({
      title: '赠品',
      categoryId: 'mock-c2-coldbrew',
      primaryImage: '/assets/mock/goods-coldbrew.png',
      isPutOnSale: true,
      specs: [],
      skus: [{ skuId: 'gift', priceCents: 0, stock: 4, specValues: [] }],
    });
    const line = { skuId: 'gift', priceCents: 0, quantity: 1 };
    const id = await buy([line], pickup);
    await rejects(a.payOrder(id), 400);
    assert.equal((await a.payment(id)).payment, null);
    await a.cancelOrder(id);
    assert.equal(await stock('gift'), 4);
    const freeRemainder = await paid([cold, line], pickup);
    await rejects(a.applyAfterSale(claim(freeRemainder)), 400);
    assert.equal((await a.afterSales({ orderId: freeRemainder })).total, 0);
    assert.equal(await stock('gift'), 3);
    const pickupRefund = await a.applyAfterSale({
      ...claim(freeRemainder),
      items: [
        { skuId, quantity: 1 },
        { skuId: 'gift', quantity: 1 },
      ],
    });
    assert.equal(pickupRefund.applyAmountCents, 2990);
    await manager.reviewAfterSale(pickupRefund.id, success);
    await manager.refundAfterSale(pickupRefund.id);
    assert.equal(await stock('gift'), 4);
    const mixed = await paid([line, cold]);
    await rejects(
      a.applyAfterSale({ ...claim(mixed), items: [{ skuId: 'gift', quantity: 1 }] }),
      400
    );
    const all = await a.applyAfterSale({
      ...claim(mixed),
      items: [
        { skuId: 'gift', quantity: 1 },
        { skuId, quantity: 1 },
      ],
    });
    assert.equal(all.applyAmountCents, 3990);
    await manager.reviewAfterSale(all.id, success);
    await manager.refundAfterSale(all.id);
    assert.equal(await stock('gift'), 4);
  });

  await t.test('整单退含运费，失败保留记录，重试成功仅回补一次', async () => {
    const before = await stock();
    const id = await paid();
    await rejects(b.applyAfterSale(claim(id)), 404);
    await rejects(a.applyAfterSale(claim(id, 10)), 409);
    await rejects(a.applyAfterSale({ ...claim(id), applyAmountCents: 2990 }), 400);
    await rejects(a.applyAfterSale(claim(id, 20, 2)), 400);
    await oneSuccess([a.applyAfterSale(claim(id)), a.applyAfterSale(claim(id))]);
    const sale = (await a.afterSales({ orderId: id })).items[0];
    assert.equal(sale.status, 10);
    assert.equal(sale.applyAmountCents, 3990);
    assert.equal((await b.afterSales()).total, 0);
    await rejects(b.afterSale(sale.id), 404);
    await rejects(b.revokeAfterSale(sale.id), 404);
    await rejects(a.reviewAfterSale(sale.id, success), 403);
    await rejects(a.refundAfterSale(sale.id), 403);
    await rejects(manager.shipOrder(id, shipping), 409);
    await rejects(manager.reviewAfterSale(sale.id, { ...success, approvedAmountCents: 2990 }), 400);
    await manager.reviewAfterSale(sale.id, success);
    await rejects(manager.reviewAfterSale(sale.id, success), 409);
    await rejects(manager.refundAfterSale(sale.id, { amountCents: 3991, remark: '超额' }), 400);
    const failed = await manager.refundAfterSale(sale.id, { result: 'FAILED' });
    assert.equal(failed.status, 70);
    assert.equal(failed.refundedAmountCents, 0);
    assert.equal(await stock(), before - 1);
    await rejects(manager.shipOrder(id, shipping), 409);
    const [refund, retried] = await Promise.all([
      manager.refundAfterSale(sale.id),
      manager.refundAfterSale(sale.id),
    ]);
    assert.deepEqual(refund, retried);
    assert.equal(refund.status, 50);
    assert.equal(refund.refundedAmountCents, 3990);
    assert.deepEqual(
      refund.history.map((row) => row.action),
      ['APPLY', 'APPROVE', 'REFUND_FAILED', 'REFUND']
    );
    const attempts = await db.refund.findMany({
      where: { afterSaleId: sale.id },
      include: { notification: true },
    });
    assert.equal(attempts.length, 2);
    assert(attempts.every((row) => row.result === row.notification.result));
    assert.equal((await a.order(id)).status, 'CANCELED_PAYMENT');
    assert.equal((await a.payment(id)).consistent, true);
    await rejects(manager.closeAfterSale(sale.id), 409);
    assert.equal(await stock(), before);
  });

  await t.test('部分取消按件回补，保留原购买量与改额历史，仅发剩余商品', async () => {
    const before = await stock(),
      other = await stock(large.skuId);
    const id = await paid([{ ...cold, quantity: 3 }, large]);
    const body = {
      ...claim(id),
      items: [
        { skuId, quantity: 2 },
        { skuId: large.skuId, quantity: 1 },
      ],
    };
    await rejects(a.applyAfterSale({ ...body, items: [body.items[0], body.items[0]] }), 400);
    const sale = await a.applyAfterSale(body);
    assert.equal(sale.applyAmountCents, 12970);
    await manager.reviewAfterSale(sale.id, {
      approve: true,
      approvedAmountCents: 12000,
      remark: '审核',
    });
    await rejects(
      manager.refundAfterSale(sale.id, { amountCents: 12971, remark: '超选中金额' }),
      400
    );
    await rejects(manager.refundAfterSale(sale.id, { amountCents: 12970 }), 400);
    const refund = await manager.refundAfterSale(sale.id, {
      amountCents: 12970,
      remark: '退足差额',
    });
    assert.equal(refund.approvedAmountCents, 12000);
    assert.equal(refund.history.at(-1).remark, '退足差额');
    assert.equal(refund.refundedAmountCents, 12970);
    assert.equal(await stock(), before - 1);
    assert.equal(await stock(large.skuId), other);
    const order = await manager.adminOrder(id);
    assert.equal(order.status, 'PENDING_DELIVERY');
    assert.deepEqual(
      order.goodsList.map((row) => [row.quantity, row.canceledQuantity, row.fulfillQuantity]),
      [
        [3, 2, 1],
        [1, 1, 0],
      ]
    );
    await rejects(manager.confirmPickup(id), 409);
    const sent = await manager.shipOrder(id, shipping);
    await rejects(manager.shipOrder(id, shipping), 409);
    const amended = await manager.updateLogistics(id, { ...shipping, logisticsNo: 'changed' });
    assert.equal(amended.logistics.logisticsNo, 'changed');
    assert.equal(amended.shippedTime, sent.shippedTime);
    await rejects(b.confirmReceipt(id), 404);
    await a.confirmReceipt(id);
    await rejects(a.confirmReceipt(id), 409);
    await rejects(a.commentOrder(id, [{ ...buyerScore, skuId: large.skuId }]), 400);
    assert.deepEqual(await a.commentOrder(id, [buyerScore]), { count: 1 });
  });

  await t.test('自提、批量评价、匿名、评价图片归属与公开评分', async () => {
    const id = await paid([cold, large], pickup);
    await rejects(manager.shipOrder(id, shipping), 409);
    await rejects(a.confirmPickup(id), 403);
    await rejects(a.commentOrder(id, [buyerScore]), 409);
    assert.equal((await manager.confirmPickup(id, '到店')).status, 'PENDING_RECEIPT');
    await rejects(manager.updateLogistics(id, shipping), 409);
    await rejects(manager.confirmPickup(id), 409);
    await a.confirmReceipt(id);
    const image = await a.upload('comment', png);
    const foreign = await b.upload('comment', png);
    assert.equal((await fetch(origin + image.url)).status, 200);
    assert(!image.url.includes(alice.id));
    const one = {
      ...buyerScore,
      commentContent: '好喝',
      isAnonymity: true,
      images: [image.url],
      serviceScore: 4,
      logisticsScore: 3,
    };
    const two = { ...buyerScore, skuId: large.skuId, commentContent: '适合分享' };
    await rejects(b.commentOrder(id, [one, two]), 404);
    await rejects(a.commentOrder(id, [one]), 400);
    await rejects(a.commentOrder(id, [one, one]), 400);
    await rejects(a.commentOrder(id, [one, { ...two, commentScore: 0 }]), 400);
    await rejects(a.commentOrder(id, [one, { ...two, logisticsScore: 6 }]), 400);
    await rejects(a.commentOrder(id, [one, { ...two, serviceScore: null }]), 400);
    await rejects(a.commentOrder(id, [one, { ...two, images: [foreign.url] }]), 404);
    assert.equal(await db.comment.count({ where: { orderId: id } }), 0);
    await oneSuccess([a.commentOrder(id, [one, two]), a.commentOrder(id, [one, two])]);
    const order = await a.order(id);
    assert.equal(order.isCommented, true);
    assert.equal(await db.comment.count({ where: { orderId: id } }), 2);
    const comments = await get('goods/mock-spu-coldbrew/comments');
    for (const rating of [one, two]) {
      const line = order.goodsList.find((item) => item.skuId === rating.skuId);
      const row = comments.items.find((item) => item.commentContent === rating.commentContent);
      assert.equal(row.skuId, line.skuId);
      assert.deepEqual(row.goods.specInfo, line.specInfo);
    }
    const saved = comments.items.find((row) => row.commentContent === one.commentContent);
    assert.equal(saved.userHeadUrl, '');
    assert.equal(saved.userName, '匿名用户');
    assert.equal(saved.serviceScore, 4);
    assert.equal(saved.logisticsScore, 3);
    assert.deepEqual(saved.commentResources, [{ type: 'image', src: image.url }]);
    assert(!('uid' in saved || 'orderId' in saved));
    const old = comments.items.find((item) => item.createdAt.startsWith('2024'));
    assert.equal(old.serviceScore, null);
    assert.equal(old.logisticsScore, null);
  });

  await t.test(
    '撤销、拒绝和关闭不补库存，售后仅一次，私有凭证检查归属、用途与重复绑定',
    async () => {
      const photo = await a.upload('evidence', png);
      const other = await b.upload('evidence', png);
      const publicImage = await a.upload('comment', png);
      assert.equal((await fetch(origin + photo.url)).status, 401);
      assert.equal((await fetch(origin + '/uploads/evidence/' + photo.key + '.png')).status, 404);
      assert.equal((await manager.evidence(photo.key)).base64, png.toString('base64'));
      assert.equal((await a.evidence(photo.key)).mimeType, 'image/png');
      await rejects(b.evidence(photo.key), 404);
      const wrong = await db.tradeImage.findUniqueOrThrow({ where: { path: publicImage.key } });
      await rejects(a.evidence(wrong.id), 404);
      const alien = await db.userInfo.create({ data: { tenant: 'another', identity: 'visitor' } });
      await db.tradeImage.update({ where: { id: other.key }, data: { userId: alien.id } });
      await rejects(manager.evidence(other.key), 404);
      const id = await paid();
      for (const key of [wrong.id, other.key])
        await rejects(a.applyAfterSale({ ...claim(id), images: [key] }), 404);
      const sale = await a.applyAfterSale({ ...claim(id), images: [photo.key] });
      assert.deepEqual((await manager.adminAfterSale(sale.id)).images, [photo.key]);
      assert.equal(
        (await manager.adminAfterSales({ status: 10, keyword: sale.rightsNo })).total,
        1
      );
      assert.equal((await a.afterSales({ status: 10, page: 2, pageSize: 1 })).items.length, 0);
      assert.equal((await a.revokeAfterSale(sale.id)).status, 60);
      await rejects(a.applyAfterSale(claim(id)), 409);
      await manager.shipOrder(id, shipping);
      const bId = await paid();
      await rejects(a.applyAfterSale({ ...claim(bId), images: [photo.key] }), 409);
      const rejected = await a.applyAfterSale(claim(bId));
      assert.equal(
        (await manager.reviewAfterSale(rejected.id, { approve: false, remark: '拒绝' })).status,
        60
      );
      const cId = await paid();
      const closing = await a.applyAfterSale(claim(cId));
      const previous = await stock();
      await manager.reviewAfterSale(closing.id, success);
      assert.equal((await manager.closeAfterSale(closing.id)).status, 60);
      await rejects(manager.refundAfterSale(closing.id), 409);
      assert.equal(await stock(), previous);
    }
  );

  await t.test('寄回换单、售后阻止收货，成功后只补可售数量，严格超过十天才自动完成', async () => {
    const id = await paid([{ ...cold, quantity: 2 }, large]);
    await manager.shipOrder(id, shipping);
    const now = new Date();
    await setDate(id, { shippedTime: new Date(+now - 10 * day) });
    const sale = await a.applyAfterSale({
      ...claim(id, 10, 2),
      items: [
        { skuId, quantity: 2 },
        { skuId: large.skuId, quantity: 1 },
      ],
    });
    await manager.reviewAfterSale(sale.id, success);
    const receive = {
      abnormal: false,
      items: [
        { skuId, resalableQuantity: 1 },
        { skuId: large.skuId, resalableQuantity: 0 },
      ],
    };
    await rejects(manager.receiveReturn(sale.id, receive), 409);
    await rejects(manager.refundAfterSale(sale.id), 409);
    await rejects(b.returnLogistics(sale.id, shipping), 404);
    await a.returnLogistics(sale.id, shipping);
    assert.equal(
      (await a.returnLogistics(sale.id, { ...shipping, logisticsNo: 'new' })).logistics.logisticsNo,
      'new'
    );
    await rejects(manager.receiveReturn(sale.id, { abnormal: false, items: [] }), 400);
    await rejects(
      manager.receiveReturn(sale.id, {
        abnormal: false,
        items: [...receive.items.slice(0, 1), { skuId: large.skuId, resalableQuantity: 2 }],
      }),
      400
    );
    const before = await stock(),
      other = await stock(large.skuId);
    assert.equal((await manager.receiveReturn(sale.id, receive)).status, 30);
    await rejects(a.returnLogistics(sale.id, shipping), 409);
    await rejects(a.confirmReceipt(id), 409);
    await manager.refundAfterSale(sale.id, { result: 'FAILED' });
    await jobs.run(new Date(+now + 1));
    assert.equal((await a.order(id)).status, 'PENDING_RECEIPT');
    assert.equal(await stock(), before);
    await manager.refundAfterSale(sale.id);
    await manager.refundAfterSale(sale.id);
    assert.equal(await stock(), before + 1);
    assert.equal(await stock(large.skuId), other);
    await jobs.run(now);
    assert.equal((await a.order(id)).status, 'PENDING_RECEIPT');
    const later = new Date(+now + 1);
    assert.equal((await jobs.run(later)).receipts.changed, 1);
    assert.equal((await a.order(id)).receiptTime, later.toISOString());
    assert.equal((await jobs.run(later)).receipts.changed, 0);
  });

  await t.test('发货后仅退款和收货异常均不回补，申请并发后按锁内状态推进', async () => {
    for (const type of [10, 20]) {
      const id = await paid();
      await manager.shipOrder(id, shipping);
      const previous = await stock();
      const [applied, confirmed] = await Promise.allSettled([
        a.applyAfterSale(claim(id, type)),
        a.confirmReceipt(id),
      ]);
      assert.equal(applied.status, 'fulfilled');
      const sale = applied.value;
      if (confirmed.status === 'rejected') assert.equal(confirmed.reason.status, 409);
      const status = confirmed.status === 'fulfilled' ? 'COMPLETE' : 'PENDING_RECEIPT';
      assert.equal((await a.order(id)).status, status);
      await manager.reviewAfterSale(sale.id, success);
      if (type === 10) {
        const abnormal = await manager.receiveReturn(sale.id, {
          abnormal: true,
          remark: '无法二次销售',
        });
        assert.equal(abnormal.status, 40);
      } else {
        await rejects(manager.receiveReturn(sale.id, { abnormal: true }), 409);
      }
      await manager.refundAfterSale(sale.id);
      assert.equal(await stock(), previous);
      assert.equal((await a.order(id)).status, status);
    }
  });

  await t.test('回补超限回滚、库存修正可重试，巡检超一批且异常单不阻塞其他订单', async () => {
    await manager.addStock(skuId, 60);
    const item = await manager.addGoods({
      title: '限量',
      categoryId: 'mock-c2-coldbrew',
      primaryImage: '/assets/mock/goods-coldbrew.png',
      isPutOnSale: true,
      specs: [],
      skus: [{ skuId: 'max', priceCents: 100, stock: 1, specValues: [] }],
    });
    const id = await paid([{ skuId: 'max', priceCents: 100, quantity: 1 }]);
    const sale = await a.applyAfterSale({ ...claim(id), items: [{ skuId: 'max', quantity: 1 }] });
    await manager.reviewAfterSale(sale.id, success);
    await manager.addStock('max', 2147483647);
    await rejects(manager.refundAfterSale(sale.id), 409);
    assert.equal(await db.refund.count({ where: { afterSaleId: sale.id } }), 0);
    assert.equal((await a.afterSale(sale.id)).status, 20);
    const { id: productId, ...product } = await manager.product(item.id);
    await manager.updateGoods(productId, { ...product, skus: [{ ...product.skus[0], stock: 1 }] });
    await manager.refundAfterSale(sale.id);
    assert.equal(await stock('max'), 2);
    const before = await stock();
    const batch = [];
    for (let i = 0; i < 22; i++) batch.push(await buy());
    const now = new Date();
    await db.order.updateMany({
      where: { id: { in: batch } },
      data: { createdAt: new Date(+now - hour - 10) },
    });
    await setDate(batch[0], { payTime: now });
    const errors = [];
    const logger = t.mock.method(console, 'error', (...args) => errors.push(args));
    try {
      const { timeouts } = await jobs.run(now);
      assert.deepEqual(timeouts, { changed: 21, failed: 1 });
      assert(errors.some((row) => row.includes(batch[0])));
    } finally {
      logger.mock.restore();
    }
    assert.equal(await stock(), before - 1);
    await setDate(batch[0], { payTime: null });
    assert.deepEqual((await jobs.run(now)).timeouts, { changed: 1, failed: 0 });
    assert.equal(await stock(), before);
  });

  await t.test('部分取消保留运费，剩余自提与自动收货并发售后', async () => {
    const before = await stock();
    const id = await paid([{ ...cold, quantity: 2 }]);
    const partial = await a.applyAfterSale(claim(id));
    assert.equal(partial.applyAmountCents, 2990);
    await manager.reviewAfterSale(partial.id, success);
    await rejects(
      manager.refundAfterSale(partial.id, { amountCents: 3990, remark: '含运费' }),
      400
    );
    await manager.refundAfterSale(partial.id);
    assert.equal(await stock(), before - 1);
    const remaining = await manager.shipOrder(id, shipping);
    assert.equal(remaining.goodsList[0].fulfillQuantity, 1);
    assert.equal(remaining.orderSummary.deliveryFeeCents, 1000);
    const pickupId = await paid([{ ...cold, quantity: 2 }], pickup);
    const cancel = await a.applyAfterSale(claim(pickupId));
    await rejects(manager.confirmPickup(pickupId), 409);
    await manager.reviewAfterSale(cancel.id, success);
    await manager.refundAfterSale(cancel.id);
    assert.equal((await manager.confirmPickup(pickupId)).goodsList[0].fulfillQuantity, 1);
    const race = await paid();
    await manager.shipOrder(race, shipping);
    const now = new Date();
    await setDate(race, { shippedTime: new Date(+now - 10 * day - 1) });
    const [sale, scan] = await Promise.all([a.applyAfterSale(claim(race)), jobs.run(now)]);
    const atEnd = await a.order(race);
    assert.equal(atEnd.afterSale.id, sale.id);
    assert.equal(atEnd.status, scan.receipts.changed === 1 ? 'COMPLETE' : 'PENDING_RECEIPT');
    assert.equal(scan.receipts.failed, 0);
    assert.equal((await jobs.run(now)).receipts.changed, 0);
  });

  await t.test('北京时区跨月、周一与补零，分销员逐单分页和部分退款净额', async () => {
    for (const who of [b, manager]) {
      const app = await who.applyDistribution();
      await manager.reviewDistributor(app.id, {
        applicationId: app.applicationId,
        status: 'APPROVED',
      });
    }
    // 2025-04-01 周二，月初恰好跨过北京时间午夜。其余测试单在该历史统计窗口之后。
    const now = new Date('2025-04-01T08:00:00Z');
    const dated = async (source, stamp) => {
      await a.setReferrer(source);
      const id = await paid([{ ...cold, quantity: 2 }]);
      const paidAt = new Date(stamp);
      await db.payment.update({ where: { orderId: id }, data: { paidAt } });
      await setDate(id, { payTime: paidAt, createdAt: new Date(+paidAt - hour) });
      return id;
    };
    const sunday = await dated(bob.id, '2025-03-30T15:59:59Z');
    const monday = await dated(bob.id, '2025-03-30T16:00:00Z');
    const tuesday = await dated(admin.id, '2025-03-31T16:00:00Z');
    const voided = await dated(admin.id, '2025-03-31T16:01:00Z');
    const canceled = await a.applyAfterSale(claim(voided, 20, 2));
    await manager.reviewAfterSale(canceled.id, success);
    await manager.refundAfterSale(canceled.id);
    const partial = await a.applyAfterSale(claim(tuesday));
    await manager.reviewAfterSale(partial.id, success);
    await manager.refundAfterSale(partial.id);
    await manager.shipOrder(monday, shipping);
    await manager.shipOrder(sunday, shipping);
    await a.confirmReceipt(sunday);
    const report = await service(ReportsService).overview(now);
    assert.deepEqual(report.summary.day, {
      orderCount: 1,
      salesAmountCents: 6980,
      refundedAmountCents: 2990,
      netAmountCents: 3990,
    });
    assert.deepEqual(report.summary.month, report.summary.day);
    assert.equal(report.summary.week.orderCount, 2);
    assert.equal(report.summary.week.netAmountCents, 10970);
    assert.equal(report.dayRows.length, 30);
    assert.equal(report.monthRows.length, 12);
    assert.deepEqual(
      report.dayRows.slice(0, 4).map((r) => r.orderCount),
      [1, 1, 1, 0]
    );
    assert.equal(report.monthRows[1].label, '2025-03');
    assert.equal(report.monthRows[1].salesAmountCents, 13960);
    assert.equal(report.monthRows.at(-1).label, '2024-05');
    const first = await manager.distributorOrders(bob.id, { pageSize: 1 });
    assert.equal(first.total, 2);
    assert.equal(first.items[0].orderId, monday);
    assert.equal(
      (await manager.distributorOrders(bob.id, { pageSize: 1, page: 2 })).items[0].orderId,
      sunday
    );
    const page = await manager.distributorOrders(admin.id);
    assert.equal(page.total, 1);
    assert.equal(page.items[0].orderId, tuesday);
    assert.equal(page.items[0].afterSale.refundedAmountCents, 2990);
    const live = await manager.reportOverview();
    assert.equal(live.dayRows.length, 30);
    const orders = await db.order.findMany({
      where: {
        status: { in: ['PENDING_RECEIPT', 'PENDING_DELIVERY', 'COMPLETE'] },
        deletedAt: null,
        payTime: { not: null },
      },
      include: { afterSale: true },
    });
    const localDay = orders.filter((order) =>
      new Date(+order.payTime + 8 * hour).toISOString().startsWith(live.dayRows[0].label)
    );
    assert.equal(live.summary.day.orderCount, localDay.length);
    assert.equal(
      live.summary.day.netAmountCents,
      localDay.reduce(
        (sum, row) => sum + row.totalPayAmountCents - (row.afterSale?.refundedAmountCents || 0),
        0
      )
    );
  });

  await t.test('重启后保留订单、退款与库存', async () => {
    const last = await a.orders({ status: 'CANCELED_PAYMENT' });
    const before = await stock();
    const next = client(await restart());
    await next.login('buyer-a');
    assert.deepEqual(await next.orders({ status: 'CANCELED_PAYMENT' }), last);
    assert.equal((await next.afterSale(last.items[0].afterSale.id)).status, 50);
    assert.equal(await stock(), before);
  });

  process.env.NODE_ENV = 'production';
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const prod = await restart();
  await t.test('正式环境移除模拟资金入口', async () => {
    const docs = await (await fetch(prod + '/docs-json')).json();
    for (const path of ['orders/{id}/mock-pay', 'admin/after-sales/{id}/mock-refund']) {
      assert(!docs.paths['/api/v1/' + path]);
      assert.equal(
        (await fetch(prod + '/api/v1/' + path.replace('{id}', 'test'), { method: 'POST' })).status,
        404
      );
    }
    assert(docs.paths['/api/v1/orders/{id}/payment']);
  });

  await t.test('正式环境缺码拒绝建单，补码后原请求可重试且只扣一次库存', async () => {
    const orders = service(OrdersService);
    const body = { ...pickup, items: [cold], submissionId: 'prod-transfer' };
    const before = await stock();
    const count = await db.order.count();
    await assert.rejects(orders.create(alice.id, body), {
      status: 409,
      message: '商家尚未配置收款码，请联系商家',
    });
    assert.equal(await db.order.count(), count);
    assert.equal(await stock(), before);
    const code = join(process.env.UPLOAD_DIR, 'transfer.png');
    writeFileSync(code, png);
    const created = await orders.create(alice.id, body);
    assert(await db.manualTransfer.findUnique({ where: { orderId: created.orderId } }));
    renameSync(code, code + '.disabled');
    assert.deepEqual(await orders.create(alice.id, body), created);
    assert.equal(await stock(), before - 1);
  });
});
