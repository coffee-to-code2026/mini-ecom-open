import { demo, shop } from '../../../services/platform';
import { config } from '../../../config/index';
import { yuan } from '../../../services/order/view';

export async function getPaymentParams({ orderId }) {
  if (demo) return (await demo.run('unifiedOrder', { orderId })).data;
  const payment = await (await shop()).payment(orderId);
  if (!payment.consistent || payment.status !== 'PENDING_PAYMENT')
    throw new Error('请刷新订单核对支付状态');
  if (payment.manualTransfer) return { orderId, manualTransfer: true };
  if (!config.simulatedPayment) throw new Error('商家尚未配置收款码，请联系商家');
  return { orderId, amount: yuan(payment.totalPayAmountCents) };
}

export async function transferCodeUrl(orderId) {
  const { base64 } = await (await shop()).transferCode(orderId);
  return wx.createBufferURL(wx.base64ToArrayBuffer(base64));
}

export async function uploadTransferProof(filePath) {
  const { key } = await (await shop()).upload('transfer', filePath);
  return key;
}

export async function submitTransfer(orderId, imageId) {
  const client = await shop();
  try {
    return await client.submitTransfer(orderId, imageId);
  } catch (error) {
    if (error.code !== 'NETWORK_ERROR') throw error;
    const order = await client.order(orderId);
    if (order.transferImageId !== imageId) throw error;
    return order;
  }
}
