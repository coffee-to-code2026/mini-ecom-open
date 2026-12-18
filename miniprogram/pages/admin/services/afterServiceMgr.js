import { config } from '../../../config/index';
import { demo, shop } from '../../../services/platform';
import { cents } from '../../../services/order/view';
import { saleId, saleDetail, saleList } from '../../../services/order/afterSales';

export async function fetchAdminAfterServices({
  page = 1,
  pageSize = 20,
  status = 'ALL',
  keyword = '',
}) {
  const query = { page, pageSize, status, keyword };
  if (demo) return demo.admin('AfterService', 'list', query);
  return saleList(query, true);
}

export async function fetchAdminAfterServiceDetail({ rightsNo, id }) {
  if (demo) return demo.admin('AfterService', 'detail', { rightsNo, id });
  return saleDetail(rightsNo, id, true);
}

async function review(action, payload) {
  if (demo) return demo.admin('AfterService', action, payload);
  const { rightsNo, remark, amount, approvedAmount, items } = payload;
  const client = await shop();
  const id = payload.id || (await saleId(rightsNo, true));
  switch (action) {
    case 'approve':
    case 'reject':
      return client.reviewAfterSale(id, {
        approve: action === 'approve',
        remark,
        approvedAmountCents: approvedAmount === undefined ? undefined : cents(approvedAmount),
      });
    case 'confirmReceive':
    case 'markAbnormal':
      return client.receiveReturn(id, { abnormal: action === 'markAbnormal', items, remark });
    case 'refund':
      if (!config.development) throw new Error('微信退款尚未接入');
      return client.refundAfterSale(id, {
        amountCents: amount === undefined ? undefined : cents(amount),
        remark,
      });
    case 'close':
      return client.closeAfterSale(id, remark);
  }
}

export const approveAfterService = (payload) => review('approve', payload);
export const rejectAfterService = (payload) => review('reject', payload);
export const confirmAfterServiceReceive = (payload) => review('confirmReceive', payload);
export const markAfterServiceAbnormal = (payload) => review('markAbnormal', payload);
export const refundAfterService = (payload) => review('refund', payload);
export const closeAfterService = (payload) => review('close', payload);
