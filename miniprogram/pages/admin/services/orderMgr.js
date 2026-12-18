import { demo, shop } from '../../../services/platform';
import { orderView, listView } from '../../../services/order/view';

function fulfillment(row) {
  const order = orderView(row);
  order.goodsList = order.goodsList
    .filter((line) => line.fulfillQuantity > 0)
    .map((line) => ({ ...line, quantity: line.fulfillQuantity }));
  return order;
}

export async function fetchAdminOrders({ page = 1, pageSize = 20, status = 'ALL', keyword = '' }) {
  const query = { page, pageSize, status, keyword };
  if (demo) return demo.admin('Order', 'list', query);
  return listView(await (await shop()).adminOrders(query), fulfillment);
}

export async function fetchAdminOrderDetail(orderId) {
  if (demo) return demo.admin('Order', 'detail', { orderId });
  return fulfillment(await (await shop()).adminOrder(orderId));
}

export async function transferProofUrl(imageId) {
  const { base64 } = await (await shop()).transferProof(imageId);
  return wx.createBufferURL(wx.base64ToArrayBuffer(base64));
}

export async function reviewTransfer(orderId, received) {
  return (await shop()).reviewTransfer(orderId, received);
}

export async function shipOrder(payload) {
  if (demo) return demo.admin('Order', 'ship', payload);
  const { orderId, ...body } = payload;
  return (await shop()).shipOrder(orderId, body);
}

export async function updateOrderLogistics(payload) {
  if (demo) return demo.admin('Order', 'updateLogistics', payload);
  const { orderId, ...body } = payload;
  return (await shop()).updateLogistics(orderId, body);
}

export async function confirmPickup(payload) {
  if (demo) return demo.admin('Order', 'confirmPickup', payload);
  return (await shop()).confirmPickup(payload.orderId, payload.remark);
}
