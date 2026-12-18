import { uploadFile } from '../services/common/upload';
import { api, imagePath } from '../services/platform';

export function uploadImages(files = [], folder = 'evidence') {
  const purpose = folder === 'evidence' ? 'evidence' : 'catalog';
  return Promise.all(
    files.map(async (file) => {
      const url = file.url || file.path || file.tempFilePath;
      if (!url) throw new Error('缺少待上传图片');
      const path = imagePath(url);
      if (purpose === 'catalog' && /^\/(assets\/mock|uploads\/catalog)\//.test(path)) return url;
      const result = await uploadFile(purpose, url);
      return purpose === 'catalog' && api ? api.imageUrl(result.fileID) : result.fileID;
    })
  );
}
