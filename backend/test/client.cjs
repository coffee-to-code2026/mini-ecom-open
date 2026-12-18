const assert = require('node:assert/strict');
const { createClient } = require('../../miniprogram/services/api');

// 保留客户端的真实序列化、会话和错误处理，仅把微信网络 API 替换为 Node HTTP。
function network() {
  return {
    showToast() {},
    request({ url, method, header, data, success, fail }) {
      const target = new URL(url);
      if (method === 'GET' && data) target.search = new URLSearchParams(data).toString();
      fetch(target, {
        method,
        headers: { ...header, 'content-type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify(data),
      })
        .then(async (r) =>
          success({
            statusCode: r.status,
            header: Object.fromEntries(r.headers),
            data: await r.json(),
          })
        )
        .catch(fail);
    },
    uploadFile({ url, name, header, filePath, success, fail }) {
      const body = new FormData();
      body.append(name, new Blob([filePath], { type: 'image/png' }), 'upload.png');
      fetch(url, { method: 'POST', headers: header, body })
        .then(async (r) => success({ statusCode: r.status, data: await r.text() }))
        .catch(fail);
    },
  };
}

function client(origin) {
  return createClient({ origin, tenant: 'local', wx: network() });
}

function rejects(promise, status) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.status, status, error.message);
    assert(error.code && error.message && error.requestId);
    return true;
  });
}

module.exports = { client, rejects, network };
