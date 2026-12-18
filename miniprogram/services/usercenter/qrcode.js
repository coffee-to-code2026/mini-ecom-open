import { demo, shop } from '../platform';

export async function applyDistributor() {
  if (demo) return { message: (await demo.run('generateQRCode')).message };
  return (await shop()).applyDistribution();
}

export async function setReferrer(id) {
  return (await shop()).setReferrer(id);
}
