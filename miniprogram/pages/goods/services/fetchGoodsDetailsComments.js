import { fetchCommentsCount } from './comments/fetchCommentsCount';
import { fetchComments } from './comments/fetchComments';

export const getGoodsDetailsCommentsCount = fetchCommentsCount;

export async function getGoodsDetailsCommentsList(spuId) {
  const { commentList } = await fetchComments({ spuId, pageSize: 1 });
  const homePageComments = commentList.map((item) => ({
    ...item,
    specInfo: item.goods.specInfo || null,
  }));
  return { homePageComments };
}
