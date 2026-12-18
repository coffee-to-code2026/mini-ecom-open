import { AfterServiceStatus, OrderStatus } from '../order/orderConfig';
import { runtimeConfig } from '../../config/index';
import { newId, paginate, getCurrentUser, requireAdmin, findOrder } from './helpers';

const ORDER_COLLECTION = 'order';
const AFTER_SERVICE_COLLECTION = 'after-service';
const ACTIVE_AFTER_SERVICE_STATUSES = [
  AfterServiceStatus.TO_AUDIT,
  AfterServiceStatus.THE_APPROVED,
  AfterServiceStatus.HAVE_THE_GOODS,
  AfterServiceStatus.ABNORMAL_RECEIVING,
];
const PAID_ORDER_STATUSES = [
  OrderStatus.PENDING_DELIVERY,
  OrderStatus.PENDING_RECEIPT,
  OrderStatus.COMPLETE,
];

function findOwnedOrder(state, openId, orderId) {
  const order = findOrder(state, orderId);
  return order && order._openid === openId ? order : null;
}

function roundCurrency(amount) {
  return Math.round(Number(amount || 0) * 100) / 100;
}

function formatAmount(amount) {
  return roundCurrency(amount).toFixed(2);
}

function buildOrderSummary(goodsTotalAmount, deliveryType, totalGoodsCount) {
  const shippingConfig = (runtimeConfig.order && runtimeConfig.order.shipping) || {};
  const freeShippingThreshold = Number(shippingConfig.freeShippingThreshold) || 0;
  const defaultFee = Number(shippingConfig.defaultFee) || 0;
  const normalizedDeliveryType = Number(deliveryType) === 2 ? 2 : 1;
  const shouldChargeShipping =
    normalizedDeliveryType === 1 && goodsTotalAmount < freeShippingThreshold;
  const deliveryFee = shouldChargeShipping ? defaultFee : 0;
  const promotionAmount = 0;
  const totalPayAmount = Math.max(0, goodsTotalAmount + deliveryFee - promotionAmount);

  return {
    totalGoodsCount,
    totalSalePrice: formatAmount(goodsTotalAmount),
    deliveryFee: formatAmount(deliveryFee),
    promotionAmount: formatAmount(promotionAmount),
    totalPayAmount: formatAmount(totalPayAmount),
    invoiceSupport: true,
  };
}

function createOrder(state, data = {}) {
  const { goodsList, orderData } = data || {};

  if (!goodsList || !orderData) {
    throw new Error('参数不完整');
  }
  if (!Array.isArray(goodsList) || goodsList.length === 0) {
    throw new Error('商品列表为空');
  }
  if (typeof orderData !== 'object' || Array.isArray(orderData)) {
    throw new Error('订单数据无效');
  }

  const currentUser = getCurrentUser(state);
  const openId = currentUser._openid;
  const cartIds = new Set();
  let goodsTotalAmount = 0;
  let totalGoodsCount = 0;

  goodsList.forEach((item) => {
    if (!item || !item.skuId) {
      throw new Error(`商品规格不存在: ${(item && item.title) || ''}`);
    }

    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(`商品 "${item.title || ''}" 数量无效`);
    }

    const sku = state.goods_sku.find((row) => row.skuId === item.skuId && row.spuId === item.spuId);
    const spu = state.goods_spu.find((row) => row._id === item.spuId);
    if (!sku || !spu || !spu.isPutOnSale) throw new Error('商品或规格已失效，请重新选择');
    if (item.cartId) {
      const row = state.cart.find((entry) => entry._id === item.cartId && entry._openid === openId);
      if (
        !row ||
        cartIds.has(item.cartId) ||
        row.spuId !== item.spuId ||
        row.skuId !== item.skuId ||
        row.quantity !== quantity
      ) {
        throw new Error('购物车已变更，请重新结算');
      }
      cartIds.add(item.cartId);
    }
    const skuPrice = Number(sku.price);
    if (!(skuPrice > 0) || Math.round(skuPrice * 100) !== Math.round(Number(item.price) * 100)) {
      throw new Error('商品价格变动，请重新下单');
    }
    if (!(sku.stock >= quantity) || !(spu.spuStockQuantity >= quantity)) {
      throw new Error('商品库存不足，请重新选择');
    }
    // 只改本次调用的草稿，整单验证通过后由平台服务统一保存。
    sku.stock -= quantity;
    spu.spuStockQuantity -= quantity;
    goodsTotalAmount = roundCurrency(goodsTotalAmount + skuPrice * quantity);
    totalGoodsCount += quantity;
  });

  const normalizedDeliveryType = Number(orderData.deliveryType) === 2 ? 2 : 1;
  const orderSummary = buildOrderSummary(goodsTotalAmount, normalizedDeliveryType, totalGoodsCount);
  const now = Date.now();
  const orderId = newId(state, ORDER_COLLECTION);
  const orderNo = `${now}${orderId.slice(-6)}`;
  const order = {
    ...orderData,
    _id: orderId,
    orderNo,
    goodsList,
    orderSummary,
    deliveryType: normalizedDeliveryType,
    _openid: openId,
    status: OrderStatus.PENDING_PAYMENT,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    isCommented: false,
  };

  const referrerOpenid = currentUser.referrerOpenid;
  if (referrerOpenid && referrerOpenid !== openId) {
    const distributor = state.user_info.find(
      (user) => user && user._openid === referrerOpenid && user.distributorStatus === 'APPROVED'
    );
    if (
      distributor &&
      (distributor.role === 'distributor' || distributor.distributorStatus === 'APPROVED')
    ) {
      order.distributorOpenid = referrerOpenid;
      order.distributorNickName = distributor.nickName || '';
    }
  }

  if (cartIds.size) state.cart = state.cart.filter((row) => !cartIds.has(row._id));
  state.order.push(order);

  return {
    success: true,
    orderId,
    orderNo,
  };
}

