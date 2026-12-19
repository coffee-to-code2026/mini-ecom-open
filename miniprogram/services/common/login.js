import { demo, storage, shop, saveProfile } from '../platform';

export async function dispatchLogin() {
  if (demo) return saveProfile((await demo.run('login')).data);
  await shop({ explicitLogin: true });
  return storage.getStorageSync('userInfo');
}
