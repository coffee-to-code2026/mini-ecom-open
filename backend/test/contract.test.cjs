'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createConsumer } = require('./consumer.cjs');
const ORIGIN = 'https://api.test';
const consumer = createConsumer(ORIGIN);
const img = (name) => `${ORIGIN}/assets/mock/${name}`;

const goods = {
  id: 'spu-1',
  spuCode: 'CODE-1',
  title: '商品',
  primaryImage: '/assets/mock/primary.png',
  minSalePriceCents: 2990,
  maxLinePriceCents: 3990,
  spuStockQuantity: 5,
  tags: ['新品'],
  defaultSku: {
    skuId: 'sku-1',
    image: '/assets/mock/sku.png',
    priceCents: 2590,
    stock: 2,
    specValues: [{ specId: 'spec', specValueId: 'v1', specTitle: '杯型', specValue: '中杯' }],
  },
};

test('home 与 categories', () => {
  assert.deepEqual(
    consumer.home({
      searchPlaceholder: '搜索',
      swiper: [
        {
          image: '/assets/mock/a.png',
          spuId: 'spu-1',
          imageUrl: '/assets/mock/old.png',
          skuId: 'old',
        },
        { image: 'https://cdn.test/b.png', spuId: 'spu-2', linkType: 'poi', poi: { id: 'p1' } },
        { imageUrl: '/assets/mock/c.png', skuId: 'spu-3' },
      ],
      tabList: [
        { text: 'A', spuIds: ['spu-1'] },
        { text: 'B', spuIds: ['spu-2'] },
      ],
    }),
    {
      swiper: [
        { image: img('a.png'), spuId: 'spu-1', linkType: 'spu', poi: null },
        { image: 'https://cdn.test/b.png', spuId: 'spu-2', linkType: 'poi', poi: { id: 'p1' } },
        { image: img('c.png'), spuId: 'spu-3', linkType: 'spu', poi: null },
      ],
      tabList: [
        { text: 'A', spuIds: ['spu-1'] },
        { text: 'B', spuIds: ['spu-2'] },
      ],
      searchPlaceholder: '搜索',
    }
  );
  assert.deepEqual(
    consumer.categories([
      {
        id: 'c1',
        name: '咖啡',
        thumbnail: '/assets/mock/c1.png',
        children: [{ id: 'c2', name: '冷萃', thumbnail: '/assets/mock/c2.png' }],
      },
      { id: 'c3', name: '轻食', thumbnail: '/assets/mock/c3.png', children: [] },
    ]),
    [
      {
        groupId: 'c1',
        name: '咖啡',
        thumbnail: img('c1.png'),
        children: [
          {
            groupId: 'c1_sub',
            name: '咖啡',
            children: [{ groupId: 'c2', name: '冷萃', thumbnail: img('c2.png') }],
          },
        ],
      },
      {
        groupId: 'c3',
        name: '轻食',
        thumbnail: img('c3.png'),
        children: [{ groupId: 'c3_sub', name: '轻食', children: [] }],
      },
    ]
  );
});

