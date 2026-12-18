const minute = 60000;
const ttl = {
  home: 5 * minute,
  categories: 30 * minute,
  recommendations: 2 * minute,
  goods: 2 * minute,
};
const maxAge = 24 * 60 * minute;
const maxLength = 240000;
const maxEntries = 16;

function validData(kind, data) {
  const goods = (list) =>
    Array.isArray(list) && list.every((item) => typeof item?.spuId === 'string');
  switch (kind) {
    case 'home':
      return (
        Array.isArray(data?.swiper) &&
        data.swiper.every((item) => typeof item?.image === 'string') &&
        Array.isArray(data.tabList) &&
        data.tabList.every((tab) => Array.isArray(tab?.spuIds))
      );
    case 'categories':
      return (
        Array.isArray(data) && data.every((row) => row?.groupId && Array.isArray(row.children))
      );
    case 'recommendations':
      return goods(data?.nextList) && typeof data.isLastPage === 'boolean';
    case 'goods':
      return goods(data?.spuList) && Number.isInteger(data.totalCount) && data.totalCount >= 0;
    default:
      return false;
  }
}

function usable(entry) {
  const age = Date.now() - entry.time;
  return age >= 0 && age < maxAge;
}

export function createCatalogCache({ origin, tenant }, storage) {
  const bucket = 'shop:catalog:v1:' + JSON.stringify([origin.replace(/\/$/, ''), tenant]);
  const pending = new Map();
  let entries;
  let disabled = false;

  function storageFailed(error) {
    console.warn('目录缓存不可用', error);
    disabled = true;
    entries = [];
    try {
      storage.removeStorageSync(bucket);
    } catch (cause) {
      console.warn('清理目录缓存失败', cause);
    }
  }

  function restore() {
    try {
      const raw = storage.getStorageSync(bucket);
      if (raw === '' || raw == null) return [];
      if (typeof raw !== 'string' || raw.length > maxLength)
        throw new Error('目录缓存大小或类型错误');
      const rows = JSON.parse(raw);
      if (
        !Array.isArray(rows) ||
        rows.length > maxEntries ||
        !rows.every(
          (row) =>
            typeof row?.key === 'string' &&
            Number.isFinite(row.time) &&
            validData(row.kind, row.data)
        )
      ) {
        throw new Error('目录缓存格式错误');
      }
      return rows.filter(usable);
    } catch (error) {
      storageFailed(error);
      return [];
    }
  }

  function save(kind, key, data) {
    if (disabled) return;
    const rows = entries.filter((row) => row.key !== key && usable(row));
    const entry = { kind, key, data, time: Date.now() };
    if (validData(kind, data) && JSON.stringify([entry]).length <= maxLength) rows.unshift(entry);
    rows.length = Math.min(rows.length, maxEntries);
    let serialized = JSON.stringify(rows);
    while (serialized.length > maxLength) {
      rows.pop();
      serialized = JSON.stringify(rows);
    }
    try {
      storage.setStorageSync(bucket, serialized);
      entries = rows;
    } catch (error) {
      storageFailed(error);
    }
  }

  function resource(kind, query, fetch) {
    const key = JSON.stringify([kind, query]);
    const persistent = !query.keyword && (!query.pageNum || query.pageNum === 1);
    if (!entries) entries = restore();
    const entry =
      persistent && entries.find((row) => row.key === key && row.kind === kind && usable(row));
    return {
      data: entry?.data,
      fresh: Boolean(entry && !pending.has(key) && Date.now() - entry.time < ttl[kind]),
      refresh(force = false) {
        if (!force && pending.has(key)) return pending.get(key);
        const request = fetch()
          .then((data) => {
            // 强刷、写入或切站后，之前的结果不能再交给页面或写回磁盘。
            if (pending.get(key) !== request) throw new Error('目录已变化，请刷新');
            if (persistent) save(kind, key, data);
            return data;
          })
          .finally(() => {
            if (pending.get(key) === request) pending.delete(key);
          });
        pending.set(key, request);
        return request;
      },
    };
  }

  function clear() {
    pending.clear();
    entries = [];
    try {
      storage.removeStorageSync(bucket);
    } catch (error) {
      storageFailed(error);
    }
  }

  return { resource, clear };
}
