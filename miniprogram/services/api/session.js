const { wechatSession, expiresAt, maxIdle } = require('./wechatSession');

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
  const storeFor = (site) =>
    options.wechatAppId && wechatSession(platform, site, options.wechatAppId);
  let store = storeFor(config);
  const saved = store?.read();
  let signedOut = Boolean(saved?.signedOut);
  let current = saved?.credential ? saved : null;
  let assetsVersion = '';

  function clearSession(exit = false) {
    current = null;
    signedOut = Boolean(store && exit);
    store?.save(signedOut ? { signedOut: true } : null);
    options.onSessionClear?.();
  }

  function active() {
    if (current?.activeAt != null && Date.now() - current.activeAt >= maxIdle) clearSession();
    return current;
  }

  function touch(session) {
    // 同一分钟内的并发请求合并为一次同步存储写入。
    if (session.activeAt != null && Date.now() - session.activeAt >= 60000) {
      store.remember(session);
    }
  }

  function acceptProfile(session, user) {
    check(session);
    if (!user?.id || user.id !== session.userId) {
      clearSession();
      throw apiError('IDENTITY_MISMATCH', '登录用户或租户不匹配');
    }
    session.user = user;
    session.restored = false;
    signedOut = false;
    if (session.account === undefined) store?.remember(session);
    options.onProfile?.(user);
    return user;
  }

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
    const token = result.accessToken;
    session.credential = { token, expiresAt: store && !dev ? expiresAt(platform, token) : null };
    return acceptProfile(session, result.user);
  }

  function renew(session) {
    if (!session.pending) {
      session.pending = authenticate(session)
        .catch((error) => {
          if (current === session) {
            if (error.code === 'IDENTITY_MISMATCH') clearSession(signedOut);
            else if (store && session.credential) session.credential.expiresAt = 0;
            else current = null;
          }
          throw error;
        })
        .finally(() => {
          session.pending = null;
        });
    }
    return session.pending;
  }

  function login(account) {
    if (current) clearSession();
    current = { ...config, account };
    return renew(current);
  }

  function needsRenewal(session) {
    const expiry = session.credential?.expiresAt;
    return expiry != null && expiry <= Date.now() + 5 * 60000;
  }

  // 冷启动只校验一次缓存身份。加购、购物车和个人中心共用这次恢复。
  async function resume() {
    const session = active();
    if (!session) return;
    if (session.recovery) return session.recovery;
    if (session.pending) return session.pending;
    if (session.restored) options.onProfile?.(session.user);
    if (needsRenewal(session)) return renew(session);
    if (session.restored) {
      session.recovery = send(session, 'GET', 'users/me')
        .then((user) => acceptProfile(session, user))
        .finally(() => {
          session.recovery = null;
        });
      return session.recovery;
    }
    touch(session);
    return session.user;
  }

  async function send(session, method, path, data, retried = false) {
    if (session.pending) await session.pending;
    else if (!retried && needsRenewal(session)) await renew(session);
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
    const session = active();
    try {
      if (!session) throw apiError('UNAUTHORIZED', '请先登录', { status: 401 });
      if (session.restored || session.recovery) await resume();
      check(session);
      const result = await send(session, method, path, data);
      check(session);
      if (path === 'users/me' && (store || options.onProfile)) acceptProfile(session, result);
      else touch(session);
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
    authenticated: () => Boolean(active()?.credential && !current.restored),
    hasSession: () => Boolean(active()),
    signedOut: () => signedOut,
    resume,
    login,
    imageUrl,
    imagePath(url) {
      if (!url || !url.startsWith(config.origin + '/')) return url;
      const path = url.slice(config.origin.length);
      return path.replace(/^(\/assets\/mock\/[\w.-]+\.png)\?v=[a-f0-9]{16}$/, '$1');
    },
    logout() {
      clearSession(true);
    },
    switchTenant(origin, tenant) {
      const next = site(origin, tenant);
      clearSession(signedOut);
      config = next;
      store = storeFor(config);
      signedOut = Boolean(store?.read()?.signedOut);
      assetsVersion = '';
    },
    preview(path) {
      const url = imageUrl(path);
      return platform.previewImage({ current: url, urls: [url] });
    },
  };
}

module.exports = { createSession };
