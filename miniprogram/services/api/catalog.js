'use strict';

const yuan = (cents) => cents / 100;
const tags = (list) => list.map((title) => ({ title }));

function mapAssets(value, imageUrl) {
  if (typeof value === 'string') {
    return imageUrl(value);
  }
  if (Array.isArray(value)) return value.map((item) => mapAssets(item, imageUrl));
  if (value && typeof value === 'object') {
    const mapped = {};
    for (const key of Object.keys(value)) mapped[key] = mapAssets(value[key], imageUrl);
    return mapped;
  }
  return value;
}

function adaptSku(sku, asset) {
  if (!sku) return null;
  return {
    skuId: sku.skuId,
    price: yuan(sku.priceCents),
    stock: sku.stock,
    specValues: asset(sku.specValues),
  };
}

function createConsumer(origin, imageUrl) {
  const resolve =
    imageUrl ||
    ((path) =>
      /^\/(assets\/mock|uploads)\//.test(path) ? origin.replace(/\/$/, '') + path : path);
  const asset = (value) => mapAssets(value, resolve);
  const skuPrice = (g) => yuan(g.defaultSku ? g.defaultSku.priceCents : g.minSalePriceCents);
  const skuImage = (g) => asset(g.defaultSku?.image || g.primaryImage);
  const hasStock = (g) => Boolean(g.defaultSku?.stock || g.spuStockQuantity);
  return {
    home(data) {
      return {
        swiper: data.swiper.map((item) => ({
          image: asset(item.image || item.imageUrl || ''),
          spuId: item.spuId || item.skuId || '',
          linkType: item.linkType || 'spu',
          poi: item.poi ?? null,
        })),
        tabList: data.tabList.map(({ text, spuIds }) => ({ text, spuIds })),
        searchPlaceholder: data.searchPlaceholder,
      };
    },
    categories(data) {
      return data.map((first) => ({
        groupId: first.id,
        name: first.name,
        thumbnail: asset(first.thumbnail),
        children: [
          {
            groupId: `${first.id}_sub`,
            name: first.name,
            children: first.children.map((second) => ({
              groupId: second.id,
              name: second.name,
              thumbnail: asset(second.thumbnail),
            })),
          },
        ],
      }));
    },
    recommendations(page) {
      return {
        nextList: page.items.map((goods) => ({
          spuId: goods.id,
          spuCode: goods.spuCode,
          title: goods.title,
          primaryImage: skuImage(goods),
          minSalePrice: skuPrice(goods),
          minLinePrice: yuan(goods.maxLinePriceCents),
          spuTagList: tags(goods.tags),
          defaultSku: adaptSku(goods.defaultSku, asset),
          hasStock: hasStock(goods),
        })),
        isLastPage: page.page * page.pageSize >= page.total,
      };
    },
    goods(page) {
      return {
        spuList: page.items.map((goods) => ({
          spuId: goods.id,
          spuCode: goods.spuCode,
          thumb: skuImage(goods),
          title: goods.title,
          price: skuPrice(goods),
          originPrice: yuan(goods.maxLinePriceCents),
          tags: goods.tags,
          desc: '',
          defaultSku: adaptSku(goods.defaultSku, asset),
          hasStock: hasStock(goods),
        })),
        totalCount: page.total,
      };
    },
    detail(data) {
      const skus = data.skus;
      return {
        spuId: data.id,
        spuCode: data.spuCode,
        title: data.title,
        primaryImage: asset(data.primaryImage),
        images: asset(data.images),
        desc: asset(data.desc),
        minSalePrice: yuan(data.minSalePriceCents),
        maxSalePrice: skus.length
          ? yuan(Math.max(...skus.map((s) => s.priceCents)))
          : yuan(data.minSalePriceCents),
        maxLinePrice: yuan(data.maxLinePriceCents),
        soldNum: data.soldNum,
        spuStockQuantity: data.spuStockQuantity,
        isPutOnSale: data.isPutOnSale ? 1 : 0,
        available: 1,
        spuTagList: tags(data.tags),
        specList: data.specs.map((spec) => ({
          specId: spec.specId,
          title: spec.title,
          specValueList: spec.values.map((v) => ({
            specValueId: v.valueId || v.specValueId,
            specValue: v.value,
          })),
        })),
        skuList: skus.map((sku) => ({
          skuId: sku.skuId,
          skuImage: asset(sku.image || data.primaryImage),
          price: yuan(sku.priceCents),
          specInfo: sku.specValues.map((item) => {
            const spec = data.specs.find((entry) => entry.specId === item.specId);
            const specValueId = item.specValueId || item.valueId;
            const found = spec?.values.find((v) => (v.valueId || v.specValueId) === specValueId);
            return {
              specId: item.specId,
              specValueId,
              specTitle: spec?.title || '',
              specValue: found?.value || '',
            };
          }),
          stockInfo: { stockQuantity: sku.stock },
        })),
        limitInfo: [],
      };
    },
    comments(page) {
      const commentList = page.items.map((item) => ({
        spuId: item.spuId,
        skuId: item.skuId || null,
        specs: item.specs || null,
        commentContent: item.commentContent,
        commentScore: item.commentScore,
        ...('serviceScore' in item && { serviceScore: item.serviceScore }),
        ...('logisticsScore' in item && { logisticsScore: item.logisticsScore }),
        userName: item.userName,
        userHeadUrl: asset(item.userHeadUrl),
        commentResources: asset(item.commentResources),
        isAnonymity: item.isAnonymity,
        commentTime: Date.parse(item.createdAt),
        isAutoComment: item.isAutoComment,
        sellerReply: item.sellerReply,
        goods: asset(item.goods),
        commentId: item.id,
      }));
      const first = commentList[0];
      return {
        commentList,
        total: page.total,
        homePageComments: first ? [{ ...first, specInfo: first.goods.specInfo ?? null }] : [],
      };
    },
    summary(data) {
      return {
        commentCount: String(data.commentCount),
        goodCount: String(data.goodCount),
        middleCount: String(data.middleCount),
        badCount: String(data.badCount),
        hasImageCount: String(data.hasImageCount),
        uidCount: String(data.uidCount),
        goodRate: Number(data.goodRate.toFixed(1)),
      };
    },
    stores(data) {
      return data.map((store) => ({
        _id: store.id,
        name: store.name,
        address: store.geoLoc?.address || store.address,
        phone: store.phone,
        businessHours: store.businessHours,
        status: store.status,
        geoLoc: asset(store.geoLoc),
      }));
    },
  };
}

module.exports = { createConsumer };
