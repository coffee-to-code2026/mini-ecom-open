const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { testDatabase } = require('./database.cjs');
const { seed } = require('../dist/seed');
const { client, rejects } = require('./client.cjs');

const cold = 'mock-spu-coldbrew';
const skuId = 'MOCK-SKU-CB-2';
const png = readFileSync('../miniprogram/assets/mock/banner-coffee.png');
const address = {
  name: '甲',
  phone: '13000000000',
  provinceName: '浙江省',
  cityName: '杭州市',
  districtName: '西湖区',
  detailAddress: '一号',
  isDefault: true,
};

async function api(origin, path, status = 200, body) {
  const response = await fetch(
    origin + '/api/v1/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}
  );
  assert.equal(response.status, status, path);
  return response.json();
}

test('本地商城买家与店长', async (t) => {
  const { db, origin, restart } = await testDatabase(t);
  await seed(db);
  const a = client(origin),
    b = client(origin),
    admin = client(origin);
  const [alice, bob, manager] = await Promise.all([
    a.login('buyer-a'),
    b.login('buyer-b'),
    admin.login('manager'),
  ]);
  assert.notEqual(alice.id, bob.id);
  assert.equal(manager.role, 'admin');

  await t.test('会话、用户白名单、分销资格与管理员权限', async () => {
    await api(origin, 'users/me', 401);
    await api(origin, 'auth/wechat', 503, { code: 'test' });
    await api(origin, 'auth/dev-login', 400, { account: 'other' });
    await api(origin, 'auth/dev-login', 400, { account: 'buyer-a', role: 'admin' });
    assert.equal((await a.login('buyer-a')).id, alice.id);
    await rejects(a.updateProfile({ role: 'admin' }), 400);
    await rejects(a.updateProfile({ userId: bob.id }), 400);
    await rejects(a.updateProfile({ distributorStatus: 'approved' }), 400);
    assert.equal((await a.updateProfile({ nickName: '甲', gender: 2 })).nickName, '甲');
    assert.equal((await b.profile()).nickName, '买家乙');
    await db.userInfo.update({ where: { id: alice.id }, data: { distributorStatus: 'approved' } });
    await rejects(a.goods(), 403);
    await rejects(a.addStock(skuId, 1), 403);
    await db.userInfo.update({ where: { id: manager.id }, data: { role: 'buyer' } });
    await rejects(admin.home(), 403);
    assert.equal((await admin.login('manager')).role, 'buyer');
    await db.userInfo.update({ where: { id: manager.id }, data: { role: 'admin' } });
    assert.equal((await admin.home()).swiper.length, 2);
  });

  await t.test('微信换码通过受控上游验证相同身份、无效码与上游失败', async (scenario) => {
    const localFetch = globalThis.fetch;
    process.env.WECHAT_APP_ID = 'test-app';
    process.env.WECHAT_APP_SECRET = randomBytes(24).toString('hex');
    scenario.after(() => {
      delete process.env.WECHAT_APP_ID;
      delete process.env.WECHAT_APP_SECRET;
    });
    scenario.mock.method(globalThis, 'fetch', (url, options) => {
      if (String(url).startsWith(origin + '/')) return localFetch(url, options);
      assert.equal(url.origin + url.pathname, 'https://api.weixin.qq.com/sns/jscode2session');
      const code = url.searchParams.get('js_code');
      if (code === 'bad') return Response.json({ errcode: 40029 });
      if (code === 'busy') return Response.json({ errcode: -1 });
      return Response.json({ openid: 'one-user', session_key: 'test-only' });
    });
    const first = await api(origin, 'auth/wechat', 201, { code: 'one' });
    const second = await api(origin, 'auth/wechat', 201, { code: 'two' });
    assert.equal(first.user.id, second.user.id);
    assert.equal(first.user.role, 'buyer');
    assert(!('identity' in first.user));
    assert(!('session_key' in first));
    await api(origin, 'auth/wechat', 401, { code: 'bad' });
    await api(origin, 'auth/wechat', 502, { code: 'busy' });
  });

  await t.test('默认地址竞争、跨用户读写隔离和软删除', async () => {
    await rejects(a.addAddress({ ...address, userId: bob.id }), 400);
    const [one, two] = await Promise.all([
      a.addAddress(address),
      a.addAddress({ ...address, name: '乙' }),
    ]);
    assert.equal((await a.addresses()).filter((r) => r.isDefault).length, 1);
    assert.equal((await a.address(one.id)).fullAddress, '浙江省杭州市西湖区一号');
    await a.updateAddress(two.id, { ...address, detailAddress: '二号' });
    assert.equal((await a.addresses())[0].id, two.id);
    const other = await b.addAddress(address);
    await rejects(b.address(one.id), 404);
    await rejects(b.updateAddress(one.id, address), 404);
    await rejects(b.deleteAddress(one.id), 404);
    await rejects(b.setDefault(one.id), 404);
    assert.equal((await b.address(other.id)).isDefault, true);
    await a.setDefault(one.id);
    await a.deleteAddress(one.id);
    await rejects(a.address(one.id), 404);
    assert.equal(
      (await a.addresses()).some((r) => r.isDefault),
      false
    );
    assert.equal((await db.address.findUnique({ where: { id: one.id } })).isValid, false);
  });

  await t.test('同 SKU 并发合并、上限、勾选和切换用户', async () => {
    await rejects(a.addCart(skuId, 0), 400);
    await rejects(a.addCart('missing'), 404);
    await Promise.all([a.addCart(skuId, 2), a.addCart(skuId, 3)]);
    const rows = await a.cart();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, 5);
    assert.equal(rows[0].priceCents, 2990);
    assert.equal(rows[0].specInfo[0].specValue, '双瓶装');
    assert.equal(rows[0].isSelected, true);
    await rejects(a.updateCart(skuId, { priceCents: 1 }), 400);
    await rejects(a.updateCart(skuId, { quantity: 19 }), 409);
    await a.updateCart(skuId, { isSelected: false });
    assert.equal((await a.addCart(skuId)).isSelected, false);
    await a.selectAll(true);
    assert.equal((await a.updateCart(skuId, { quantity: 2 })).isSelected, true);
    assert.deepEqual(await b.cart(), []);
    await rejects(b.updateCart(skuId, { quantity: 1 }), 404);
    await rejects(b.removeCart(skuId), 404);
    await b.addCart(skuId);
    assert.equal((await a.cart())[0].quantity, 2);
    await a.login('buyer-b');
    assert.equal((await a.profile()).id, bob.id);
    assert.equal((await a.cart())[0].quantity, 1);
    assert.equal((await a.addresses())[0].userId, bob.id);
    await a.removeCart(skuId);
    await a.login('buyer-a');
    assert.equal((await a.cart())[0].quantity, 2);
  });

  await t.test('商家编辑、补货竞争、旧版本冲突、关联保护和事务回滚', async () => {
    const { id, ...product } = await admin.product(cold);
    assert.equal(id, cold);
    const sku = product.skus.find((s) => s.skuId === skuId);
    sku.priceCents = 3090;
    sku.stock = 20;
    await admin.updateGoods(id, product);
    const detail = await api(origin, 'goods/' + id);
    assert.equal(detail.minSalePriceCents, 3090);
    assert.equal(detail.spuStockQuantity, 60);
    assert.equal(detail.defaultSku.soldQuantity, 41);
    assert.equal((await a.cart())[0].priceCents, 3090);
    const { id: editedId, ...edited } = await admin.product(id);
    await Promise.all([admin.addStock(skuId, 3), admin.addStock(skuId, 5)]);
    await rejects(admin.updateGoods(editedId, edited), 409);
    const [line] = await a.cart();
    assert.equal(line.stockQuantity, 28);
    const stock = await admin.stock({ category2Id: product.categoryId, keyword: '冷萃' });
    assert.equal(stock.items[0].spuStockQuantity, 68);
    await rejects(admin.addStock(skuId, -1), 400);
    await rejects(admin.addStock(skuId, 2147483647), 409);
    const { id: lockedId, ...locked } = await admin.product(id);
    await rejects(
      admin.updateGoods(lockedId, {
        ...locked,
        title: '不应保存',
        skus: locked.skus.filter((s) => s.skuId !== skuId),
      }),
      409
    );
    assert.equal((await admin.product(id)).title, product.title);
    await rejects(admin.updateGoods(id, { ...locked, skus: [{ ...sku, specValues: [] }] }), 400);
    await rejects(admin.deleteGoods(id), 409);
    await admin.updateGoods(id, { ...locked, isPutOnSale: false });
    assert.equal((await api(origin, 'goods?ids=' + id)).items.length, 0);
    await rejects(a.addCart(skuId), 409);
    assert.equal((await a.cart())[0].valid, false);
    assert.equal((await a.clearInvalid()).count, 1);
    assert.deepEqual(await a.cart(), []);
  });

  let catalogImage;
  await t.test('图片权限、类型、大小、头像归属与有效文件', async () => {
    await rejects(a.upload('catalog', png), 403);
    await rejects(a.upload('avatar', Buffer.from('broken')), 400);
    await rejects(a.upload('avatar', Buffer.alloc(5 * 1024 * 1024 + 1)), 413);
    const boundary = Buffer.alloc(5 * 1024 * 1024);
    png.copy(boundary);
    const exact = await a.upload('avatar', boundary);
    const downloaded = await fetch(origin + exact.url);
    assert.equal((await downloaded.arrayBuffer()).byteLength, boundary.length);
    const avatar = await a.upload('avatar', png);
    assert.equal(avatar.url, '/uploads/' + avatar.key);
    await rejects(b.updateProfile({ avatarUrl: avatar.url }), 403);
    assert.equal((await a.updateProfile({ avatarUrl: avatar.url })).avatarUrl, avatar.url);
    catalogImage = (await admin.upload('catalog', png)).url;
    await rejects(a.updateProfile({ avatarUrl: catalogImage }), 403);
    await rejects(admin.addCategory(1, { name: 'a', thumbnail: avatar.url }), 403);
  });

  await t.test('分类、无规格商品、首页配置与引用冲突', async () => {
    const cat = { name: '分类', thumbnail: catalogImage };
    const first = await admin.addCategory(1, cat);
    const sub = await admin.addCategory(2, { ...cat, parentId: first.id });
    await admin.updateCategory(1, first.id, { ...cat, name: '新分类' });
    await admin.updateCategory(2, sub.id, { ...cat, name: '子类', parentId: first.id });
    assert.equal((await admin.categories(2, first.id))[0].name, '子类');
    await rejects(admin.deleteCategory(1, first.id), 409);
    const product = {
      title: '测试',
      primaryImage: catalogImage,
      images: [catalogImage],
      desc: [],
      categoryId: sub.id,
      specs: [],
      skus: [{ skuId: 'single', priceCents: 3999, stock: 5, specValues: [] }],
      isPutOnSale: true,
    };
    const { id } = await admin.addGoods(product);
    await rejects(admin.addGoods(product), 409);
    await rejects(admin.deleteCategory(2, sub.id), 409);
    assert.equal((await admin.goods({ category1Id: first.id })).total, 1);
    assert.equal((await admin.brief([id]))[0].title, '测试');
    const config = {
      searchPlaceholder: '测试',
      swiper: [
        { image: catalogImage, linkType: 'spu', spuId: id },
        {
          image: catalogImage,
          linkType: 'poi',
          poi: { name: '门店', address: '地址', latitude: 30, longitude: 120 },
        },
      ],
      tabList: [{ text: '新品', spuIds: [id] }],
    };
    await admin.saveHome(config);
    await rejects(
      admin.saveHome({ ...config, tabList: [{ text: '错误', spuIds: ['missing'] }] }),
      409
    );
    const home = await api(origin, 'home');
    assert.deepEqual(home.tabList, config.tabList);
    assert.equal(home.swiper[1].poi.latitude, 30);
    await rejects(admin.deleteGoods(id), 409);
    await admin.saveHome({ ...config, swiper: [] });
    await rejects(admin.deleteGoods(id), 409);
    await admin.saveHome({ ...config, swiper: [], tabList: [] });
    await b.addCart('single');
    await rejects(admin.deleteGoods(id), 409);
    await b.removeCart('single');
    await admin.deleteGoods(id);
    await rejects(admin.product(id), 404);
    await admin.deleteCategory(2, sub.id);
    await admin.deleteCategory(1, first.id);
  });

  await t.test('重启后持久化图片和资料，正式模式移除开发登录', async () => {
    const next = await restart();
    const response = await fetch(next + catalogImage);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
    assert.equal((await client(next).login('buyer-a')).nickName, '甲');
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    const prod = await restart();
    await api(prod, 'auth/dev-login', 404, { account: 'manager' });
    await api(prod, 'auth/wechat', 503, { code: 'test' });
    const openapi = await (await fetch(prod + '/docs-json')).json();
    assert(!openapi.paths['/api/v1/auth/dev-login']);
    assert(openapi.paths['/api/v1/auth/wechat']);
    assert(openapi.paths['/api/v1/admin/goods'].post.security.length);
  });
});
