import { demo, shop } from '../platform';
import { runtimeConfig } from '../../config/index';
import { saleId } from './afterSales';

export async function updateLogistics(params) {
  if (demo) return demo.run('manageAfterService', { action: 'updateLogistics', payload: params });
  const { rightsNo, logisticsCompanyCode, logisticsCompanyName, logisticsNo, remark } = params;
  const key = await saleId(rightsNo);
  return (await shop()).returnLogistics(key, {
    companyCode: logisticsCompanyCode,
    companyName: logisticsCompanyName,
    logisticsNo,
    remark,
  });
}

export async function getDeliverCompanyList() {
  return { data: runtimeConfig.logistics.companies };
}

export async function fetchLogisticsTrack(params) {
  if (demo) return (await demo.run('getLogisticsTrack', params)).data;
  return {
    nodes: [
      {
        title: '物流轨迹尚未接入',
        desc: '可复制运单号向承运商查询',
        date: '',
        icon: 'indent_close',
      },
    ],
  };
}
