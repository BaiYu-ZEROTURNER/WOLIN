'use strict';

const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');

const id = () => randomUUID().replaceAll('-', '');
function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}
function field(input, max, name, optional = false) {
  if (optional && input == null) return '';
  if (typeof input !== 'string' || input.trim().length > max || (!optional && !input.trim())) {
    reject(400, '请检查' + name);
  }
  return input.trim();
}
function numberField(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) reject(400, '请检查' + name);
  return value;
}
function imagePath(input) {
  const value = field(input, 140, '图片路径', true);
  if (value && !/^\/(?:uploads\/[a-f0-9]{32}\.(?:jpg|png|webp)|assets\/(?:sweatshirt|tee|hero|custom|culture|editorial-01|editorial-02)\.jpg)$/.test(value)) {
    reject(400, '请选择本地上传的图片');
  }
  return value;
}
const blankContent = {
  about: '沃林向远 VectorGrow 是一个从深圳出发的生活方式品牌。我们相识于哈工大深圳校园，在这里学会把好奇变成问题，再把想法做成作品。\n\n从为社团设计的第一件队服，到赛场上并肩出发的身影，我们看见了设计连接人的力量。我们希望这份联结走出校园，让来自不同领域的人因共同的热爱相识，也有机会一起做成一件事。',
  teamImage: '', works: [], revision: 0,
  banners: [
    { image: '/assets/editorial-01.jpg', alt: '浅色卫衣与棉质面料' },
    { image: '/assets/editorial-02.jpg', alt: '运动夹克与剪裁细节' }
  ],
  culture: {
    title: '我们相信什么',
    intro: 'Vector 是向量。方向，是你认定的事；大小，是你愿意投入的力量。Grow，是这份力量在一次次行动中生长。',
    values: [
      { title: '给好奇心留一点位置', body: '为好奇的问题动一次手，' },
      { title: '按自己的步子往前走', body: '按自己的步子多跑一圈，' },
      { title: '给同行的人留个位置', body: '也为初来的人留个同行的位置。' }
    ],
    image: '/assets/culture.jpg'
  }
};
const parse = row => row ? JSON.parse(row.data) : undefined;
const paidStates = ['已付款', '已发货'];
const variants = (color, count) => ['S', 'M', 'L', 'XL'].map(size => ({ color, size, stock: count }));
const demoProducts = [
  { id: 'sweatshirt', name: '校园圆领卫衣', color: '深蓝', price: 12900, image: '/assets/sweatshirt.jpg', description: '校园系列圆领卫衣。商品图片与规格用于体验下单流程。' },
  { id: 'tee', name: '重磅棉短袖', color: '暖白', price: 7900, image: '/assets/tee.jpg', description: '简洁圆领短袖。商品图片与规格用于体验下单流程。' }
];

