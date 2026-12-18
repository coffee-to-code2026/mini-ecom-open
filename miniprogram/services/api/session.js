function apiError(code, message, fields = {}) {
  return Object.assign(new Error(message), fields, { code });
}

function site(origin, tenant) {
  if (
    typeof origin !== 'string' ||
    !/^https?:\/\/[\w.-]+(:\d{1,5})?\/?$/.test(origin) ||
    typeof tenant !== 'string' ||
    !tenant.trim()
  ) {
    throw new Error('请提供 API 站点和租户标识');
  }
  return { origin: origin.replace(/\/$/, ''), tenant };
}

function responseData(response) {
  const status = response.statusCode;
  let body = response.data;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (cause) {
      throw apiError('INVALID_RESPONSE', '服务响应格式异常', { status, cause });
    }
  }
  if (status >= 200 && status < 300) return body;
  throw apiError(body?.code || 'HTTP_ERROR', body?.message || '请求失败', {
    status,
    requestId: body?.requestId,
  });
}

function createSession(options) {
  const platform = options.wx || wx;
  let config = site(options.origin, options.tenant);
  let current = null;
  let assetsVersion = '';

  function receive(siteAtStart, resolve) {
    return (response) => {
      if (siteAtStart === config) {
        const headers = response.header || {};
        const name = Object.keys(headers).find(
          (key) => key.toLowerCase() === 'x-mock-assets-version'
        );
        const version = name && headers[name];
        assetsVersion =
          typeof version === 'string' && /^[a-f0-9]{16}$/.test(version) ? version : '';
      }
      resolve(response);
    };
  }

  function check(session) {
    if (current !== session) throw apiError('SESSION_CHANGED', '登录身份已切换');
  }

  function invoke(session, method, args) {
    check(session);
    return new Promise((resolve, reject) => {
      platform[method]({
        ...args,
        success: method === 'request' ? receive(config, resolve) : resolve,
        fail: (cause) => reject(apiError('NETWORK_ERROR', cause.errMsg || '请求失败', { cause })),
      });
    }).then(
      (result) => {
        check(session);
        return result;
      },
      (error) => {
        check(session);
        throw error;
      }
    );
  }

  async function authenticate(session) {
    const { account } = session;
    const dev = account !== undefined;
    const data = dev ? { account } : { code: (await invoke(session, 'login', {})).code };
    const response = await invoke(session, 'request', {
      url: session.origin + '/api/v1/auth/' + (dev ? 'dev-login' : 'wechat'),
      method: 'POST',
      data,
    });
    check(session);
    const result = responseData(response);
    if (
      result?.tenant !== session.tenant ||
      !result.accessToken ||
      !result.user?.id ||
      (session.userId && session.userId !== result.user.id)
    ) {
      throw apiError('IDENTITY_MISMATCH', '登录用户或租户不匹配');
    }
    session.userId = result.user.id;
    // 即使服务器两次返回相同的令牌，凭证对象仍能区分迟到的 401。
    session.credential = { token: result.accessToken };
    return result.user;
  }

  function renew(session) {
    if (!session.pending) {
      session.pending = authenticate(session)
        .catch((error) => {
          if (current === session) current = null;
          throw error;
        })
        .finally(() => {
          session.pending = null;
        });
    }
    return session.pending;
  }

  function login(account) {
    current = { ...config, account };
    return renew(current);
  }

  async function send(session, method, path, data, retried = false) {
    if (session.pending) await session.pending;
    check(session);
    const credential = session.credential;
    const args = {
      url: session.origin + '/api/v1/' + path,
      header: { Authorization: 'Bearer ' + credential.token },
    };
    const response =
      method === 'UPLOAD'
        ? await invoke(session, 'uploadFile', { ...args, filePath: data, name: 'file' })
        : await invoke(session, 'request', { ...args, method, data });
    check(session);
    try {
      return responseData(response);
    } catch (error) {
      if (error.status !== 401 || retried) throw error;
      if (credential === session.credential) {
        try {
          await renew(session);
        } catch (cause) {
          if (method === 'GET' || cause.code === 'SESSION_CHANGED') throw cause;
          error.loginError = cause;
          throw error;
        }
      }
      check(session);
      if (method !== 'GET') throw error;
      return send(session, method, path, data, true);
    }
  }

  async function request(method, path, data, refreshPath) {
    const session = current;
    try {
      if (!session) throw apiError('UNAUTHORIZED', '请先登录', { status: 401 });
      const result = await send(session, method, path, data);
      check(session);
      return result;
    } catch (error) {
      if (error.code === 'SESSION_CHANGED') throw error;
      if (current) check(session);
      if (error.status === 403 || error.status === 409 || method === 'UPLOAD') {
        const title = error.status === 403 ? '权限不足' : error.message;
        platform.showToast({ title, icon: 'none' });
      }
      if (error.status === 409 && refreshPath) {
        try {
          const latest = await send(session, 'GET', refreshPath);
          check(session);
          if (options.onConflict) await options.onConflict(error, latest);
        } catch (refreshError) {
          if (refreshError.code === 'SESSION_CHANGED') throw refreshError;
          error.refreshError = refreshError;
        }
      }
      throw error;
    }
  }

  async function publicGet(path, data) {
    const siteAtStart = config;
    const result = await new Promise((resolve, reject) => {
      platform.request({
        url: siteAtStart.origin + '/api/v1/' + path,
        method: 'GET',
        data,
        success: receive(siteAtStart, resolve),
        fail: (cause) => reject(apiError('NETWORK_ERROR', cause.errMsg || '请求失败', { cause })),
      });
    });
    if (siteAtStart !== config) throw apiError('SESSION_CHANGED', '商户已切换');
    return responseData(result);
  }

  function imageUrl(path) {
    if (assetsVersion && /^\/assets\/mock\/[\w.-]+\.png$/.test(path)) {
      return config.origin + path + '?v=' + assetsVersion;
    }
    return /^\/(assets\/mock|uploads)\//.test(path) ? config.origin + path : path;
  }

  return {
    request,
    publicGet,
    authenticated: () => Boolean(current?.credential),
    login,
    imageUrl,
    imagePath(url) {
      if (!url || !url.startsWith(config.origin + '/')) return url;
      const path = url.slice(config.origin.length);
      return path.replace(/^(\/assets\/mock\/[\w.-]+\.png)\?v=[a-f0-9]{16}$/, '$1');
    },
    logout() {
      current = null;
    },
    switchTenant(origin, tenant) {
      current = null;
      config = site(origin, tenant);
      assetsVersion = '';
    },
    preview(path) {
      const url = imageUrl(path);
      return platform.previewImage({ current: url, urls: [url] });
    },
  };
}

module.exports = { createSession };
