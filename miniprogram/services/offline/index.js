import { read, commit, clone } from './state';
import { database, createModels } from './query';
import { shopHandlers, refreshCart } from './shop';
import { orderHandlers } from './orders';
import { catalogHandlers } from './catalog';
import { afterServiceHandlers } from './afterService';
import { reportHandlers } from './reports';

const handlers = {
  ...shopHandlers,
  ...orderHandlers,
  ...catalogHandlers,
  ...afterServiceHandlers,
  ...reportHandlers,
};

export const demo = {
  get models() {
    return createModels(read);
  },
  database: () => database(read),
  async run(name, data = {}) {
    const handler = handlers[name];
    if (!handler) throw new Error('离线模式不支持 ' + name);
    const draft = clone(read());
    const result = handler(draft, clone(data));
    if (
      name === 'manageCart' ||
      name === 'createOrder' ||
      name === 'adminManageGoods' ||
      name === 'adminManageStock'
    ) {
      refreshCart(draft);
    }
    if (JSON.stringify(draft) !== JSON.stringify(read())) commit(draft);
    return clone(result);
  },
  async admin(resource, action, payload = {}) {
    const result = await this.run('adminManage' + resource, { action, payload });
    return result.data || result;
  },
  async save(filePath) {
    if (filePath.startsWith('/assets/') || filePath.startsWith(wx.env.USER_DATA_PATH + '/')) {
      return filePath;
    }
    return wx.getFileSystemManager().saveFileSync(filePath);
  },
};
