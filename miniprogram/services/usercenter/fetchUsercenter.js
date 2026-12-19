import { config } from '../../config/index';
import { api, demo, shop, saveProfile, storage, imagePath } from '../platform';
import { dispatchLogin } from '../common/login';
import { OrderStatus } from '../order/orderConfig';

const tags = [
  { orderStatus: OrderStatus.PENDING_PAYMENT, iconName: 'wallet', title: '待付款' },
  { orderStatus: OrderStatus.PENDING_DELIVERY, iconName: 'deliver', title: '待发货' },
  { orderStatus: OrderStatus.PENDING_RECEIPT, iconName: 'package', title: '待收货' },
  { orderStatus: OrderStatus.COMPLETE, iconName: 'comment', title: '已完成' },
];

export async function fetchOrderTagInfos() {
  const counts = demo ? null : await (await shop()).orderCounts();
  const result = await Promise.all(
    tags.map(async (tag) => {
      const status = tag.orderStatus;
      if (!demo)
        return { ...tag, orderNum: counts.find((row) => row.orderStatus === status).orderNum };
      const where = { _openid: storage.getStorageSync('userInfo')._openid, status, deleted: false };
      if (status === OrderStatus.COMPLETE) where.isCommented = false;
      const { total } = await demo.database().collection('order').where(where).count();
      return { ...tag, title: where.isCommented === false ? '待评价' : tag.title, orderNum: total };
    })
  );
  result.push({
    title: '退款/售后',
    iconName: 'exchang',
    orderStatus: 'AFTER_SERVICE',
    orderNum: 0,
  });
  return result;
}

export async function fetchUserInfo() {
  if (demo)
    return storage.getStorageSync('userInfo') ? saveProfile((await demo.run('login')).data) : {};
  if (!config.development && !api.authenticated()) {
    if (api.signedOut()) return {};
    return dispatchLogin();
  }
  await (await shop()).profile();
  return storage.getStorageSync('userInfo');
}

export async function updateUserInfo(fields) {
  const { nickName, gender, avatarUrl } = fields;
  const payload = { nickName, gender, avatarUrl: imagePath(avatarUrl) };
  if (demo) {
    await demo.run('manageUser', { action: 'updateInfo', payload });
    return fetchUserInfo();
  }
  await (await shop()).updateProfile(payload);
  return storage.getStorageSync('userInfo');
}
