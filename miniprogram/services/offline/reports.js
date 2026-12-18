import { paginate, requireAdmin } from './helpers';

const VALID_ORDER_STATUSES = ['PENDING_DELIVERY', 'PENDING_RECEIPT', 'COMPLETE'];
const DISTRIBUTOR_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
};
const VALID_DISTRIBUTOR_STATUSES = [
  DISTRIBUTOR_STATUS.PENDING,
  DISTRIBUTOR_STATUS.APPROVED,
  DISTRIBUTOR_STATUS.REJECTED,
];

function getOverview(state) {
  const now = Date.now();
  const dayStart = startOfDay(now);
  const weekStart = startOfWeek(now);
  const monthStart = startOfMonth(now);
  const dayRangeStart = startOfDay(addDays(now, -29));
  const monthRangeStart = startOfMonth(addMonths(now, -11));

  const orders = state.order.filter(
    (order) =>
      order &&
      VALID_ORDER_STATUSES.includes(order.status) &&
      order.payTime >= monthRangeStart &&
      order.deleted !== true
  );

  const dayMap = initDayMap(dayRangeStart, 30);
  const monthMap = initMonthMap(monthRangeStart, 12);

  let dayCount = 0;
  let dayAmount = 0;
  let weekCount = 0;
  let weekAmount = 0;
  let monthCount = 0;
  let monthAmount = 0;

  orders.forEach((order) => {
    const payTime = order.payTime;
    if (!payTime) {
      return;
    }

    const amount = parseAmount(order);

    if (payTime >= dayStart) {
      dayCount += 1;
      dayAmount += amount;
    }
    if (payTime >= weekStart) {
      weekCount += 1;
      weekAmount += amount;
    }
    if (payTime >= monthStart) {
      monthCount += 1;
      monthAmount += amount;
    }

    if (payTime >= dayRangeStart) {
      const dayKey = formatDate(new Date(payTime), 'day');
      const dayEntry = dayMap.get(dayKey);
      if (dayEntry) {
        dayEntry.orderCount += 1;
        dayEntry.salesAmount += amount;
      }
    }

    if (payTime >= monthRangeStart) {
      const monthKey = formatDate(new Date(payTime), 'month');
      const monthEntry = monthMap.get(monthKey);
      if (monthEntry) {
        monthEntry.orderCount += 1;
        monthEntry.salesAmount += amount;
      }
    }
  });

  const dayRows = Array.from(dayMap.values())
    .reverse()
    .map((item) => ({
      label: item.label,
      orderCount: item.orderCount,
      salesAmount: formatAmount(item.salesAmount),
    }));

  const monthRows = Array.from(monthMap.values())
    .reverse()
    .map((item) => ({
      label: item.label,
      orderCount: item.orderCount,
      salesAmount: formatAmount(item.salesAmount),
    }));

  return {
    success: true,
    data: {
      summary: {
        day: { orderCount: dayCount, salesAmount: formatAmount(dayAmount) },
        week: { orderCount: weekCount, salesAmount: formatAmount(weekAmount) },
        month: { orderCount: monthCount, salesAmount: formatAmount(monthAmount) },
      },
      dayRows,
      monthRows,
    },
  };
}

function getDistributorOrders(state, payload) {
  const { openid } = payload;
  if (!openid) {
    throw new Error('Missing distributor openid');
  }

  const list = state.order
    .filter(
      (order) =>
        order &&
        order.distributorOpenid === openid &&
        VALID_ORDER_STATUSES.includes(order.status) &&
        order.deleted !== true
    )
    .sort((left, right) => Number(right.payTime || 0) - Number(left.payTime || 0))
    .map((order) => ({
      _id: order._id,
      orderNo: order.orderNo || '',
      deliveryType: order.deliveryType,
      createdAt: order.createdAt,
      payTime: order.payTime,
      orderSummary: order.orderSummary || {},
      goodsList: order.goodsList || [],
      userAddress: order.userAddress || null,
      pickupStore: order.pickupStore || null,
    }));

  return {
    success: true,
    data: paginate(list, payload),
  };
}

