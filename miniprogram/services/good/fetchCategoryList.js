import { api, demo, catalog } from '../platform';
/**
 * 获取所有记录 (循环分页)
 * @param {string} modelName
 */
async function fetchAllFromModel(modelName) {
  const app = demo;
  const MAX_LIMIT = 200; // 数据模型单次最大通常较大，或者先设置一个较大值
  let allRecords = [];
  let pageNumber = 1;
  let hasMore = true;

  while (hasMore) {
    const { data } = await app.models[modelName].list({
      pageNumber,
      pageSize: MAX_LIMIT,
      filter: {
        where: {},
      },
    });

    const records = data.records || [];
    allRecords = allRecords.concat(records);

    hasMore = records.length === MAX_LIMIT;
    pageNumber++;
  }

  return allRecords;
}

/** 获取商品列表 */
async function fetchOffline() {
  try {
    // 离线快照按 category1Id 关联两级分类。
    const [c1List, c2List] = await Promise.all([
      fetchAllFromModel('category1'),
      fetchAllFromModel('category2'),
    ]);

    // 2. 组装数据为 3 层结构
    // Level 0: 一级分类 (SideBar)
    // Level 1: 分组头 (同名一级分类)
    // Level 2: 二级分类 (Grid Item)
    const result = c1List.map((c1) => {
      // 筛选关联的子分类
      // category2 通过 category1Id 关联 category1
      const subItems = c2List
        .filter((c2) => {
          if (!c2.category1Id) return false;
          // 兼容关联字段可能是对象(ref)或字符串(id)
          const refId = typeof c2.category1Id === 'object' ? c2.category1Id._id : c2.category1Id;
          return refId === c1._id;
        })
        .map((c2) => {
          // 确保 thumbnail 是字符串（不再 fallback 到 c1.thumbnail）
          let thumbnailUrl = c2.thumbnail || '';
          if (typeof thumbnailUrl === 'object' && thumbnailUrl !== null) {
            // 如果是对象，尝试提取 url 或 fileID 等常见属性
            thumbnailUrl =
              thumbnailUrl.url || thumbnailUrl.fileID || thumbnailUrl.tempFileURL || '';
          }

          return {
            groupId: c2._id,
            name: c2.category2Name,
            thumbnail: thumbnailUrl,
          };
        });

      return {
        groupId: c1._id,
        name: c1.category1Name,
        thumbnail: c1.thumbnail,
        children: [
          {
            groupId: c1._id + '_sub',
            name: c1.category1Name, // 分组标题
            children: subItems,
          },
        ],
      };
    });

    return result;
  } catch (err) {
    console.error('Fetch category models failed', err);
    return [];
  }
}

/** 获取商品列表 */
export function getCategoryList() {
  if (api) return api.catalog().then(catalog.categories);
  return fetchOffline();
}
