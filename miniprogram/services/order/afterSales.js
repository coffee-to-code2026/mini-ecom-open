import { demo, shop } from '../platform';
import { goodsView, listView } from './view';

function saleView(row) {
  const goods = row.items.map((item) => ({ ...goodsView(item), refundQuantity: item.quantity }));
  const history = (row.history || []).map((event) => ({
    ...event,
    time: Date.parse(event.createdAt),
    operator: event.role,
  }));
  const audit = history.find((item) => ['APPROVE', 'REJECT'].includes(item.action));
  const refund = history.find((item) => item.action === 'REFUND');
  return {
    ...row,
    _id: row.id,
    goods,
    history,
    quantity: goods.reduce((n, item) => n + item.quantity, 0),
    createdAt: Date.parse(row.createdAt),
    updatedAt: Date.parse(row.updatedAt),
    amount: (row.refundedAmountCents || row.approvedAmountCents || row.applyAmountCents) / 100,
    applyAmount: row.applyAmountCents / 100,
    audit: audit && {
      ...audit,
      reply: audit.remark,
      approvedAmount: row.approvedAmountCents === null ? undefined : row.approvedAmountCents / 100,
    },
    refund: refund && { ...refund, amount: row.refundedAmountCents / 100 },
  };
}

export async function saleList(query, admin = false) {
  const client = await shop();
  const filters = { ...query };
  if (Number(filters.status) === -1) delete filters.status;
  const page = admin ? await client.adminAfterSales(filters) : await client.afterSales(filters);
  return listView(page, saleView);
}

// 历史页面以展示单号跳转，只有精确匹配当前用户可见的记录才能取其 ID。
export async function saleId(rightsNo, admin = false) {
  if (!rightsNo) throw new Error('缺少售后单号');
  const { list } = await saleList({ keyword: rightsNo }, admin);
  const match = list.find((row) => row.rightsNo === rightsNo);
  if (!match) throw new Error('未找到售后单');
  return match.id;
}

export async function saleDetail(rightsNo, id, admin = false) {
  const key = id || (await saleId(rightsNo, admin));
  const client = await shop();
  const row = admin ? await client.adminAfterSale(key) : await client.afterSale(key);
  const result = saleView(row);
  // 凭证只在当前详情页内存中解码，避免把大段 base64 传给视图层。
  const proofs = await Promise.all(row.images.map((image) => client.evidence(image)));
  result.images = [];
  try {
    for (const { base64 } of proofs)
      result.images.push(wx.createBufferURL(wx.base64ToArrayBuffer(base64)));
    return result;
  } catch (error) {
    releaseProofs(result);
    throw error;
  }
}

export function releaseProofs(detail) {
  if (demo || !detail?.images) return;
  for (const url of detail.images) wx.revokeBufferURL(url);
}
