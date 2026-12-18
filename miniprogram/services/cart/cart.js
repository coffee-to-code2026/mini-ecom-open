import { api, demo, shop } from '../platform';

export async function fetchCartList(openId) {
  if (demo) {
    const { data } = await demo.models.cart.list({
      filter: { where: { _openid: { $eq: openId } } },
    });
    return data.records;
  }
  const items = await (await shop()).cart();
  return items.map((item) => ({
    ...item,
    _id: item.id,
    thumb: api.imageUrl(item.thumb),
    price: item.priceCents / 100,
  }));
}

export async function addCart(_openId, goods) {
  if (demo) return demo.run('manageCart', { action: 'add', payload: { goods } });
  return (await shop()).addCart(goods.skuId, Number(goods.quantity));
}

export async function selectGoods(_openId, spuId, skuId, isSelected) {
  if (demo)
    return demo.run('manageCart', {
      action: 'updateSelection',
      payload: { spuId, skuId, isSelected },
    });
  return (await shop()).updateCart(skuId, { isSelected });
}

export async function selectAllGoods(_openId, isSelected) {
  if (demo) return demo.run('manageCart', { action: 'selectAll', payload: { isSelected } });
  return (await shop()).selectAll(isSelected);
}

export async function changeQuantity(_openId, spuId, skuId, quantity) {
  if (demo)
    return demo.run('manageCart', {
      action: 'updateQuantity',
      payload: { spuId, skuId, quantity },
    });
  return (await shop()).updateCart(skuId, { quantity: Number(quantity) });
}

export async function deleteGoods(_openId, spuId, skuId) {
  if (demo) return demo.run('manageCart', { action: 'delete', payload: { spuId, skuId } });
  return (await shop()).removeCart(skuId);
}

export async function clearInvalidGoods() {
  if (demo) return demo.run('manageCart', { action: 'clearInvalid' });
  return (await shop()).clearInvalid();
}
