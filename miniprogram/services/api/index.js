const { createSession } = require('./session');

function createClient(options) {
  const { request, publicGet, ...session } = createSession(options);
  async function changeCatalog(operation) {
    const result = await operation;
    options.onCatalogChange?.();
    return result;
  }
  const get = (path, query) => request('GET', path, query);
  const id = encodeURIComponent;
  const addressPath = (key) => 'addresses/' + id(key);
  const categoryPath = (level) => 'admin/categories/' + id(level);
  const productPath = (key) => 'admin/goods/' + id(key);
  const orderAction = (key, action, body = {}) =>
    request('POST', 'orders/' + id(key) + '/' + action, body, 'orders/' + id(key));
  const fulfill = (key, action, body) => {
    const path = 'admin/orders/' + id(key);
    return request(action === 'logistics' ? 'PUT' : 'POST', path + '/' + action, body, path);
  };
  const review = (key, action, body) => {
    const path = 'admin/after-sales/' + id(key);
    return request('POST', path + '/' + action, body, path);
  };
  return {
    ...session,
    switchTenant(origin, tenant) {
      session.switchTenant(origin, tenant);
      options.onSiteChange?.({ origin, tenant });
    },
    storefront: () => publicGet('home'),
    catalog: () => publicGet('categories'),
    products: (query) => publicGet('goods', query),
    productDetail: (key) => publicGet('goods/' + id(key)),
    comments: (key, query) => publicGet('goods/' + id(key) + '/comments', query),
    commentSummary: (key) => publicGet('goods/' + id(key) + '/comments/summary'),
    stores: () => publicGet('stores'),
    shipping: () => get('orders/shipping'),
    profile: () => get('users/me'),
    updateProfile: (body) => request('PUT', 'users/me', body, 'users/me'),
    addresses: () => get('addresses'),
    address: (key) => get(addressPath(key)),
    addAddress: (body) => request('POST', 'addresses', body, 'addresses'),
    updateAddress: (key, body) => request('PUT', addressPath(key), body, 'addresses'),
    setDefault: (key) => request('PUT', addressPath(key) + '/default', {}, 'addresses'),
    deleteAddress: (key) => request('DELETE', addressPath(key), undefined, 'addresses'),
    cart: () => get('cart'),
    addCart: (skuId, quantity = 1) => request('POST', 'cart', { skuId, quantity }, 'cart'),
    updateCart: (skuId, body) => request('PUT', 'cart/items/' + id(skuId), body, 'cart'),
    selectAll: (isSelected) => request('PUT', 'cart/selection', { isSelected }, 'cart'),
    removeCart: (skuId) => request('DELETE', 'cart/items/' + id(skuId), undefined, 'cart'),
    clearInvalid: () => request('DELETE', 'cart/invalid', undefined, 'cart'),
    createOrder: (body) => changeCatalog(request('POST', 'orders', body, 'cart')),
    orders: (query) => get('orders', query),
    order: (key) => get('orders/' + id(key)),
    orderCounts: () => get('orders/counts'),
    adminOrders: (query) => get('admin/orders', query),
    adminOrder: (key) => get('admin/orders/' + id(key)),
    payOrder: (key, confirm = true) => orderAction(key, 'mock-pay', { confirm }),
    payment: (key) => get('orders/' + id(key) + '/payment'),
    transferCode: (key) => get('orders/' + id(key) + '/transfer-code'),
    submitTransfer: (key, imageId) => orderAction(key, 'transfer', { imageId }),
    transferProof: (imageId) => get('files/transfer/' + id(imageId)),
    reviewTransfer: (key, received) => changeCatalog(fulfill(key, 'review-transfer', { received })),
    cancelOrder: (key, reason = '') => changeCatalog(orderAction(key, 'cancel', { reason })),
    deleteOrder: (key) => request('DELETE', 'orders/' + id(key), undefined, 'orders'),
    confirmReceipt: (key) => orderAction(key, 'confirm'),
    commentOrder: (key, items) => orderAction(key, 'comments', { items }),
    shipOrder: (key, body) => fulfill(key, 'ship', body),
    confirmPickup: (key, remark = '') => fulfill(key, 'pickup', { remark }),
    updateLogistics: (key, body) => fulfill(key, 'logistics', body),
    afterSales: (query) => get('after-sales', query),
    afterSale: (key) => get('after-sales/' + id(key)),
    applyAfterSale: (body) => request('POST', 'after-sales', body, 'after-sales'),
    revokeAfterSale: (key) =>
      request('POST', 'after-sales/' + id(key) + '/revoke', {}, 'after-sales'),
    returnLogistics: (key, body) =>
      request('PUT', 'after-sales/' + id(key) + '/logistics', body, 'after-sales'),
    adminAfterSales: (query) => get('admin/after-sales', query),
    adminAfterSale: (key) => get('admin/after-sales/' + id(key)),
    reviewAfterSale: (key, body) => review(key, 'review', body),
    receiveReturn: (key, body) => review(key, 'receive', body),
    closeAfterSale: (key, remark = '') => review(key, 'close', { remark }),
    refundAfterSale: (key, body = {}) => changeCatalog(review(key, 'mock-refund', body)),
    evidence: (key) => get('files/evidence/' + id(key)),
    reportOverview: () => get('admin/reports/overview'),
    distributorOrders: (key, query) =>
      get('admin/reports/distributors/' + id(key) + '/orders', query),
    distribution: () => get('distribution/me'),
    applyDistribution: () => request('POST', 'distribution/apply', {}, 'distribution/me'),
    setReferrer: (referrerId) =>
      request('PUT', 'distribution/referrer', { referrerId }, 'distribution/me'),
    distributors: (query) => get('admin/distributors', query),
    reviewDistributor: (key, body) =>
      request('POST', 'admin/distributors/' + id(key) + '/review', body, 'admin/distributors'),
    upload: (purpose, filePath) => request('UPLOAD', 'files/' + id(purpose), filePath),
    categories: (level, parentId) => get(categoryPath(level), parentId ? { parentId } : {}),
    addCategory: (level, body) =>
      changeCatalog(request('POST', categoryPath(level), body, categoryPath(level))),
    updateCategory: (level, key, body) =>
      changeCatalog(request('PUT', categoryPath(level) + '/' + id(key), body, categoryPath(level))),
    deleteCategory: (level, key) =>
      changeCatalog(
        request('DELETE', categoryPath(level) + '/' + id(key), undefined, categoryPath(level))
      ),
    goods: (query) => get('admin/goods', query),
    brief: (ids) =>
      ids.length ? get('admin/goods/brief', { ids: ids.join(',') }) : Promise.resolve([]),
    product: (key) => get(productPath(key)),
    addGoods: (body) => changeCatalog(request('POST', 'admin/goods', body, 'admin/goods')),
    updateGoods: (key, body) =>
      changeCatalog(request('PUT', productPath(key), body, productPath(key))),
    deleteGoods: (key) =>
      changeCatalog(request('DELETE', productPath(key), undefined, 'admin/goods')),
    stock: (query) => get('admin/stock', query),
    addStock: (skuId, amount) =>
      changeCatalog(request('POST', 'admin/stock/' + id(skuId), { amount }, 'admin/stock')),
    home: () => get('admin/home'),
    saveHome: (body) => changeCatalog(request('PUT', 'admin/home', body, 'admin/home')),
  };
}

module.exports = { createClient };
