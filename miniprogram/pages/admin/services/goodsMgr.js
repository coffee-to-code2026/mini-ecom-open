import { api, demo, shop, imagePath } from '../../../services/platform';
import { cents, listView } from '../../../services/order/view';
import { generateId } from '../../../utils/util';

function card(row) {
  return { ...row, _id: row.id, primaryImage: api.imageUrl(row.primaryImage) };
}

export async function fetchGoodsList({ page = 1, pageSize = 20, keyword = '', categoryId = '' }) {
  if (demo) return demo.admin('Goods', 'list', { page, pageSize, keyword, categoryId });
  const result = await (await shop()).goods({ page, pageSize, keyword, category2Id: categoryId });
  return listView(result, (row) => ({ ...card(row), minSalePrice: row.minSalePriceCents / 100 }));
}

export async function fetchGoodsBriefMap(ids = []) {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return {};
  if (demo) return demo.admin('Goods', 'briefList', { ids: unique });
  const rows = await (await shop()).brief(unique);
  const byId = {};
  for (const row of rows) byId[row.id] = card(row);
  return byId;
}

export async function getGoodsDetail(id) {
  if (demo) return demo.admin('Goods', 'detail', { id });
  const row = await (await shop()).product(id);
  const skuList = row.skus.map((sku) => ({
    ...sku,
    price: sku.priceCents / 100,
    image: api.imageUrl(sku.image),
  }));
  return {
    ...card(row),
    images: row.images.map(api.imageUrl),
    desc: row.desc.map(api.imageUrl),
    minSalePrice: Math.min(...skuList.map((sku) => sku.price)),
    maxLinePrice: row.maxLinePriceCents / 100,
    spuStockQuantity: skuList.reduce((sum, sku) => sum + sku.stock, 0),
    specList: row.specs,
    skuList,
  };
}

function productBody(data) {
  const {
    title,
    categoryId,
    images,
    desc,
    tags,
    isPutOnSale,
    primaryImage,
    maxLinePrice,
    specList,
    skuList,
  } = data;
  const specs = specList.map(({ specId, title, values }) => ({
    specId,
    title,
    values: values.map(({ valueId, value }) => ({ valueId, value })),
  }));
  let skus;
  if (specs.length) {
    skus = skuList.map(({ skuId, price, stock, image, isDefault, specValues }) => ({
      skuId,
      priceCents: cents(price),
      stock: Number(stock),
      image: imagePath(image || ''),
      isDefault: Boolean(isDefault),
      specValues: specValues.map(({ specId, specValueId }) => ({ specId, specValueId })),
    }));
  } else {
    skus = [
      {
        skuId: skuList[0]?.skuId || generateId('SKU'),
        priceCents: cents(data.minSalePrice),
        stock: Number(data.spuStockQuantity),
        image: imagePath(skuList[0]?.image || ''),
        isDefault: true,
        specValues: [],
      },
    ];
  }
  return {
    title,
    categoryId,
    primaryImage: imagePath(primaryImage),
    images: images.map(imagePath),
    desc: desc.map(imagePath),
    tags,
    maxLinePriceCents: cents(maxLinePrice || 0),
    isPutOnSale,
    specs,
    skus,
  };
}

export async function createGoods(data) {
  if (demo) return (await demo.admin('Goods', 'create', data)).id;
  return (await (await shop()).addGoods(productBody(data))).id;
}

export async function updateGoods(id, data) {
  if (demo) return demo.admin('Goods', 'update', { id, ...data });
  return (await shop()).updateGoods(id, { ...productBody(data), updatedAt: data.updatedAt });
}

export async function deleteGoods(id) {
  if (demo) return demo.admin('Goods', 'delete', { id });
  return (await shop()).deleteGoods(id);
}
