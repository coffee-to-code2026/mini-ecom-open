import { demo, shop, storage } from '../../../services/platform';
import { orderView } from '../../../services/order/view';
import { CancelResonTypes } from '../../../services/order/orderConfig';

export async function fetchOrderDetail(orderId) {
  if (!demo) return orderView(await (await shop()).order(orderId));
  const user = storage.getStorageSync('userInfo');
  const { data } = await demo
    .database()
    .collection('order')
    .where({ _id: orderId, _openid: user._openid })
    .limit(1)
    .get();
  if (!data.length) throw new Error('订单不存在');
  return data[0];
}

export async function cancelOrder(order) {
  const orderId = order._id || order.orderId;
  if (demo)
    return demo.run('manageOrder', {
      action: 'cancel',
      payload: {
        orderId,
        currentStatus: order.status,
        cancelReason: order.cancelReson || CancelResonTypes.OTHER,
        cancelReasonDesc: order.cancelReasonDesc || '',
      },
    });
  return (await shop()).cancelOrder(orderId, order.cancelReasonDesc);
}

export async function deleteOrder(order) {
  const orderId = order._id || order.orderId;
  if (demo) return demo.run('manageOrder', { action: 'delete', payload: { orderId } });
  return (await shop()).deleteOrder(orderId);
}

export async function confirmReceipt(orderId) {
  if (demo) return demo.run('manageOrder', { action: 'confirmReceipt', payload: { orderId } });
  return (await shop()).confirmReceipt(orderId);
}
