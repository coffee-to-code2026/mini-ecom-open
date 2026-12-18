import { api } from '../platform';

export const cents = (amount) => Math.round(Number(amount) * 100);
export const yuan = (value) => (value / 100).toFixed(2);

export function summaryView(summary) {
  return {
    totalGoodsCount: summary.totalGoodsCount,
    totalSalePrice: yuan(summary.totalSalePriceCents),
    deliveryFee: yuan(summary.deliveryFeeCents),
    promotionAmount: yuan(summary.promotionAmountCents),
    totalPayAmount: yuan(summary.totalPayAmountCents),
  };
}

export function goodsView(line) {
  return {
    ...line,
    price: line.priceCents / 100,
    thumb: api.imageUrl(line.thumb),
    specs: line.specInfo.map((value) => value.specValue).join('，'),
  };
}

export function orderView(order) {
  const sale = order.afterSale;
  const goodsList = order.goodsList.map((line) => {
    const item = goodsView(line);
    if (sale && sale.items.some((row) => row.skuId === line.skuId)) {
      item.afterServiceStatus = sale.status;
      item.rightsNo = sale.rightsNo;
    }
    return item;
  });
  return {
    ...order,
    _id: order.orderId,
    createdAt: Date.parse(order.createdAt),
    updatedAt: Date.parse(order.updatedAt),
    orderSummary: { ...summaryView(order.orderSummary), isPaid: Boolean(order.payTime) },
    goodsList,
  };
}

export function listView({ items, total, page, pageSize }, map) {
  return { list: items.map(map), total, page, pageSize };
}