function listDistributors(state, payload) {
  const { status = 'ALL', keyword = '' } = payload;
  const normalizedKeyword = typeof keyword === 'string' ? keyword.trim().toLowerCase() : '';

  const list = state.user_info
    .filter((user) => {
      if (!user) {
        return false;
      }
      const matchesStatus =
        status && status !== 'ALL'
          ? user.distributorStatus === status
          : VALID_DISTRIBUTOR_STATUSES.includes(user.distributorStatus);
      if (!matchesStatus) {
        return false;
      }
      if (!normalizedKeyword) {
        return true;
      }
      return String(user.nickName || '')
        .toLowerCase()
        .includes(normalizedKeyword);
    })
    .sort(
      (left, right) => Number(right.distributorApplyAt || 0) - Number(left.distributorApplyAt || 0)
    );

  return {
    success: true,
    data: paginate(list, payload),
  };
}

function approveDistributor(state, payload) {
  const { openid } = payload;
  if (!openid) {
    throw new Error('Missing openid');
  }
  const user = state.user_info.find((item) => item && item._openid === openid);
  if (!user) {
    throw new Error('User not found');
  }

  const now = Date.now();
  const nextRole = user.role === 'admin' ? user.role : 'distributor';
  user.distributorStatus = DISTRIBUTOR_STATUS.APPROVED;
  user.distributorApprovedAt = now;
  user.distributorRejectedAt = null;
  user.distributorRejectReason = '';
  user.role = nextRole;
  user.updatedAt = now;

  return { success: true };
}

function rejectDistributor(state, payload) {
  const { openid, reason = '' } = payload;
  if (!openid) {
    throw new Error('Missing openid');
  }
  const user = state.user_info.find((item) => item && item._openid === openid);
  if (!user) {
    throw new Error('User not found');
  }
  if (user.distributorStatus !== DISTRIBUTOR_STATUS.PENDING) {
    throw new Error('Status not allowed');
  }

  const now = Date.now();
  const nextRole = user.role === 'distributor' ? 'user' : user.role;
  user.distributorStatus = DISTRIBUTOR_STATUS.REJECTED;
  user.distributorRejectedAt = now;
  user.distributorRejectReason = reason || '审核拒绝';
  user.role = nextRole;
  user.updatedAt = now;

  return { success: true };
}

function adminManageReport(state, data = {}) {
  requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'overview':
      return getOverview(state);
    case 'distributorOrders':
      return getDistributorOrders(state, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function adminManageDistributor(state, data = {}) {
  requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'list':
      return listDistributors(state, actionPayload);
    case 'approve':
      return approveDistributor(state, actionPayload);
    case 'reject':
      return rejectDistributor(state, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function parseAmount(order) {
  const summary = order.orderSummary || {};
  const raw = summary.totalPayAmount || summary.totalSalePrice || 0;
  const amount = parseFloat(raw);
  return Number.isNaN(amount) ? 0 : amount;
}

function formatAmount(amount) {
  return Number(amount || 0).toFixed(2);
}

function startOfDay(ts) {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function startOfWeek(ts) {
  const date = new Date(ts);
  const day = date.getDay();
  const diff = (day + 6) % 7;
  date.setDate(date.getDate() - diff);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function startOfMonth(ts) {
  const date = new Date(ts);
  date.setDate(1);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function addDays(ts, days) {
  const date = new Date(ts);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

function addMonths(ts, months) {
  const date = new Date(ts);
  date.setMonth(date.getMonth() + months);
  return date.getTime();
}

function formatDate(date, type) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  if (type === 'month') {
    return `${year}-${month}`;
  }
  return `${year}-${month}-${day}`;
}

function initDayMap(startTs, days) {
  const map = new Map();
  for (let i = 0; i < days; i += 1) {
    const date = new Date(startTs + i * 24 * 60 * 60 * 1000);
    const label = formatDate(date, 'day');
    map.set(label, { label, orderCount: 0, salesAmount: 0 });
  }
  return map;
}

function initMonthMap(startTs, months) {
  const map = new Map();
  const startDate = new Date(startTs);
  for (let i = 0; i < months; i += 1) {
    const date = new Date(startDate.getTime());
    date.setMonth(startDate.getMonth() + i);
    const label = formatDate(date, 'month');
    map.set(label, { label, orderCount: 0, salesAmount: 0 });
  }
  return map;
}

export const reportHandlers = {
  adminManageReport,
  adminManageDistributor,
};
