import { newId } from './helpers';
import { OrderStatus } from '../order/orderConfig';

export function refreshCart(state) {
  for (const item of state.cart) {
    const product = state.goods_spu.find((row) => row._id === item.spuId);
    const sku = state.goods_sku.find((row) => row.spuId === item.spuId && row.skuId === item.skuId);
    item.valid = Boolean(product && product.isPutOnSale && sku && sku.stock > 0);
    if (!item.valid) {
      item.isSelected = false;
      continue;
    }
    item.price = sku.price;
    item.thumb = sku.image || product.primaryImage;
    item.title = product.title;
    item.stockQuantity = sku.stock;
  }
}

function manageCart(state, { action, payload = {} }) {
  const goods = payload.goods || payload;
  let row = state.cart.find((item) => item.spuId === goods.spuId && item.skuId === goods.skuId);
  switch (action) {
    case 'add':
    case 'updateQuantity': {
      const quantity = Number(goods.quantity) + (action === 'add' && row ? row.quantity : 0);
      if (!row && action === 'add') {
        row = {
          ...goods,
          _id: newId(state, 'cart'),
          _openid: state.user_info[0]._openid,
          createdAt: Date.now(),
        };
        state.cart.push(row);
        refreshCart(state);
      }
      if (!row || !row.valid) throw new Error('该商品已失效');
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > row.stockQuantity) {
        throw new Error('请选择库存范围内的数量');
      }
      row.quantity = quantity;
      if (action === 'add') row.isSelected = true;
      break;
    }
    case 'updateSelection':
      if (!row || !row.valid) throw new Error('该商品已失效');
      row.isSelected = payload.isSelected;
      break;
    case 'selectAll':
      state.cart.forEach((item) => {
        item.isSelected = item.valid && payload.isSelected;
      });
      break;
    case 'delete':
      state.cart = state.cart.filter((item) => item !== row);
      break;
    case 'clearInvalid':
      state.cart = state.cart.filter((item) => item.valid);
      break;
    default:
      throw new Error('未知购物车操作');
  }
  return { success: true };
}

function manageAddress(state, { action, payload }) {
  const now = Date.now();
  let row = state.address.find((entry) => entry._id === payload._id && entry.isValid);
  if (action === 'add') {
    row = {
      _id: newId(state, 'address'),
      _openid: state.user_info[0]._openid,
      isValid: true,
      createdAt: now,
    };
    state.address.push(row);
  }
  if (!row) throw new Error('收货地址不存在');
  if (action === 'add' || action === 'update') {
    const fields = action === 'add' ? payload : payload.addressData;
    Object.assign(row, fields, { _id: row._id, _openid: row._openid });
    row.fullAddress = row.provinceName + row.cityName + row.districtName + row.detailAddress;
  } else if (action === 'delete') {
    row.isValid = false;
    row.isDefault = false;
  } else if (action === 'setDefault') {
    row.isDefault = true;
  } else {
    throw new Error('未知地址操作');
  }
  if (row.isDefault)
    state.address.forEach((item) => {
      item.isDefault = item === row;
    });
  row.updatedAt = now;
  return { success: true, _id: row._id };
}

function manageComments(state, { action, payload }) {
  if (action !== 'create' || !payload.length) throw new Error('缺少评价');
  const order = state.order.find((row) => row._id === payload[0].orderId);
  if (!order || order.isCommented || order.status !== OrderStatus.COMPLETE)
    throw new Error('订单不可评价');
  for (const comment of payload) {
    state.comments.unshift({ ...comment, _id: newId(state, 'comment'), createdAt: Date.now() });
  }
  order.isCommented = true;
  return { success: true };
}

export const shopHandlers = {
  manageCart,
  manageAddress,
  manageComments,
  login: (state) => ({ code: 0, data: state.user_info[0] }),
  manageUser(state, { action, payload }) {
    if (action !== 'updateInfo') throw new Error('未知资料操作');
    for (const key of ['avatarUrl', 'nickName', 'gender']) {
      if (key in payload) state.user_info[0][key] = payload[key];
    }
    return { success: true };
  },
  generateQRCode: () => ({ code: 202, data: {}, message: '离线体验暂不支持微信小程序码' }),
};
