import { demo, shop } from '../../../services/platform';
import { config } from '../../../config/index';
import { yuan } from '../../../services/order/view';

export async function getPaymentParams({ orderId }) {
  if (demo) return (await demo.run('unifiedOrder', { orderId })).data;
  if (!config.simulatedPayment) throw new Error('微信支付尚未接入');
  const payment = await (await shop()).payment(orderId);
  if (!payment.consistent || payment.status !== 'PENDING_PAYMENT')
    throw new Error('请刷新订单核对支付状态');
  return { orderId, amount: yuan(payment.totalPayAmountCents) };
}