class ShopStore {
  constructor(filename, mode) {
    this.mode = mode;
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, data TEXT NOT NULL,
        UNIQUE(owner, request_id)
      );
      CREATE INDEX IF NOT EXISTS orders_owner ON orders(owner);
      CREATE INDEX IF NOT EXISTS orders_state_expiry ON orders(json_extract(data,'$.state'), json_extract(data,'$.expiresAt'));
      CREATE TABLE IF NOT EXISTS inquiries (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS content (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    this.transaction(() => {
      const stored = this.db.prepare("SELECT value FROM meta WHERE key='mode'").get();
      if (stored && stored.value !== mode) throw new Error('数据库运行模式不一致');
      if (!stored) {
        this.db.prepare("INSERT INTO meta VALUES ('mode', ?)").run(mode);
        if (mode === 'preview') {
          for (const { color, ...p } of demoProducts) {
            this.writeProduct({ ...p, shipping: 0, sizeGuide: 'S / M / L / XL，实际尺寸请参考上架商品说明。', active: true, revision: 1, variants: variants(color, 20) });
          }
        }
      }
    });
  }
  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  products(all = false) {
    const rows = this.db.prepare('SELECT data FROM products ORDER BY rowid').all().map(parse);
    return all ? rows : rows.filter(row => row.active);
  }
  product(key) {
    return parse(this.db.prepare('SELECT data FROM products WHERE id=?').get(key));
  }
  writeProduct(row) {
    this.db.prepare('INSERT INTO products VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(row.id, JSON.stringify(row));
    return row;
  }
  saveProduct(input) {
    return this.transaction(() => {
      const old = input.id ? this.product(field(input.id, 80, '商品编号')) : null;
      if (input.id && !old) reject(404, '商品不存在');
      if (old && input.revision !== old.revision) reject(409, '商品或库存已更新，请刷新后重试');
      if (!Array.isArray(input.variants) || !input.variants.length || input.variants.length > 200) reject(400, '请设置 1 至 200 项商品规格');
      const specs = input.variants.map(v => ({
        color: field(v?.color, 40, '颜色'), size: field(v?.size, 32, '尺码'),
        stock: numberField(v?.stock, 0, 100000, '规格库存')
      }));
      if (new Set(specs.map(v => JSON.stringify([v.color, v.size]))).size !== specs.length) reject(400, '颜色和尺码组合重复');
      const row = {
        id: old?.id || id(), name: field(input.name, 120, '商品名称'),
        price: numberField(input.price, 1, 10000000, '商品单价'), shipping: numberField(input.shipping ?? 0, 0, 1000000, '运费'),
        description: field(input.description, 4000, '商品说明', true), sizeGuide: field(input.sizeGuide, 1200, '尺码说明', true),
        image: imagePath(input.image), variants: specs, active: input.active === true, revision: (old?.revision || 0) + 1
      };
      return this.writeProduct(row);
    });
  }
  content() {
    const saved = parse(this.db.prepare('SELECT data FROM content WHERE id=1').get());
    if (saved) return { ...blankContent, ...saved };
    if (this.mode !== 'preview') return blankContent;
    return { ...blankContent, works: [{
      title: '校园运动服 · 展示示例', description: '此处为作品排版示例。上传团队的成衣实拍和项目说明后，即可替换这张卡片。',
      images: ['/assets/custom.jpg']
    }] };
  }
  saveContent(input) {
    if (!Array.isArray(input.works) || input.works.length > 80) reject(400, '作品数过多或格式有误');
    let banners;
    if (Object.hasOwn(input, 'banners')) {
      if (!Array.isArray(input.banners) || input.banners.length > 6) reject(400, '首页轮播最多支持 6 张图片');
      banners = input.banners.map(banner => {
        const image = imagePath(banner?.image);
        if (!image) reject(400, '请选择轮播图片');
        return { image, alt: field(banner.alt, 120, '轮播图片说明', true) };
      });
    }
    let culture;
    if (Object.hasOwn(input, 'culture')) {
      const value = input.culture;
      if (!value || !Array.isArray(value.values) || value.values.length > 6) reject(400, '请设置最多 6 项团队理念');
      culture = {
        title: field(value.title, 48, '文化页标题'), intro: field(value.intro, 800, '文化简介'),
        values: value.values.map(v => ({
          title: field(v?.title, 32, '理念标题'), body: field(v?.body, 240, '理念正文')
        })),
        image: imagePath(value.image)
      };
    }
    const works = input.works.map(w => {
      if (!Array.isArray(w?.images) || !w.images.length || w.images.length > 8) reject(400, '每个作品需配置 1 至 8 张图片');
      const images = w.images.map(imagePath);
      if (images.some(src => !src)) reject(400, '请上传作品图片');
      return { title: field(w.title, 140, '作品名称'), description: field(w.description, 1200, '作品说明', true), images };
    });
    return this.transaction(() => {
      const old = this.content();
      if (Object.hasOwn(input, 'revision') && old.revision !== input.revision) reject(409, '展示内容已被更新，请刷新后重试');
      const row = {
        about: field(input.about, 2400, '团队介绍', true), teamImage: imagePath(input.teamImage),
        culture: culture ?? old.culture, banners: banners ?? old.banners, works, revision: old.revision + 1
      };
      this.db.prepare('INSERT OR REPLACE INTO content VALUES (1,?)').run(JSON.stringify(row));
      return row;
    });
  }
  inquire(input) {
    const row = {
      id: id(), organization: field(input.organization, 100, '组织名称'), person: field(input.person, 48, '联系人'),
      phone: field(input.phone, 30, '联系电话'), wechatId: field(input.wechatId, 64, '微信号'), quantity: numberField(Number(input.quantity), 1, 100000, '预计数量'),
      idea: field(input.idea, 1500, '定制想法'), createdAt: new Date().toISOString()
    };
    if (!/^[+\d][\d ()-]{5,29}$/.test(row.phone)) reject(400, '请填写有效的联系电话');
    if (!/[^\p{White_Space}\p{Cf}\p{Cc}]/u.test(row.wechatId)) reject(400, '请填写微信号');
    this.db.prepare('INSERT INTO inquiries VALUES (?,?)').run(row.id, JSON.stringify(row));
    return { ok: true };
  }
  adminData(mode) {
    return { mode, products: this.products(true), content: this.content(), orders: this.orders(),
      inquiries: this.db.prepare('SELECT data FROM inquiries ORDER BY rowid DESC').all()
        .map(record => ({ wechatId: '', ...parse(record) })) };
  }
  orders(owner) {
    const stmt = owner ? this.db.prepare('SELECT data FROM orders WHERE owner=? ORDER BY rowid DESC')
      : this.db.prepare('SELECT data FROM orders ORDER BY rowid DESC');
    return (owner ? stmt.all(owner) : stmt.all()).map(parse);
  }
  order(key, owner) {
    const row = this.db.prepare('SELECT data,owner FROM orders WHERE id=?').get(key);
    if (!row || (owner && row.owner !== owner)) reject(404, '订单不存在');
    return parse(row);
  }
  orderOwner(key) {
    return this.db.prepare('SELECT owner FROM orders WHERE id=?').get(key)?.owner;
  }
  writeOrder(row) {
    this.db.prepare('UPDATE orders SET data=? WHERE id=?').run(JSON.stringify(row), row.id);
    return row;
  }
  adjustStock(order, delta) {
    const product = this.product(order.productId);
    const variant = product?.variants.find(v => v.color === order.color && v.size === order.size);
    if (!variant) {
      if (delta < 0) reject(409, '所选规格已下架');
      // A removed variant is deliberately discontinued. Do not re-list it on cancellation.
      return;
    }
    if (variant.stock + delta < 0) reject(409, '当前规格库存不足');
    variant.stock += delta;
    product.revision++;
    this.writeProduct(product);
  }
  createOrder(owner, input) {
    const requestId = field(input.requestId, 100, '下单请求编号');
    return this.transaction(() => {
      const old = parse(this.db.prepare('SELECT data FROM orders WHERE owner=? AND request_id=?').get(owner, requestId));
      if (old) return old;
      const product = this.product(field(input.productId, 80, '商品编号'));
      if (!product?.active) reject(409, '商品已下架');
      const row = {
        id: id(), productId: product.id, name: product.name, image: product.image,
        color: field(input.color, 40, '颜色'), size: field(input.size, 32, '尺码'),
        quantity: numberField(input.quantity, 1, 999, '购买数量'), price: product.price, shipping: product.shipping,
        person: field(input.person, 48, '收件人'), phone: field(input.phone, 30, '联系电话'),
        address: field(input.address, 300, '收货地址'), state: '待付款', tracking: '',
        createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 60000).toISOString()
      };
      if (!/^1\d{10}$/.test(row.phone)) reject(400, '请填写有效的 11 位收件手机号');
      row.total = numberField(row.quantity * row.price + row.shipping, 1, 100000000, '订单总额');
      if (input.expectedTotal !== undefined && input.expectedTotal !== row.total) reject(409, '商品价格已更新，请重新确认');
      this.adjustStock(row, -row.quantity);
      this.db.prepare('INSERT INTO orders VALUES (?,?,?,?)').run(row.id, owner, requestId, JSON.stringify(row));
      return row;
    });
  }
  updateOrder(key, action, detail = '') {
    return this.transaction(() => {
      const row = this.order(key);
      if (row.state === action) return row;
      if (action === '已付款' && row.state === '待付款') row.paidAt = new Date().toISOString();
      else if (action === '已取消' && row.state === '待付款') this.adjustStock(row, row.quantity);
      else if (action === '已发货' && row.state === '已付款') row.tracking = field(detail, 140, '快递单号');
      else if (action === '退款中' && paidStates.includes(row.state)) {
        row.beforeRefund = row.state;
        row.refundNo = id();
        row.refundStatus = 'REQUESTING';
      } else if (action === '已退款' && row.state === '退款中') {
        if (row.beforeRefund === '已付款') this.adjustStock(row, row.quantity);
      } else if (action === '退款失败' && row.state === '退款中') {
        row.state = row.beforeRefund;
        row.closedRefundNos = [...(row.closedRefundNos || []), row.refundNo];
        return this.writeOrder(row);
      } else reject(409, '订单状态已变化，请刷新后重试');
      row.state = action;
      return this.writeOrder(row);
    });
  }
}
module.exports = { ShopStore, field, imagePath, reject, id };
