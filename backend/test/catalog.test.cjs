const { test } = require('node:test');
const assert = require('node:assert/strict');
const { testDatabase } = require('./database.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { seed } = require('../dist/seed');
const { createConsumer } = require('./consumer.cjs');

const source = path.resolve(__dirname, '../../data/demo');
const models = [
  'category1',
  'category2',
  'goodsSpu',
  'goodsSpec',
  'goodsSku',
  'comment',
  'homeConfig',
  'store',
];
const cold = 'mock-spu-coldbrew';
const beans = 'mock-spu-beans';

test('独立 PostgreSQL 商品目录', async (t) => {
  const { db, origin } = await testDatabase(t);
  const counts = () => Promise.all(models.map((model) => db[model].count()));
  const consumer = createConsumer(origin);
  async function get(route, status = 200) {
    const response = await fetch(origin + '/api/v1/' + route);
    const data = await response.json();
    assert.equal(response.status, status, route + ' ' + JSON.stringify(data).slice(0, 200));
    assert(!JSON.stringify(data).includes('cloud://'));
    if (status >= 400) assert(data.code && data.message && data.requestId);
    return data;
  }

  await t.test('空库与坏引用，整批回滚并标出来源', async (scenario) => {
    await get('home', 404);
    assert.equal((await get('goods')).total, 0);
    const tempRoot = path.resolve(__dirname, '../../.local/tmp');
    fs.mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
    const folder = fs.mkdtempSync(path.join(tempRoot, 'catalog-'));
    const fixtures = fs.readdirSync(source).filter((name) => name.endsWith('.mock.json'));
    scenario.after(() => {
      for (const file of fixtures) fs.rmSync(path.join(folder, file), { force: true });
      fs.rmdirSync(folder);
    });
    for (const file of fixtures) {
      const rows = JSON.parse(fs.readFileSync(path.join(source, file), 'utf8'));
      if (file === 'goods_sku.mock.json') rows[0].spuId = { _id: 'missing-spu' };
      fs.writeFileSync(path.join(folder, file), JSON.stringify(rows), { flag: 'wx' });
    }
    await assert.rejects(seed(db, folder), /goods_sku[.]mock[.]json 第 1 条记录.*missing-spu/);
    assert.deepEqual(
      await counts(),
      models.map(() => 0)
    );

    // 引用检查在写入前完成。再让数据库在第二张表命中唯一键冲突，验证实际事务回滚。
    fs.copyFileSync(
      path.join(source, 'goods_sku.mock.json'),
      path.join(folder, 'goods_sku.mock.json')
    );
    const categories = JSON.parse(
      fs.readFileSync(path.join(source, 'category2.mock.json'), 'utf8')
    );
    categories[1].category2Id = categories[0].category2Id;
    fs.writeFileSync(path.join(folder, 'category2.mock.json'), JSON.stringify(categories));
    await assert.rejects(seed(db, folder), /category2[.]mock[.]json 第 2 条记录/);
    assert.deepEqual(
      await counts(),
      models.map(() => 0)
    );

    fs.copyFileSync(
      path.join(source, 'category2.mock.json'),
      path.join(folder, 'category2.mock.json')
    );
    const homeFile = path.join(folder, 'home_config.mock.json');
    const rows = JSON.parse(fs.readFileSync(homeFile, 'utf8'));
    const imageUrl = rows[0].swiper[0].image;
    rows[0].swiper[0] = { imageUrl, skuId: 'missing-sku', linkType: 'spu' };
    fs.writeFileSync(homeFile, JSON.stringify(rows));
    await assert.rejects(seed(db, folder), /home_config[.]mock[.]json 第 1 条记录.*missing-sku/);
    rows[0].swiper[0].skuId = 'MOCK-SKU-CB-2';
    fs.writeFileSync(homeFile, JSON.stringify(rows));
    await Promise.all([seed(db, folder), seed(db, folder)]);
    const [slide] = consumer.home(await get('home')).swiper;
    assert.equal(slide.spuId, cold);
    assert.equal(slide.image, origin + '/assets/mock/banner-coffee.png');
  });

  await t.test('样本、推荐顺序、详情及消费端字段', async () => {
    assert.deepEqual(await counts(), [2, 4, 4, 4, 8, 3, 1, 2]);
    const home = consumer.home(await get('home'));
    assert.equal(home.swiper.length, 2);
    assert.equal(home.tabList.length, 3);
    assert.equal((await fetch(home.swiper[0].image)).status, 200);
    const list = await get('goods?ids=' + home.tabList[0].spuIds.join(','));
    assert.deepEqual(
      list.items.map((item) => item.id),
      [cold, beans]
    );
    const recommendation = consumer.recommendations(list).nextList[0];
    assert.equal(recommendation.minSalePrice, 29.9);
    const coldSpecs = [
      {
        specId: 'MOCK-SPEC-CB',
        specValueId: 'MOCK-VAL-CB-2',
        specTitle: '规格',
        specValue: '双瓶装',
      },
    ];
    assert.deepEqual(recommendation.defaultSku.specValues, coldSpecs);
    const search = consumer.goods(await get('goods?keyword=冷萃'));
    assert.deepEqual(search.spuList[0].defaultSku.specValues, coldSpecs);
    assert.equal(consumer.categories(await get('categories')).length, 2);
    const row = await get('goods/' + cold);
    assert.equal(row.defaultSku.skuId, 'MOCK-SKU-CB-2');
    assert.equal(row.defaultSku.priceCents, 2990);
    assert.equal(row.defaultSku.stock, 18);
    assert.deepEqual(row.defaultSku.specValues, coldSpecs);
    assert.equal(row.spuStockQuantity, 58);
    assert.equal(consumer.detail(row).skuList[0].specInfo[0].specValue, '双瓶装');
    const stores = consumer.stores(await get('stores'));
    assert.equal(stores.length, 2);
    assert.equal(stores[0]._id, 'demo-store-0');
    await db.store.update({ where: { id: stores[1]._id }, data: { status: 0 } });
    await db.store.update({
      where: { id: stores[0]._id },
      data: { geoLoc: { address: '新地址' } },
    });
    assert.deepEqual(
      (await get('stores')).map((s) => s.address),
      ['新地址']
    );
  });

  await t.test('闭区间、关键词、分页和错误响应', async () => {
    const result = await get(
      'goods?categoryId=mock-c2-coldbrew&keyword=冷萃&minPriceCents=2990&maxPriceCents=2990'
    );
    assert.deepEqual(
      consumer.goods(result).spuList.map((item) => item.spuId),
      [cold]
    );
    assert.equal((await get('goods?keyword=%25')).total, 0);
    assert.equal((await get('goods?sort=priceDesc')).items[0].minSalePriceCents, 6990);
    assert.deepEqual(await get('goods?page=5&pageSize=1'), {
      items: [],
      total: 4,
      page: 5,
      pageSize: 1,
    });
    await get('goods/missing', 404);
    for (const query of ['page=0', 'pageSize=101', 'sort=bad', 'minPriceCents=-1']) {
      await get('goods?' + query, 400);
    }
    await get('goods/' + cold + '/comments?queryType=unknown', 400);
  });

  await t.test('重复初始化保留修改、同价稳定分页、缺省 SKU 和空推荐页', async () => {
    const update = (data) => db.goodsSpu.update({ where: { id: cold }, data });
    await update({ title: 'Cold Brew', minSalePriceCents: 4590 });
    await seed(db);
    assert.deepEqual(await counts(), [2, 4, 4, 4, 8, 3, 1, 2]);
    assert.equal((await get('goods?keyword=cold')).items[0].title, 'Cold Brew');
    const query = 'goods?sort=priceAsc&minPriceCents=4590&pageSize=1&page=';
    assert.equal((await get(query + '1')).items[0].id, beans);
    assert.equal((await get(query + '2')).items[0].id, cold);
    await db.goodsSku.updateMany({ where: { spuId: cold }, data: { isDefault: false } });
    assert.equal((await get('goods/' + cold)).defaultSku.priceCents, 2990);
    await db.goodsSku.update({ where: { skuId: 'MOCK-SKU-CB-2' }, data: { stock: 0 } });
    const fallback = (await get('goods/' + cold)).defaultSku;
    assert.equal(fallback.priceCents, 6990);
    assert.equal(fallback.specValues[0].specValue, '六瓶装');
    const ids = 'goods?ids=' + cold + ',' + beans;
    for (const change of [{ spuStockQuantity: 0 }, { spuStockQuantity: 40, isPutOnSale: false }]) {
      await update(change);
      const first = consumer.recommendations(await get(ids + '&pageSize=1'));
      assert.deepEqual(first, { nextList: [], isLastPage: false });
      assert.deepEqual(
        (await get(ids)).items.map((g) => g.id),
        [beans]
      );
    }
  });

  await t.test('评价快照、跨页汇总、纯视频和混合资源', async () => {
    const samples = JSON.parse(fs.readFileSync(path.join(source, 'comments.mock.json'), 'utf8'));
    for (const sample of samples) {
      const [item] = consumer.comments(
        await get('goods/' + sample.spuId + '/comments')
      ).commentList;
      assert.equal(item.commentTime, sample.createdAt);
      assert.equal(item.isAnonymity, false);
      assert.equal(item.userName, sample.userName);
      assert.equal(item.sellerReply, sample.sellerReply);
      assert.equal(item.commentResources.length, sample.commentResources.length);
      assert.equal((await fetch(item.userHeadUrl)).status, 200);
    }
    const route = 'goods/' + beans + '/comments';
    const base = await db.comment.findFirstOrThrow({ where: { spuId: beans } });
    const video = { type: 'video' };
    await db.userInfo.create({ data: { id: 'u', tenant: 'local', identity: 'test:comment' } });
    await db.comment.createMany({
      data: [
        {
          ...base,
          id: 'mix',
          createdAt: new Date(base.createdAt.getTime() + 1000),
          commentScore: 2,
          uid: 'u',
          commentResources: [video, { type: 'image' }],
        },
        {
          ...base,
          id: 'video',
          createdAt: new Date(base.createdAt.getTime() + 2000),
          commentScore: 3,
          uid: 'u',
          commentResources: [video],
        },
      ],
    });
    const images = await get(route + '?queryType=image&pageSize=1');
    assert.equal(images.total, 1);
    assert.equal(images.items[0].id, 'mix');
    assert.equal((await get(route + '?queryType=bad')).total, 1);
    const latest = await get(route + '?pageSize=1');
    assert.equal(latest.total, 3);
    assert.equal(consumer.comments(latest).homePageComments[0].commentId, 'video');
    assert.equal((await get(route + '?pageSize=1&page=2')).items[0].id, 'mix');
    assert.deepEqual(consumer.summary(await get(route + '/summary')), {
      commentCount: '3',
      goodCount: '1',
      middleCount: '1',
      badCount: '1',
      hasImageCount: '1',
      uidCount: '1',
      goodRate: 33.3,
    });
    assert.equal((await get('goods/mock-spu-gift/comments/summary')).goodRate, 0);
  });

  await t.test('23 条好评占 80 条时，28.75% 四舍五入为 28.8%', async () => {
    const base = await db.comment.findFirstOrThrow({ where: { spuId: cold } });
    const data = Array.from({ length: 79 }, (_, index) => ({
      ...base,
      id: 'round-' + index,
      commentScore: index < 22 ? 5 : 3,
    }));
    await db.comment.createMany({ data });
    const summary = await get('goods/' + cold + '/comments/summary');
    assert.equal(summary.commentCount, 80);
    assert.equal(summary.goodCount, 23);
    assert.equal(summary.goodRate, 28.8);
  });
});