test('recommendations 与 goods', () => {
  const second = {
    ...goods,
    id: 'spu-2',
    spuCode: 'CODE-2',
    defaultSku: null,
    spuStockQuantity: 0,
  };
  const page = { items: [goods, second], total: 5, page: 2, pageSize: 2 };
  const rec = consumer.recommendations(page);
  assert.equal(rec.isLastPage, false);
  assert.deepEqual(rec.nextList, [
    {
      spuId: 'spu-1',
      spuCode: 'CODE-1',
      title: '商品',
      primaryImage: img('sku.png'),
      minSalePrice: 25.9,
      minLinePrice: 39.9,
      spuTagList: [{ title: '新品' }],
      defaultSku: {
        skuId: 'sku-1',
        price: 25.9,
        stock: 2,
        specValues: [{ specId: 'spec', specValueId: 'v1', specTitle: '杯型', specValue: '中杯' }],
      },
      hasStock: true,
    },
    {
      spuId: 'spu-2',
      spuCode: 'CODE-2',
      title: '商品',
      primaryImage: img('primary.png'),
      minSalePrice: 29.9,
      minLinePrice: 39.9,
      spuTagList: [{ title: '新品' }],
      defaultSku: null,
      hasStock: false,
    },
  ]);
  assert.equal(consumer.recommendations({ ...page, items: [], page: 3 }).isLastPage, true);
  assert.deepEqual(consumer.goods({ items: [goods], total: 6 }), {
    spuList: [
      {
        spuId: 'spu-1',
        spuCode: 'CODE-1',
        thumb: img('sku.png'),
        title: '商品',
        price: 25.9,
        originPrice: 39.9,
        tags: ['新品'],
        desc: '',
        defaultSku: {
          skuId: 'sku-1',
          price: 25.9,
          stock: 2,
          specValues: [{ specId: 'spec', specValueId: 'v1', specTitle: '杯型', specValue: '中杯' }],
        },
        hasStock: true,
      },
    ],
    totalCount: 6,
  });
});

test('detail 映射规格、SKU 与详情资源', () => {
  const detail = {
    ...goods,
    images: ['/assets/mock/detail.png', 'https://cdn.test/abs.png'],
    desc: ['/assets/mock/desc.png', '说明文字'],
    soldNum: 10,
    isPutOnSale: true,
    specs: [
      { specId: 'spec-color', title: '颜色', values: [{ valueId: 'red', value: '红' }] },
      { specId: 'spec-size', title: '尺寸', values: [{ valueId: 'm', value: '中' }] },
    ],
    skus: [
      {
        skuId: 'sku-1',
        image: '/assets/mock/sku.png',
        priceCents: 2590,
        stock: 2,
        specValues: [
          { specId: 'spec-color', specValueId: 'red' },
          { specId: 'spec-size', valueId: 'm' },
        ],
      },
      {
        skuId: 'sku-2',
        image: '',
        priceCents: 3990,
        stock: 0,
        specValues: [{ specId: 'missing', specValueId: 'x' }],
      },
    ],
  };
  const d = consumer.detail(detail);
  assert.deepEqual(
    {
      spuId: d.spuId,
      spuCode: d.spuCode,
      primaryImage: d.primaryImage,
      images: d.images,
      desc: d.desc,
      minSalePrice: d.minSalePrice,
      maxSalePrice: d.maxSalePrice,
      maxLinePrice: d.maxLinePrice,
      soldNum: d.soldNum,
      spuStockQuantity: d.spuStockQuantity,
      isPutOnSale: d.isPutOnSale,
      available: d.available,
      spuTagList: d.spuTagList,
      limitInfo: d.limitInfo,
    },
    {
      spuId: 'spu-1',
      spuCode: 'CODE-1',
      primaryImage: img('primary.png'),
      images: [img('detail.png'), 'https://cdn.test/abs.png'],
      desc: [img('desc.png'), '说明文字'],
      minSalePrice: 29.9,
      maxSalePrice: 39.9,
      maxLinePrice: 39.9,
      soldNum: 10,
      spuStockQuantity: 5,
      isPutOnSale: 1,
      available: 1,
      spuTagList: [{ title: '新品' }],
      limitInfo: [],
    }
  );
  assert.deepEqual(d.specList, [
    {
      specId: 'spec-color',
      title: '颜色',
      specValueList: [{ specValueId: 'red', specValue: '红' }],
    },
    { specId: 'spec-size', title: '尺寸', specValueList: [{ specValueId: 'm', specValue: '中' }] },
  ]);
  assert.deepEqual(d.skuList, [
    {
      skuId: 'sku-1',
      skuImage: img('sku.png'),
      price: 25.9,
      specInfo: [
        { specId: 'spec-color', specValueId: 'red', specTitle: '颜色', specValue: '红' },
        { specId: 'spec-size', specValueId: 'm', specTitle: '尺寸', specValue: '中' },
      ],
      stockInfo: { stockQuantity: 2 },
    },
    {
      skuId: 'sku-2',
      skuImage: img('primary.png'),
      price: 39.9,
      specInfo: [{ specId: 'missing', specValueId: 'x', specTitle: '', specValue: '' }],
      stockInfo: { stockQuantity: 0 },
    },
  ]);
});

