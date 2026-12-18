import { demo, storage, shop } from '../../../services/platform';
import { orderView } from '../../../services/order/view';
import { OrderStatus } from '../../../services/order/orderConfig';

export async function fetchOrders({ pageSize = 10, pageIndex = 1, orderStatus = 'ALL' }) {
  if (!demo) {
    const { items, total } = await (
      await shop()
    ).orders({ page: pageIndex, pageSize, status: orderStatus });
    return { nextList: items.map(orderView), isLastPage: pageIndex * pageSize >= total };
  }
  const where = {
    _openid: { $eq: storage.getStorageSync('userInfo')._openid },
    deleted: { $eq: false },
  };
  if (orderStatus !== OrderStatus.ALL) where.status = { $eq: orderStatus };
  const { data } = await demo.models.order.list({
    filter: { where },
    pageSize,
    pageNumber: pageIndex,
    orderBy: [{ createdAt: 'desc' }],
  });
  return { nextList: data.records, isLastPage: pageIndex * pageSize >= data.total };
}

export async function fetchOrdersCount() {
  if (!demo) return { data: await (await shop()).orderCounts() };
  const statuses = [
    OrderStatus.PENDING_PAYMENT,
    OrderStatus.PENDING_DELIVERY,
    OrderStatus.PENDING_RECEIPT,
    OrderStatus.COMPLETE,
  ];
  const data = await Promise.all(
    statuses.map(async (status) => {
      const where = { _openid: storage.getStorageSync('userInfo')._openid, deleted: false, status };
      const { total } = await demo.database().collection('order').where(where).count();
      return { orderStatus: status, orderNum: total };
    })
  );
  return { data };
}
