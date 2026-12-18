import { demo, shop, api } from '../../../services/platform';
import { listView } from '../../../services/order/view';

export async function fetchDistributorList({
  page = 1,
  pageSize = 20,
  status = 'ALL',
  keyword = '',
}) {
  const query = { page, pageSize, status, keyword };
  if (demo) return demo.admin('Distributor', 'list', query);
  const result = await (await shop()).distributors(query);
  return listView(result, (row) => ({
    ...row,
    _openid: row.id,
    avatarUrl: api.imageUrl(row.avatarUrl),
    distributorApplyAt: row.appliedAt && Date.parse(row.appliedAt),
    distributorRejectReason: row.rejectReason,
  }));
}

export async function approveDistributor(id, applicationId) {
  if (demo) return demo.admin('Distributor', 'approve', { openid: id });
  return (await shop()).reviewDistributor(id, { applicationId, status: 'APPROVED' });
}

export async function rejectDistributor(id, reason, applicationId) {
  if (demo) return demo.admin('Distributor', 'reject', { openid: id, reason });
  return (await shop()).reviewDistributor(id, { applicationId, status: 'REJECTED', reason });
}
