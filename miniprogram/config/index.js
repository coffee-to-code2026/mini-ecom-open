let runtimeConfig = {};
try {
  const loaded = require('./runtime.js');
  runtimeConfig = loaded.default || loaded;
} catch (error) {
  throw new Error(
    'Missing generated runtime config. Run `npm run sync:tenant -- <tenant>` in `miniprogram/` first.'
  );
}

export { runtimeConfig };

export const config = {
  tourist: runtimeConfig.wechat.appId === 'touristappid',
  useMock: Boolean(runtimeConfig.demoData),
  development: runtimeConfig.api?.mode === 'development',
  simulatedPayment: Boolean(runtimeConfig.demoData) || runtimeConfig.api?.mode === 'development',
};

export const cdnBase = runtimeConfig.assets.cdnBase;
