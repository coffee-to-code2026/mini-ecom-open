import { AfterServiceStatus, ServiceType } from '../order/orderConfig';
import { newId, paginate, getCurrentUser, requireAdmin, findOrder } from './helpers';

const AFTER_SERVICE_COLLECTION = 'after-service';
const REFUND_STATUS = {
  PROCESSING: 'PROCESSING',
  SUCCESS: 'SUCCESS',
};

function findUserService(state, openId, rightsNo) {
  if (!rightsNo) {
    throw new Error('Missing rightsNo');
  }
  const service = state[AFTER_SERVICE_COLLECTION].find(
    (item) => item && item.rightsNo === rightsNo && item._openid === openId
  );
  if (!service) {
    throw new Error('After service order not found');
  }
  return service;
}

function findAdminService(state, rightsNo) {
  if (!rightsNo) {
    throw new Error('RightsNo required');
  }
  const service = state[AFTER_SERVICE_COLLECTION].find(
    (item) => item && item.rightsNo === rightsNo
  );
  if (!service) {
    throw new Error('After service not found');
  }
  return service;
}

function toFiniteNumber(value) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function toCents(amount) {
  return Math.round(amount * 100);
}

function getServiceGoods(service) {
  if (Array.isArray(service.goods)) {
    return service.goods;
  }
  return service.goods ? [service.goods] : [];
}

function addHistory(service, status, time, operator, remark) {
  if (!Array.isArray(service.history)) {
    service.history = [];
  }
  service.history.push({
    status,
    time,
    operator,
    remark,
  });
}

function updateOrderGoodsStatus(order, service, status) {
  if (!order || !Array.isArray(order.goodsList)) {
    return;
  }

  getServiceGoods(service).forEach((goods) => {
    if (!goods || !goods.skuId) {
      return;
    }
    const orderGoods = order.goodsList.find((item) => item && item.skuId === goods.skuId);
    if (!orderGoods) {
      return;
    }
    orderGoods.afterServiceStatus = status;
    orderGoods.afterServiceId = service._id;
    orderGoods.rightsNo = service.rightsNo;
  });
}

function transitionService(state, service, status, now, operator, remark, order) {
  service.status = status;
  service.updatedAt = now;
  addHistory(service, status, now, operator, remark);
  const targetOrder = order || (service.orderId ? findOrder(state, service.orderId) : null);
  if (targetOrder) {
    updateOrderGoodsStatus(targetOrder, service, status);
  }
}

