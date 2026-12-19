const maxIdle = 30 * 24 * 60 * 60 * 1000;

// 仅用到期时间安排换码。身份和权限由后端校验。
function expiresAt(platform, token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = payload + '='.repeat((4 - (payload.length % 4)) % 4);
    const bytes = new Uint8Array(platform.base64ToArrayBuffer(padded));
    const { exp } = JSON.parse(String.fromCharCode(...bytes));
    return Number.isFinite(exp) ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function wechatSession(platform, site, appId) {
  const key = 'shop:wechat:v1:' + JSON.stringify([site.origin, site.tenant, appId]);

  function save(record) {
    try {
      if (record) platform.setStorageSync(key, record);
      else platform.removeStorageSync(key);
    } catch (error) {
      console.warn('登录记录写入失败', error);
      // 覆盖失败时优先清除旧身份，尤其是用户主动退出时。
      try {
        platform.removeStorageSync(key);
      } catch (cause) {
        console.warn('登录记录清除失败', cause);
        platform.showToast({ title: '请清理小程序缓存后重试', icon: 'none' });
      }
    }
  }

  function read() {
    let record;
    try {
      record = platform.getStorageSync(key);
    } catch (error) {
      console.warn('登录记录读取失败', error);
      return;
    }
    if (!record || record.signedOut) return record;
    const { token, user, activeAt } = record;
    if (
      typeof user?.id !== 'string' ||
      !user.id ||
      typeof token !== 'string' ||
      !token ||
      !Number.isFinite(activeAt) ||
      Date.now() - activeAt >= maxIdle
    ) {
      save(null);
      return;
    }
    return {
      ...site,
      userId: user.id,
      user: { id: user.id, nickName: user.nickName, avatarUrl: user.avatarUrl },
      credential: { token, expiresAt: expiresAt(platform, token) },
      activeAt,
      restored: true,
    };
  }

  function remember(session) {
    const { id, nickName, avatarUrl } = session.user;
    session.activeAt = Date.now();
    save({
      token: session.credential.token,
      user: { id, nickName, avatarUrl },
      activeAt: session.activeAt,
    });
  }

  return { read, save, remember };
}

module.exports = { wechatSession, expiresAt, maxIdle };
