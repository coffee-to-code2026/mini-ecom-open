import { demo, shop } from '../../../services/platform';
import { listView } from '../../../services/order/view';

export async function fetchStockList({
  page = 1,
  pageSize = 20,
  keyword = '',
  category1Id = '',
  category2Id = '',
}) {
  const query = { page, pageSize, keyword, category1Id, category2Id };
  if (demo) return demo.admin('Stock', 'list', query);
  const result = await (await shop()).stock(query);
  return listView(result, (row) => ({
    ...row,
    _id: row.id,
    skuList: row.skus.map((sku) => ({
      ...sku,
      specText: sku.specInfo.map((v) => v.specValue).join(' / ') || '默认规格',
    })),
  }));
}

export async function addSkuStock({ skuId, amount }) {
  if (demo) return demo.admin('Stock', 'addStock', { skuId, amount });
  return (await shop()).addStock(skuId, amount);
}
