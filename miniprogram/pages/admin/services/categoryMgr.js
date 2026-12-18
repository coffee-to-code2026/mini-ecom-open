import { demo, shop, api, imagePath } from '../../../services/platform';

async function list(level, category1Id) {
  if (demo) return (await demo.admin('Category', 'listCategory' + level, { category1Id })).list;
  const rows = await (await shop()).categories(level, category1Id);
  return rows.map(({ id, name, thumbnail, parentId }) => ({
    _id: id,
    thumbnail: api.imageUrl(thumbnail),
    ...(level === 1 ? { category1Name: name } : { category2Name: name, category1Id: parentId }),
  }));
}

async function save(level, data) {
  const { id, thumbnail, category1Id } = data;
  if (demo) {
    const result = await demo.admin(
      'Category',
      (id ? 'update' : 'create') + 'Category' + level,
      data
    );
    return id || result.id;
  }
  const client = await shop();
  const body = {
    name: level === 1 ? data.category1Name : data.category2Name,
    thumbnail: imagePath(thumbnail || ''),
  };
  if (level === 2) body.parentId = category1Id;
  const row = id
    ? await client.updateCategory(level, id, body)
    : await client.addCategory(level, body);
  return row.id;
}

async function remove(level, id) {
  if (demo) return demo.admin('Category', 'deleteCategory' + level, { id });
  return (await shop()).deleteCategory(level, id);
}

export const fetchCategory1List = () => list(1);
export const fetchCategory2List = (category1Id = '') => list(2, category1Id);
export const createCategory1 = (data) => save(1, data);
export const createCategory2 = (data) => save(2, data);
export const updateCategory1 = createCategory1;
export const updateCategory2 = createCategory2;
export const deleteCategory1 = (id) => remove(1, id);
export const deleteCategory2 = (id) => remove(2, id);
