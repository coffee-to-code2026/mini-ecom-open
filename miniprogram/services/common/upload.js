import { demo, shop } from '../platform';

export async function uploadFile(purpose, filePath) {
  if (demo) return { fileID: await demo.save(filePath) };
  const { key, url } = await (await shop()).upload(purpose, filePath);
  return { fileID: purpose === 'evidence' ? key : url };
}
