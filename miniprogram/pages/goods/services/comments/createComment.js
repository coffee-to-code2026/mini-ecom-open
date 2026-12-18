import { demo, shop } from '../../../../services/platform';

export async function createCommentsBatch(commentList) {
  if (demo) return demo.run('manageComments', { action: 'create', payload: commentList });
  const items = commentList.map(
    ({
      skuId,
      commentContent,
      commentScore,
      serviceScore,
      logisticsScore,
      isAnonymity,
      commentResources,
    }) => ({
      skuId,
      commentContent,
      commentScore,
      serviceScore,
      logisticsScore,
      isAnonymity,
      images: (commentResources || []).map((file) => file.src),
    })
  );
  return (await shop()).commentOrder(commentList[0].orderId, items);
}

export function createComment(data) {
  return createCommentsBatch([data]);
}
