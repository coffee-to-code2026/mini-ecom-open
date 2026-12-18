/**
 * 获取cdn裁剪后链接
 *
 * @param {string} url 基础链接
 * @param {number} width 宽度，单位px
 * @param {number} [height] 可选，高度，不填时与width同值
 */
const cosThumb = (url, width, height = width) => {
  if (!url) {
    return url;
  }

  if (
    /^(?:(?:https?:\/\/[^/]+)?\/(?:assets\/mock|uploads)\/|wxfile:\/\/|http:\/\/(?:usr|tmp)\/)/.test(
      url
    ) ||
    url.indexOf('?') > -1
  ) {
    return url;
  }

  if (url.indexOf('http://') === 0) {
    url = url.replace('http://', 'https://');
  }

  if (url.includes('://') && !/^https?:/.test(url)) {
    return url;
  }

  return `${url}?imageMogr2/thumbnail/${~~width}x${~~height}`;
};

module.exports = { cosThumb };
