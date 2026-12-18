import { fetchCategory1List, fetchCategory2List } from './categoryMgr';

export async function fetchAllCategories() {
  const [first, second] = await Promise.all([fetchCategory1List(), fetchCategory2List()]);
  return {
    category1List: first.map((c) => ({ ...c, label: c.category1Name, value: c._id })),
    category2List: second.map((c) => ({ ...c, label: c.category2Name, value: c._id })),
  };
}

export function getCategory1IdValue(category1Id) {
  if (!category1Id) return '';
  if (typeof category1Id === 'string') return category1Id;
  if (typeof category1Id === 'object') return category1Id._id || '';
  return '';
}

/**
 * 根据一级分类ID获取二级分类列表
 * @param {Array} category2List 完整的二级分类列表
 * @param {String} category1Id 一级分类ID
 * @returns {Array} 过滤后的二级分类列表
 */
export function filterCategory2ByCategory1(category2List, category1Id) {
  if (!category1Id) return [];
  return category2List.filter((c2) => getCategory1IdValue(c2.category1Id) === category1Id);
}