function unifiedOrder(state, data = {}) {
  const openId = getCurrentUser(state)._openid;
  const { orderId } = data || {};

  if (!orderId) {
    throw new Error('缺少订单ID参数');
  }

  const order = findOwnedOrder(state, openId, orderId);
  if (!order || order.status !== OrderStatus.PENDING_PAYMENT) {
    throw new Error('订单不存在或无法支付');
  }

  const totalAmount = Number(order.orderSummary && order.orderSummary.totalPayAmount);
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    throw new Error('订单金额异常');
  }

  return {
    code: 0,
    data: {
      orderId: order._id,
      amount: order.orderSummary.totalPayAmount,
    },
  };
}

function confirmPayment(state, data = {}) {
  const openId = getCurrentUser(state)._openid;
  const { orderId } = data || {};

  if (!orderId) {
    throw new Error('OrderId required');
  }

  const order = findOwnedOrder(state, openId, orderId);
  if (!order) {
    throw new Error('Order not found');
  }

  if (order.status === OrderStatus.PENDING_PAYMENT) {
    const totalAmount = Number(order.orderSummary && order.orderSummary.totalPayAmount);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      throw new Error('Invalid order total amount');
    }

    const totalFee = Math.round(totalAmount * 100);
    const now = Date.now();
    order.status = OrderStatus.PENDING_DELIVERY;
    order.payTime = now;
    order.updatedAt = now;
    order.wechatPayInfo = {
      transactionId: `MOCK-${order.orderNo || order._id}`,
      timeEnd: new Date(now).toISOString(),
      totalFee,
      cashFee: totalFee,
    };
    return { success: true };
  }

  if (PAID_ORDER_STATUSES.includes(order.status)) {
    return { success: true };
  }

  throw new Error('Order status not allowed');
}

function cancelOrder(state, openId, payload = {}) {
  const { orderId, cancelReason, cancelReasonDesc } = payload;
  const order = findOwnedOrder(state, openId, orderId);
  if (!order) {
    throw new Error('Order not found or update failed');
  }

  if (order.status === OrderStatus.PENDING_PAYMENT) {
    order.status = OrderStatus.CANCELED_NOT_PAYMENT;
  } else if (order.status === OrderStatus.PENDING_DELIVERY) {
    order.status = OrderStatus.CANCELED_PAYMENT;
  } else {
    throw new Error('订单状态不允许取消');
  }
  const now = Date.now();
  order.cancelReason = cancelReason || '';
  order.cancelReasonDesc = cancelReasonDesc || '';
  order.cancelTime = now;
  order.updatedAt = now;
  return { success: true };
}

