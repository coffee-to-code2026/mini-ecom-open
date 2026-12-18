import { demo, shop } from '../../../services/platform';
import { cents } from '../../../services/order/view';
import { runtimeConfig } from '../../../config/index';
import { uploadImages } from '../../../utils/uploadHelper';
import { fetchOrderDetail } from './orderDetail';

export async function fetchRightsPreview({ orderId }) {
  const order = await fetchOrderDetail(orderId);
  const beforeShipping = !demo && order.status === 'PENDING_DELIVERY';
  return {
    data: {
      orderId,
      orderNo: order.orderNo,
      goodsList: order.goodsList,
      beforeShipping,
      paid: Number(order.orderSummary.totalPayAmount),
    },
  };
}

export function fetchApplyReasonList(_params) {
  return Promise.resolve({
    data: {
      rightsReasonList: runtimeConfig.afterService?.reasonList || [],
    },
  });
}

export async function dispatchApplyService(params) {
  if (demo) return demo.run('manageAfterService', { action: 'apply', payload: params });
  const { orderId, goodsList, type, reason, amount, images, desc } = params;
  const items = goodsList.map(({ skuId, refundQuantity }) => ({
    skuId,
    quantity: Number(refundQuantity),
  }));
  return (await shop()).applyAfterSale({
    orderId,
    items,
    type,
    reason,
    applyAmountCents: cents(amount),
    images,
    desc,
  });
}
export { uploadImages };
