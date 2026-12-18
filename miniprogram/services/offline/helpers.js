export function newId(state, prefix) {
  state.sequence += 1;
  return prefix + '-' + Date.now().toString(36) + '-' + state.sequence;
}

export function paginate(rows, { page = 1, pageSize = 20 } = {}) {
  const start = (page - 1) * pageSize;
  return { list: rows.slice(start, start + Number(pageSize)), total: rows.length, page, pageSize };
}

export function getCurrentUser(state) {
  const user = state.user_info[0];
  if (!user || !user._openid) throw new Error('User not logged in');
  return user;
}

export function requireAdmin(state) {
  const user = getCurrentUser(state);
  if (user.role !== 'admin') throw new Error('Permission denied');
  return { openId: user._openid, nickName: user.nickName || '管理员' };
}

export function findOrder(state, orderId) {
  return state.order.find((order) => order._id === orderId && !order.deleted);
}