test('comments 映射时间、资源与首页最新评论', () => {
  const comment = {
    id: 'c-1',
    spuId: 'spu-1',
    skuId: 'sku-1',
    specs: '红 / 中',
    commentContent: '很好',
    commentScore: 5,
    userName: '测试用户',
    userHeadUrl: '/assets/mock/avatar.png',
    commentResources: [
      { type: 'image', src: '/assets/mock/review.png', coverSrc: '/assets/mock/review.png' },
    ],
    isAnonymity: false,
    isAutoComment: false,
    sellerReply: '谢谢',
    goods: {
      title: '商品',
      thumb: '/assets/mock/goods.png',
      specInfo: [{ specTitle: '颜色', specValue: '红', image: '/assets/mock/spec.png' }],
    },
    createdAt: '2026-12-17T08:00:00.000Z',
  };
  const mappedGoods = {
    title: '商品',
    thumb: img('goods.png'),
    specInfo: [{ specTitle: '颜色', specValue: '红', image: img('spec.png') }],
  };
  const result = consumer.comments({ items: [comment], total: 1, page: 1, pageSize: 10 });
  assert.deepEqual(result.commentList, [
    {
      spuId: 'spu-1',
      skuId: 'sku-1',
      specs: '红 / 中',
      commentContent: '很好',
      commentScore: 5,
      userName: '测试用户',
      userHeadUrl: img('avatar.png'),
      commentResources: [{ type: 'image', src: img('review.png'), coverSrc: img('review.png') }],
      isAnonymity: false,
      commentTime: Date.parse(comment.createdAt),
      isAutoComment: false,
      sellerReply: '谢谢',
      goods: mappedGoods,
      commentId: 'c-1',
    },
  ]);
  assert.equal(typeof result.commentList[0].commentTime, 'number');
  assert.equal(result.total, 1);
  assert.deepEqual(
    {
      length: result.homePageComments.length,
      id: result.homePageComments[0].commentId,
      specInfo: result.homePageComments[0].specInfo,
    },
    { length: 1, id: 'c-1', specInfo: mappedGoods.specInfo }
  );
  assert.deepEqual(
    consumer.comments({ items: [], total: 0, page: 1, pageSize: 10 }).homePageComments,
    []
  );
});

test('summary 与 stores', () => {
  assert.deepEqual(
    consumer.summary({
      commentCount: 4,
      goodCount: 3,
      middleCount: 1,
      badCount: 0,
      hasImageCount: 2,
      uidCount: 0,
      goodRate: 87.456,
    }),
    {
      commentCount: '4',
      goodCount: '3',
      middleCount: '1',
      badCount: '0',
      hasImageCount: '2',
      uidCount: '0',
      goodRate: 87.5,
    }
  );
  assert.deepEqual(
    consumer.stores([
      {
        id: 's1',
        name: '一',
        address: '旧地址',
        geoLoc: { address: '定位地址' },
        phone: '1',
        businessHours: '9-18',
        status: 1,
      },
      {
        id: 's2',
        name: '二',
        address: '备用地址',
        geoLoc: null,
        phone: '2',
        businessHours: '10-19',
        status: 1,
      },
    ]),
    [
      {
        _id: 's1',
        name: '一',
        address: '定位地址',
        phone: '1',
        businessHours: '9-18',
        status: 1,
        geoLoc: { address: '定位地址' },
      },
      {
        _id: 's2',
        name: '二',
        address: '备用地址',
        phone: '2',
        businessHours: '10-19',
        status: 1,
        geoLoc: null,
      },
    ]
  );
});