function applyService(state, openId, payload) {
  const {
    orderId,
    goodsList,
    amount,
    type,
    reason,
    reasonType,
    desc,
    images,
    logistics,
    logisticsStatus,
  } = payload;

  if (!orderId || !Array.isArray(goodsList) || goodsList.length === 0) {
    throw new Error('Missing orderId or goodsList');
  }

  const order = findOrder(state, orderId);
  if (!order) {
    throw new Error('Order not found');
  }
  if (order._openid !== openId) {
    throw new Error('Permission denied');
  }

  const duplicate = state[AFTER_SERVICE_COLLECTION].some(
    (service) => service && service.orderId === orderId && service._openid === openId
  );
  if (duplicate) {
    throw new Error('该订单已存在售后单，请勿重复申请');
  }

  const orderGoodsList = Array.isArray(order.goodsList) ? order.goodsList : [];
  if (!orderGoodsList.length) {
    throw new Error('Goods not found in order');
  }

  const selectionMap = new Map();
  goodsList.forEach((item) => {
    if (!item || !item.skuId) {
      return;
    }
    const rawQuantity =
      item.refundQuantity !== undefined && item.refundQuantity !== null
        ? item.refundQuantity
        : item.quantity;
    const quantity = Number(rawQuantity || 0);
    if (quantity <= 0) {
      return;
    }
    selectionMap.set(item.skuId, (selectionMap.get(item.skuId) || 0) + quantity);
  });

  if (!selectionMap.size) {
    throw new Error('No valid goods selected');
  }

  const selectedGoods = [];
  let maxRefundCents = 0;
  let totalRefundQuantity = 0;

  selectionMap.forEach((selectedQuantity, skuId) => {
    const goods = orderGoodsList.find((item) => item && item.skuId === skuId);
    if (!goods) {
      throw new Error('Goods not found in order');
    }

    const orderQuantity = Number(goods.quantity) || 0;
    const refundQuantity = Math.min(selectedQuantity, orderQuantity);
    if (refundQuantity <= 0) {
      return;
    }

    selectedGoods.push({
      skuId: goods.skuId,
      spuId: goods.spuId,
      title: goods.title,
      thumb: goods.thumb,
      price: goods.price,
      specs: goods.specs || [],
      specInfo: goods.specInfo || [],
      quantity: goods.quantity,
      refundQuantity,
    });

    totalRefundQuantity += refundQuantity;
    maxRefundCents += toCents(Number(goods.price) || 0) * refundQuantity;
  });

  if (!selectedGoods.length) {
    throw new Error('No valid goods selected');
  }

  const finalAmount = Number(amount);
  if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
    throw new Error('Invalid refund amount');
  }
  const finalAmountCents = toCents(finalAmount);
  if (finalAmountCents <= 0) {
    throw new Error('Invalid refund amount');
  }
  if (finalAmountCents > maxRefundCents) {
    throw new Error('Refund amount exceeds maximum');
  }

  const services = state[AFTER_SERVICE_COLLECTION];
  const id = newId(state, 'after-service');
  const rightsNo = newId(state, 'rights');
  const now = Date.now();
  const afterService = {
    _id: id,
    _openid: openId,
    rightsNo,
    orderId: order._id,
    orderNo: order.orderNo,
    goods: selectedGoods,
    type,
    status: AfterServiceStatus.TO_AUDIT,
    reason,
    reasonType,
    desc,
    applyAmount: finalAmount,
    amount: finalAmount,
    quantity: totalRefundQuantity,
    images: images || [],
    logistics: logistics || {},
    logisticsStatus: logisticsStatus || null,
    audit: {},
    refund: {},
    history: [
      {
        status: AfterServiceStatus.TO_AUDIT,
        time: now,
        operator: 'USER',
        remark: '用户提交申请',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  services.push(afterService);
  updateOrderGoodsStatus(order, afterService, AfterServiceStatus.TO_AUDIT);

  return {
    success: true,
    data: {
      rightsNo,
      id,
    },
  };
}

function cancelService(state, openId, payload) {
  const { rightsNo } = payload;
  const service = findUserService(state, openId, rightsNo);
  if (Number(service.status) !== AfterServiceStatus.TO_AUDIT) {
    throw new Error('Current status cannot be revoked');
  }

  const now = Date.now();
  transitionService(state, service, AfterServiceStatus.CLOSED, now, 'USER', '用户撤销申请');
  return { success: true };
}

function updateLogistics(state, openId, payload) {
  const { rightsNo, logisticsCompanyCode, logisticsCompanyName, logisticsNo, remark } = payload;

  if (!rightsNo) {
    throw new Error('Missing rightsNo');
  }
  if (!logisticsNo) {
    throw new Error('Missing logisticsNo');
  }

  const service = findUserService(state, openId, rightsNo);
  const now = Date.now();
  service.logistics = {
    logisticsNo,
    companyCode: logisticsCompanyCode,
    companyName: logisticsCompanyName,
    remark: remark || '',
    updatedAt: now,
  };
  service.updatedAt = now;

  return { success: true };
}

function listServices(state, payload) {
  const rawStatus = payload.status;
  const hasStatusFilter =
    rawStatus !== undefined &&
    rawStatus !== null &&
    rawStatus !== '' &&
    rawStatus !== 'ALL' &&
    Number(rawStatus) !== -1;
  const statusFilter = hasStatusFilter ? Number(rawStatus) : null;
  const keyword = typeof payload.keyword === 'string' ? payload.keyword.trim().toLowerCase() : '';

  const filtered = state[AFTER_SERVICE_COLLECTION].filter((service) => {
    if (!service) {
      return false;
    }
    if (statusFilter !== null && Number(service.status) !== statusFilter) {
      return false;
    }
    if (
      keyword &&
      !String(service.rightsNo || '')
        .toLowerCase()
        .includes(keyword)
    ) {
      return false;
    }
    return true;
  }).sort((left, right) => Number(right.createdAt || 0) - Number(left.createdAt || 0));

  return {
    success: true,
    data: paginate(filtered, payload),
  };
}

function getServiceDetail(state, payload) {
  const { rightsNo, id } = payload;
  if (!rightsNo && !id) {
    throw new Error('Missing rightsNo or id');
  }

  const service = state[AFTER_SERVICE_COLLECTION].find(
    (item) => item && (!rightsNo || item.rightsNo === rightsNo) && (!id || item._id === id)
  );
  if (!service) {
    throw new Error('After service not found');
  }

  return {
    success: true,
    data: service,
  };
}

function approveService(state, payload, admin) {
  const { rightsNo, remark = '', approvedAmount } = payload;
  const service = findAdminService(state, rightsNo);
  if (Number(service.status) !== AfterServiceStatus.TO_AUDIT) {
    throw new Error('Status not allowed');
  }

  const serviceAmount = toFiniteNumber(service.amount);
  const serviceApplyAmount = toFiniteNumber(service.applyAmount);
  const applyAmount = serviceApplyAmount !== undefined ? serviceApplyAmount : serviceAmount;
  const hasProvidedAmount =
    approvedAmount !== undefined && approvedAmount !== null && approvedAmount !== '';
  const finalApprovedAmount = hasProvidedAmount
    ? Number(approvedAmount)
    : serviceAmount !== undefined
    ? serviceAmount
    : applyAmount;

  if (!Number.isFinite(finalApprovedAmount) || finalApprovedAmount <= 0) {
    throw new Error('Invalid approved amount');
  }
  const approvedCents = toCents(finalApprovedAmount);
  if (approvedCents <= 0) {
    throw new Error('Invalid approved amount');
  }
  if (applyAmount !== undefined && approvedCents > toCents(applyAmount)) {
    throw new Error('Approved amount exceeds apply amount');
  }

  const order = service.orderId ? findOrder(state, service.orderId) : null;
  const totalFee = order && order.wechatPayInfo ? Number(order.wechatPayInfo.totalFee) : NaN;
  if (Number.isFinite(totalFee) && totalFee > 0 && approvedCents > totalFee) {
    throw new Error('Approved amount exceeds paid total');
  }

  const now = Date.now();
  const reasonText = remark || '无';
  service.amount = finalApprovedAmount;
  service.audit = {
    time: now,
    reply: remark || '同意售后',
    operator: admin.nickName,
    approvedAmount: finalApprovedAmount,
  };
  transitionService(
    state,
    service,
    AfterServiceStatus.THE_APPROVED,
    now,
    admin.nickName,
    `申请金额: ${applyAmount || 0}，审核金额: ${finalApprovedAmount}，原因: ${reasonText}`,
    order
  );

  return { success: true };
}

function rejectService(state, payload, admin) {
  const { rightsNo, remark = '' } = payload;
  const service = findAdminService(state, rightsNo);
  if (Number(service.status) !== AfterServiceStatus.TO_AUDIT) {
    throw new Error('Status not allowed');
  }

  const now = Date.now();
  const reply = remark || '拒绝售后';
  service.audit = {
    time: now,
    reply,
    operator: admin.nickName,
  };
  transitionService(state, service, AfterServiceStatus.CLOSED, now, admin.nickName, reply);

  return { success: true };
}

function confirmReceive(state, payload, admin) {
  const { rightsNo, remark = '' } = payload;
  const service = findAdminService(state, rightsNo);
  if (Number(service.type) !== ServiceType.RETURN_GOODS) {
    throw new Error('Type not allowed');
  }
  if (Number(service.status) !== AfterServiceStatus.THE_APPROVED) {
    throw new Error('Status not allowed');
  }
  if (!service.logistics || !service.logistics.logisticsNo) {
    throw new Error('Missing logistics info');
  }

  transitionService(
    state,
    service,
    AfterServiceStatus.HAVE_THE_GOODS,
    Date.now(),
    admin.nickName,
    remark || '确认收货'
  );

  return { success: true };
}

function markAbnormal(state, payload, admin) {
  const { rightsNo, remark = '' } = payload;
  const service = findAdminService(state, rightsNo);
  if (Number(service.type) !== ServiceType.RETURN_GOODS) {
    throw new Error('Type not allowed');
  }
  if (Number(service.status) !== AfterServiceStatus.THE_APPROVED) {
    throw new Error('Status not allowed');
  }

  transitionService(
    state,
    service,
    AfterServiceStatus.ABNORMAL_RECEIVING,
    Date.now(),
    admin.nickName,
    remark || '收货异常'
  );

  return { success: true };
}

function refundService(state, payload, admin) {
  const { rightsNo, amount, traceNo = '', remark = '' } = payload;
  const service = findAdminService(state, rightsNo);
  const status = Number(service.status);
  const type = Number(service.type);

  const allowStatuses = [
    AfterServiceStatus.THE_APPROVED,
    AfterServiceStatus.HAVE_THE_GOODS,
    AfterServiceStatus.ABNORMAL_RECEIVING,
    AfterServiceStatus.REFUND_ABNORMAL,
  ];
  if (!allowStatuses.includes(status)) {
    throw new Error('Status not allowed');
  }
  if (status === AfterServiceStatus.THE_APPROVED && type === ServiceType.RETURN_GOODS) {
    throw new Error('Return goods must confirm receive first');
  }
  if (service.refund && service.refund.status === REFUND_STATUS.PROCESSING) {
    throw new Error('Refund is processing');
  }

  const auditAmount = service.audit ? toFiniteNumber(service.audit.approvedAmount) : undefined;
  const serviceAmount = toFiniteNumber(service.amount);
  const applyAmount = toFiniteNumber(service.applyAmount);
  const approvedAmount =
    auditAmount !== undefined
      ? auditAmount
      : serviceAmount !== undefined
      ? serviceAmount
      : applyAmount;

  const hasProvidedAmount = amount !== undefined && amount !== null && amount !== '';
  const refundAmount = hasProvidedAmount ? Number(amount) : serviceAmount;
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    throw new Error('Invalid refund amount');
  }
  const refundCents = toCents(refundAmount);
  if (refundCents <= 0) {
    throw new Error('Invalid refund amount');
  }

  if (approvedAmount !== undefined && !remark) {
    if (refundCents !== toCents(approvedAmount)) {
      throw new Error('Refund amount differs from approved amount, remark required');
    }
  }

  const order = service.orderId ? findOrder(state, service.orderId) : null;
  if (!order) {
    throw new Error('Order not found');
  }
  const totalFee = order.wechatPayInfo ? Number(order.wechatPayInfo.totalFee) : NaN;
  if (!Number.isFinite(totalFee) || totalFee <= 0) {
    throw new Error('Invalid totalFee');
  }
  if (refundCents > totalFee) {
    throw new Error('Refund amount exceeds paid total');
  }

  const now = Date.now();
  const existingRefund = service.refund && typeof service.refund === 'object' ? service.refund : {};
  const localTraceNo = traceNo || existingRefund.traceNo || newId(state, 'refund');
  service.amount = refundAmount;
  service.refund = {
    ...existingRefund,
    amount: refundAmount,
    traceNo: localTraceNo,
    status: REFUND_STATUS.SUCCESS,
    requestAmount: refundAmount,
    requestTime: existingRefund.requestTime || now,
    outRefundNo: existingRefund.outRefundNo || `${service.rightsNo || rightsNo}-${now}`,
    time: now,
  };
  if (order.wechatPayInfo && order.wechatPayInfo.transactionId) {
    service.refund.transactionId = order.wechatPayInfo.transactionId;
  }

  transitionService(
    state,
    service,
    AfterServiceStatus.COMPLETE,
    now,
    admin.nickName,
    remark ? `退款成功，金额: ${refundAmount}，原因: ${remark}` : `退款成功，金额: ${refundAmount}`,
    order
  );

  return { success: true };
}

function closeService(state, payload, admin) {
  const { rightsNo, remark = '' } = payload;
  const service = findAdminService(state, rightsNo);
  if (Number(service.status) === AfterServiceStatus.COMPLETE) {
    throw new Error('Status not allowed');
  }

  transitionService(
    state,
    service,
    AfterServiceStatus.CLOSED,
    Date.now(),
    admin.nickName,
    remark || '关闭售后'
  );

  return { success: true };
}

function manageAfterService(state, data = {}) {
  const openId = getCurrentUser(state)._openid;
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'apply':
      return applyService(state, openId, actionPayload);
    case 'cancel':
      return cancelService(state, openId, actionPayload);
    case 'updateLogistics':
      return updateLogistics(state, openId, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function adminManageAfterService(state, data = {}) {
  const admin = requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'list':
      return listServices(state, actionPayload);
    case 'detail':
      return getServiceDetail(state, actionPayload);
    case 'approve':
      return approveService(state, actionPayload, admin);
    case 'reject':
      return rejectService(state, actionPayload, admin);
    case 'confirmReceive':
      return confirmReceive(state, actionPayload, admin);
    case 'markAbnormal':
      return markAbnormal(state, actionPayload, admin);
    case 'refund':
      return refundService(state, actionPayload, admin);
    case 'close':
      return closeService(state, actionPayload, admin);
    default:
      throw new Error('Unknown action');
  }
}

export const afterServiceHandlers = {
  manageAfterService,
  adminManageAfterService,
};
