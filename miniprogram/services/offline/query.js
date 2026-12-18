// 仅处理商城服务实际使用的离线查询条件。
function matchesValue(value, condition) {
  if (!condition || typeof condition !== 'object') return value === condition;
  return Object.keys(condition).every((op) => {
    const expected = condition[op];
    switch (op) {
      case '$eq':
        return value === expected;
      case '$in':
        return expected.includes(value);
      case '$gt':
        return value > expected;
      case '$gte':
        return value >= expected;
      case '$lte':
        return value <= expected;
      case '$regex':
        return String(value).toLowerCase().includes(expected.toLowerCase());
      case '$nempty':
        return Boolean(value && value.length) === expected;
      default:
        throw new Error('离线查询不支持 ' + op);
    }
  });
}

function matches(row, where) {
  return Object.keys(where).every((field) => {
    if (field === '$and') return where.$and.every((clause) => matches(row, clause));
    return matchesValue(row[field], where[field]);
  });
}

function select(rows, where = {}, orderBy = []) {
  const result = rows.filter((row) => matches(row, where));
  for (const order of [...orderBy].reverse()) {
    const key = Object.keys(order)[0];
    const direction = order[key] === 'desc' ? -1 : 1;
    result.sort((a, b) => direction * (a[key] - b[key]));
  }
  return result;
}

export function createModels(read) {
  const models = {};
  for (const name of Object.keys(read())) {
    if (!Array.isArray(read()[name])) continue;
    models[name] = {
      async list({ filter = {}, pageNumber = 1, pageSize, orderBy } = {}) {
        const rows = select(read()[name], filter.where, orderBy || filter.orderBy);
        const size = pageSize || rows.length;
        const start = (pageNumber - 1) * size;
        const records = rows.slice(start, start + size);
        return { data: { records: JSON.parse(JSON.stringify(records)), total: rows.length } };
      },
      async get(options) {
        const { data } = await this.list({ ...options, pageSize: 1 });
        return { data: { record: data.records[0] } };
      },
    };
  }
  return models;
}

export function database(read) {
  return {
    collection(name) {
      let rows = read()[name];
      return {
        where(condition) {
          rows = select(rows, condition);
          return this;
        },
        orderBy(key, direction) {
          rows = select(rows, {}, [{ [key]: direction }]);
          return this;
        },
        skip(count) {
          rows = rows.slice(count);
          return this;
        },
        limit(count) {
          rows = rows.slice(0, count);
          return this;
        },
        async get() {
          return { data: JSON.parse(JSON.stringify(rows)) };
        },
        async count() {
          return { total: rows.length };
        },
      };
    },
  };
}
