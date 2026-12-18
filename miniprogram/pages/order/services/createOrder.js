import { demo, shop, storage } from '../../../services/platform';
import { runtimeConfig } from '../../../config/index';
import { cents, summaryView } from '../../../services/order/view';
import { generateId } from '../../../utils/util';

export async function shippingRules() {
  if (demo) return runtimeConfig.order.shipping;
  const rules = await (await shop()).shipping();
  return {
    defaultFee: rules.shippingFeeCents / 100,
    freeShippingThreshold: rules.freeShippingThresholdCents / 100,
  };
}

export async function createOrder({ goodsList, orderData }) {
  if (!goodsList?.length) throw new Error('商品列表为空');
  if (demo) return demo.run('createOrder', { goodsList, orderData });
  const { deliveryType, userAddress, pickupStore, invoiceData, orderRemark } = orderData;
  const body = {
    items: goodsList.map(({ skuId, price, quantity, cartId }) => ({
      skuId,
      priceCents: cents(price),
      quantity: Number(quantity),
      ...(cartId ? { cartId } : {}),
    })),
    deliveryType,
    orderRemark,
  };
  if (deliveryType === 1) body.addressId = userAddress.id;
  else {
    const { storeId, pickupName, pickupPhone } = pickupStore;
    Object.assign(body, { storeId, pickupName, pickupPhone });
  }
  if (invoiceData?.invoiceType) body.invoiceData = invoiceData;
  const client = await shop();
  const content = JSON.stringify(body);
  let pending = storage.getStorageSync('checkout.pending');
  if (!pending || pending.content !== content) {
    pending = {
      content,
      submissionId: generateId('order') + '-' + Math.random().toString(36).slice(2),
    };
    storage.setStorageSync('checkout.pending', pending);
  }
  const result = await client.createOrder({ ...body, submissionId: pending.submissionId });
  storage.removeStorageSync('checkout.pending');
  return { ...result, orderSummary: summaryView(result.orderSummary) };
}