function deleteOrder(state, openId, payload = {}) {
  const { orderId } = payload;
  const order = findOwnedOrder(state, openId, orderId);
  if (!order) {
    throw new Error('Order not found or update failed');
  }

  const now = Date.now();
  order.deleted = true;
  order.deleteTime = now;
  order.updatedAt = now;
  return { success: true };
}

function confirmReceipt(state, openId, payload = {}) {
  const { orderId } = payload;
  if (!orderId) {
    throw new Error('OrderId required');
  }

  const hasActiveAfterService = state[AFTER_SERVICE_COLLECTION].some(
    (service) =>
      service &&
      service.orderId === orderId &&
      service._openid === openId &&
      ACTIVE_AFTER_SERVICE_STATUSES.includes(Number(service.status))
  );
  if (hasActiveAfterService) {
    throw new Error('After service in progress');
  }

  const order = findOwnedOrder(state, openId, orderId);
  if (!order || order.status !== OrderStatus.PENDING_RECEIPT) {
    throw new Error('Order status not allowed');
  }

  const now = Date.now();
  order.status = OrderStatus.COMPLETE;
  order.receiptTime = now;
  order.updatedAt = now;
  return { success: true };
}

function manageOrder(state, data = {}) {
  const openId = getCurrentUser(state)._openid;
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'cancel':
      return cancelOrder(state, openId, actionPayload);
    case 'delete':
      return deleteOrder(state, openId, actionPayload);
    case 'confirmReceipt':
      return confirmReceipt(state, openId, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function listOrders(state, payload = {}) {
  const { status = 'ALL', keyword = '' } = payload;
  const normalizedKeyword = typeof keyword === 'string' ? keyword.trim().toLowerCase() : '';

  const list = state.order
    .filter((order) => {
      if (!order || order.deleted === true) {
        return false;
      }

      if (status && status !== 'ALL') {
        if (order.status !== status) {
          return false;
        }
      } else if (
        ![OrderStatus.PENDING_DELIVERY, OrderStatus.PENDING_RECEIPT].includes(order.status)
      ) {
        return false;
      }

      if (
        normalizedKeyword &&
        !String(order.orderNo || '')
          .toLowerCase()
          .includes(normalizedKeyword)
      ) {
        return false;
      }

      return true;
    })
    .sort((left, right) => Number(right.createdAt || 0) - Number(left.createdAt || 0))
    .map((order) => ({
      _id: order._id,
      orderNo: order.orderNo || '',
      status: order.status,
      deliveryType: order.deliveryType,
      createdAt: order.createdAt,
      orderSummary: order.orderSummary || {},
      goodsList: order.goodsList || [],
      userAddress: order.userAddress || null,
      pickupStore: order.pickupStore || null,
      logistics: order.logistics || {},
      shippedTime: order.shippedTime || null,
    }));

  return {
    success: true,
    data: paginate(list, payload),
  };
}

function getOrderDetail(state, payload = {}) {
  const { orderId } = payload;
  if (!orderId) {
    throw new Error('OrderId required');
  }

  const order = findOrder(state, orderId);
  if (!order) {
    throw new Error('Order not found');
  }

  return {
    success: true,
    data: order,
  };
}

function shipOrder(state, payload = {}, admin) {
  const { orderId, logisticsNo, companyCode, companyName, remark } = payload;
  if (!orderId) {
    throw new Error('OrderId required');
  }
  if (!logisticsNo || !companyCode || !companyName) {
    throw new Error('Missing logistics info');
  }

  const order = findOrder(state, orderId);
  if (!order) {
    throw new Error('Order not found');
  }
  if (Number(order.deliveryType) === 2) {
    throw new Error('自提订单无需发货');
  }
  if (order.status !== OrderStatus.PENDING_DELIVERY) {
    throw new Error('订单状态不允许发货');
  }

  const now = Date.now();
  order.status = OrderStatus.PENDING_RECEIPT;
  order.logistics = {
    logisticsNo,
    companyCode,
    companyName,
    remark: remark || '',
    operator: admin.nickName,
    openid: admin.openId,
    updatedAt: now,
  };
  order.shippedTime = now;
  order.updatedAt = now;
  return { success: true };
}

function confirmPickup(state, payload = {}, admin) {
  const { orderId, remark } = payload;
  if (!orderId) {
    throw new Error('OrderId required');
  }

  const order = findOrder(state, orderId);
  if (!order) {
    throw new Error('Order not found');
  }
  if (Number(order.deliveryType) !== 2) {
    throw new Error('非自提订单无法确认提货');
  }
  if (order.status !== OrderStatus.PENDING_DELIVERY) {
    throw new Error('订单状态不允许确认提货');
  }

  const now = Date.now();
  order.status = OrderStatus.PENDING_RECEIPT;
  order.logistics = {
    logisticsNo: '',
    companyCode: '',
    companyName: '',
    remark: remark || '',
    operator: admin.nickName,
    openid: admin.openId,
    updatedAt: now,
  };
  order.shippedTime = now;
  order.updatedAt = now;
  return { success: true };
}

function updateLogistics(state, payload = {}, admin) {
  const { orderId, logisticsNo, companyCode, companyName, remark } = payload;
  if (!orderId) {
    throw new Error('OrderId required');
  }
  if (!logisticsNo || !companyCode || !companyName) {
    throw new Error('Missing logistics info');
  }

  const order = findOrder(state, orderId);
  if (!order) {
    throw new Error('Order not found');
  }
  if (Number(order.deliveryType) === 2) {
    throw new Error('自提订单无需修改物流');
  }
  if (order.status !== OrderStatus.PENDING_RECEIPT) {
    throw new Error('订单状态不允许修改物流');
  }

  const now = Date.now();
  order.logistics = {
    logisticsNo,
    companyCode,
    companyName,
    remark: remark || '',
    operator: admin.nickName,
    openid: admin.openId,
    updatedAt: now,
  };
  order.updatedAt = now;
  return { success: true };
}

function adminManageOrder(state, data = {}) {
  const admin = requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'list':
      return listOrders(state, actionPayload);
    case 'detail':
      return getOrderDetail(state, actionPayload);
    case 'ship':
      return shipOrder(state, actionPayload, admin);
    case 'confirmPickup':
      return confirmPickup(state, actionPayload, admin);
    case 'updateLogistics':
      return updateLogistics(state, actionPayload, admin);
    default:
      throw new Error('Unknown action');
  }
}

function getLogisticsTrack(state, data = {}) {
  const { logisticsNo, companyCode, companyName } = data || {};
  if (!logisticsNo) {
    throw new Error('Missing logisticsNo');
  }

  const order = state.order.find(
    (candidate) =>
      candidate &&
      candidate.logistics &&
      candidate.logistics.logisticsNo === logisticsNo &&
      (!companyCode || candidate.logistics.companyCode === companyCode)
  );
  const baseTime =
    Number(order && (order.shippedTime || (order.logistics && order.logistics.updatedAt))) ||
    Date.now();
  const displayCompany =
    companyName || (order && order.logistics && order.logistics.companyName) || '';
  const companyLabel = displayCompany || '快递公司';
  const formatDate = (timestamp) => new Date(timestamp).toLocaleString();
  const nodes = [
    {
      title: '运输中',
      desc: `快件已由${companyLabel}承运，正在运输中`,
      date: formatDate(baseTime + 30 * 60 * 1000),
      icon: 'circle',
    },
    {
      title: '已发货',
      desc: `商家已交由${companyLabel}发出`,
      date: formatDate(baseTime),
      icon: 'circle',
    },
  ];

  if (order && order.status === OrderStatus.COMPLETE) {
    nodes.unshift({
      title: '已签收',
      desc: '快件已签收，感谢使用',
      date: formatDate(Number(order.receiptTime) || baseTime + 60 * 60 * 1000),
      icon: 'circle',
    });
  }

  return {
    code: 'Success',
    msg: '查询成功',
    data: {
      logisticsNo,
      company: displayCompany,
      nodes,
    },
  };
}

export const orderHandlers = {
  createOrder,
  unifiedOrder,
  confirmPayment,
  manageOrder,
  adminManageOrder,
  getLogisticsTrack,
};
