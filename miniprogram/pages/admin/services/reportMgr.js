import { demo, shop } from '../../../services/platform';
import { listView, orderView, yuan } from '../../../services/order/view';

function amounts(row) {
  return {
    ...row,
    salesAmount: yuan(row.salesAmountCents),
    refundedAmount: yuan(row.refundedAmountCents),
    netAmount: yuan(row.netAmountCents),
  };
}

export async function fetchReportOverview() {
  if (demo) return demo.admin('Report', 'overview');
  const { summary, dayRows, monthRows } = await (await shop()).reportOverview();
  return {
    summary: {
      day: amounts(summary.day),
      week: amounts(summary.week),
      month: amounts(summary.month),
    },
    dayRows: dayRows.map(amounts),
    monthRows: monthRows.map(amounts),
  };
}

export async function fetchDistributorOrders({ openid, page = 1, pageSize = 20 }) {
  if (demo) return demo.admin('Report', 'distributorOrders', { openid, page, pageSize });
  return listView(await (await shop()).distributorOrders(openid, { page, pageSize }), orderView);
}
