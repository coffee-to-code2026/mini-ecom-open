import { api, demo, catalog } from '../../../../services/platform';
/** 获取商品评论 */
export async function fetchComments(params) {
  const { spuId, page = 1, pageSize = 10, queryType = 'all' } = params;
  if (api) return catalog.comments(await api.comments(spuId, { page, pageSize, queryType }));
  const app = demo;

  const where = {
    spuId: { $eq: `${spuId}` },
  };

  // 根据 queryType 构建查询条件
  switch (queryType) {
    case 'good': // 好评 >= 4
      where.commentScore = { $gte: 4 };
      break;
    case 'middle': // 中评 3
      where.commentScore = { $eq: 3 };
      break;
    case 'bad': // 差评 <= 2
      where.commentScore = { $lte: 2 };
      break;
    case 'image': // 有图
      // 数据结构: commentResources: [{ type: 'image', src: '...' }]
      where.commentResources = { $nempty: true };
      break;
    default:
      break;
  }

  try {
    const res = await app.models.comments.list({
      filter: { where },
      pageSize,
      pageNumber: page,
      getCount: true,
      orderBy: [{ createdAt: 'desc' }],
    });

    const records = res?.data?.records || [];
    const total = res?.data?.total || 0;

    return {
      commentList: records.map((item) => ({
        spuId: item.spuId,
        skuId: item.skuId || null,
        specs: item.specs || null,
        commentContent: item.commentContent || '暂无评论',
        commentScore: item.commentScore || 5,
        userName: item.userName || '微信用户',
        userHeadUrl: item.userHeadUrl || '',
        commentResources: item.commentResources || [],
        isAnonymity: item.isAnonymity || false,
        commentTime: item.createdAt,
        isAutoComment: item.isAutoComment || false,
        sellerReply: item.sellerReply || '',
        goods: item.goods || {},
        commentId: item._id,
      })),
      total,
    };
  } catch (error) {
    console.error('Fetch comments failed:', error);
    return {
      commentList: [],
      total: 0,
    };
  }
}
