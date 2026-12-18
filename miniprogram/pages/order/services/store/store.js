import { api, catalog, demo } from '../../../../services/platform';

export async function fetchStoreList() {
  if (api) return catalog.stores(await api.stores());
  const { data } = await demo.database().collection('store').where({ status: 1 }).get();
  return data.map((item) => ({ ...item, address: item.geoLoc?.address || item.address || '' }));
}
