import { demo, shop, storage } from '../platform';

export async function fetchUserAddressList() {
  if (!demo) return (await (await shop()).addresses()).map(formatAddressData);
  const user = storage.getStorageSync('userInfo');
  const { data } = await demo.models.address.list({
    filter: { where: { _openid: { $eq: user._openid }, isValid: { $eq: true } } },
    orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
  });
  return data.records.map(formatAddressData);
}

export async function fetchAddressById(id) {
  if (demo) return (await fetchUserAddressList()).find((item) => item.id === id) || null;
  return formatAddressData(await (await shop()).address(id));
}

export async function getDefaultAddress() {
  return (await fetchUserAddressList()).find((item) => item.isDefault) || null;
}

function addressFields(data) {
  const {
    name,
    phone,
    provinceName,
    cityName,
    districtName,
    detailAddress,
    addressTag,
    isDefault,
  } = data;
  return {
    name,
    phone,
    provinceName,
    cityName,
    districtName,
    detailAddress,
    addressTag,
    isDefault: Boolean(isDefault),
    provinceCode: String(data.provinceCode || ''),
    cityCode: String(data.cityCode || ''),
    districtCode: String(data.districtCode || ''),
  };
}

export async function createAddress(data) {
  const payload = addressFields(data);
  if (demo) return demo.run('manageAddress', { action: 'add', payload });
  return (await shop()).addAddress(payload);
}

export async function updateAddress(id, data) {
  const addressData = addressFields(data);
  if (demo)
    return demo.run('manageAddress', { action: 'update', payload: { _id: id, addressData } });
  return (await shop()).updateAddress(id, addressData);
}

export async function deleteAddress(id) {
  const result = demo
    ? await demo.run('manageAddress', { action: 'delete', payload: { _id: id } })
    : await (await shop()).deleteAddress(id);
  if (storage.getStorageSync('selectedAddress')?.id === id)
    storage.removeStorageSync('selectedAddress');
  return result;
}

export async function setDefaultAddress(id) {
  if (demo) return demo.run('manageAddress', { action: 'setDefault', payload: { _id: id } });
  return (await shop()).setDefault(id);
}

function formatAddressData(rawData) {
  return {
    id: rawData.id || rawData._id,
    addressId: rawData.id || rawData._id,
    name: rawData.name,
    phone: rawData.phone,
    phoneNumber: rawData.phone, // 兼容字段
    provinceName: rawData.provinceName,
    provinceCode: rawData.provinceCode,
    cityName: rawData.cityName,
    cityCode: rawData.cityCode,
    districtName: rawData.districtName,
    districtCode: rawData.districtCode,
    detailAddress: rawData.detailAddress,
    fullAddress: rawData.fullAddress,
    address: rawData.fullAddress, // 兼容字段
    addressTag: rawData.addressTag,
    tag: rawData.addressTag, // 兼容字段
    isDefault: rawData.isDefault ? 1 : 0, // 转换为数字格式
    isValid: rawData.isValid,
    createTime: rawData.createdAt || rawData.createTime, // 优先使用 createdAt
    updateTime: rawData.updatedAt || rawData.updateTime,
  };
}
