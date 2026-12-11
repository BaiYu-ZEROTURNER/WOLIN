'use strict';

const $ = selector => document.querySelector(selector);
const byId = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const currency = cents => '¥' + (Number(cents || 0) / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const cents = value => Math.round(Number(value) * 100);
const dateText = value => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
};
const imageUrl = value => typeof value === 'string' && /^\/(assets|uploads)\/[a-zA-Z0-9_./-]+$/.test(value) && !value.includes('..') ? value : '';
const photo = (url, css, alt = '') => imageUrl(url)
  ? '<img src="' + html(url) + '" class="' + css + '" loading="lazy" alt="' + html(alt) + '">'
  : '<span class="blank-img">无图</span>';
const button = (label, action, key = '', css = 'link') =>
  '<button type="button" class="' + css + '" data-action="' + action + '" data-key="' + html(key) + '">' + html(label) + '</button>';
const empty = label => '<div class="empty">' + html(label) + '</div>';
const badge = (label, style = '') => '<span class="status ' + style + '">' + html(label) + '</span>';
const icons = {
  products: '<path d="m3 6 9-4 9 4-9 4z M3 6v11l9 5 9-5V6 M12 10v12 M7 4l9 4"/>',
  orders: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h8"/>',
  inquiries: '<path d="M3 4h18v13H9l-5 4v-4H3z M7 9h10 M7 13h6"/>',
  content: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1"/><path d="m4 18 6-5 3 2 4-5 4 4"/>'
};
const nav = { products: '商品', orders: '订单', inquiries: '定制需求', content: '展示内容' };
const state = { section: 'products', data: null, query: '', filter: '' };
let toastTimer;
let modalBusy = false;
let loading = false;

function message(text) {
  clearTimeout(toastTimer);
  const status = byId('status');
  status.textContent = text;
  status.hidden = false;
  toastTimer = setTimeout(() => { status.hidden = true; }, 3400);
}
function showLogin(error = '') {
  if (byId('modal').open) byId('modal').close();
  byId('shell').hidden = true;
  byId('startup').hidden = true;
  byId('login').hidden = false;
  byId('login-error').textContent = error;
  byId('login-form').password.focus();
  state.data = null;
  byId('view').replaceChildren();
}
async function api(path, input) {
  const response = await fetch('/api/admin/' + path, {
    method: input === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: input === undefined ? {} : { 'Content-Type': 'application/json' },
    body: input === undefined ? undefined : JSON.stringify(input),
    cache: 'no-store'
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || '请求失败，请重试');
    error.status = response.status;
    if (error.status === 401 && path !== 'login') showLogin();
    throw error;
  }
  return result;
}
async function refresh(notify = false) {
  if (loading) return;
  loading = true;
  byId('refresh').disabled = true;
  try {
    state.data = await api('data');
    byId('startup').hidden = true;
    byId('login').hidden = true;
    byId('shell').hidden = false;
    byId('buyer-preview').hidden = state.data.mode !== 'preview';
    render();
    if (notify) message('数据已刷新');
  } finally {
    loading = false;
    byId('refresh').disabled = false;
  }
}
function openModal(title, content) {
  byId('modal-title').textContent = title;
  byId('modal-body').innerHTML = content;
  if (!byId('modal').open) byId('modal').showModal();
}
function formWrap(content, submit = '保存', id = 'edit-form') {
  return '<form class="form-stack" id="' + id + '">' + content +
    '<p class="field-error" role="alert"></p><div class="form-footer">' +
    button('取消', 'close', '', 'secondary') + '<button type="submit" class="primary">' + html(submit) + '</button></div></form>';
}
function bindSave(callback, success) {
  const form = byId('edit-form');
  form.onsubmit = async event => {
    event.preventDefault();
    if (modalBusy) return;
    modalBusy = true;
    const error = form.querySelector('.field-error');
    const submit = form.querySelector('button[type=submit]');
    error.textContent = '';
    submit.disabled = true;
    try {
      await callback(new FormData(form));
      byId('modal').close();
      await refresh();
      message(success);
    } catch (err) {
      if (byId('modal').open) error.textContent = err.message;
      else message(err.message);
    } finally {
      modalBusy = false;
      submit.disabled = false;
    }
  };
}
function fileField(name, current) {
  return '<div class="image-picker">' + (current ? photo(current, 'thumb') : '') +
    '<input name="' + name + '" type="file" accept="image/jpeg,image/png,image/webp" aria-label="选择图片"></div>';
}
async function upload(file, fallback = '') {
  if (!file?.size) return fallback;
  if (file.size > 32 * 1024 * 1024) throw new Error('请选用 32 MB 以内的图片');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片');
  const optimized = await prepareImage(file);
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('图片读取失败，请重新选择'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(optimized);
  });
  const result = await api('upload', { base64 });
  return result.image;
}
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = url;
    await source.decode();
    const scale = Math.min(1, 1440 / Math.max(source.naturalWidth, source.naturalHeight));
    if (scale === 1 && file.size <= 300000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器图片处理失败');
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
    if (compressed && compressed.size <= 5 * 1024 * 1024) return compressed;
    if (file.size <= 5 * 1024 * 1024) return file;
    throw new Error('图片压缩失败，请更换图片');
  } catch (error) {
    throw new Error(error.name === 'EncodingError' ? '图片无法读取，请重新选择' : error.message);
  } finally { URL.revokeObjectURL(url); }
}
function showListTools(placeholder, options) {
  const select = options?.length ? '<select id="filter" aria-label="状态筛选"><option value="">全部状态</option>' +
    options.map(option => '<option ' + (state.filter === option ? 'selected' : '') + '>' + html(option) + '</option>').join('') + '</select>' : '';
  return '<div class="bar"><input id="search" type="search" aria-label="' + html(placeholder) + '" placeholder="' + html(placeholder) + '" value="' + html(state.query) + '">' +
    select + '<span class="count" id="count"></span></div><div id="list"></div>';
}
function grid(headers, rows, emptyLabel) {
  return '<div class="panel table-wrap">' + (rows.length
    ? '<table><thead><tr>' + headers.map(head => '<th scope="col">' + head + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>'
    : empty(emptyLabel)) + '</div>';
}
function filteredOrders() {
  const query = state.query.toLowerCase().trim();
  return state.data.orders.filter(row => (!state.filter || row.state === state.filter) &&
    [row.id, row.name, row.person, row.phone, row.tracking].some(v => String(v || '').toLowerCase().includes(query)));
}
function productRows() {
  const products = state.data.products.filter(item => (!state.filter || (item.active ? '已上架' : '已下架') === state.filter) &&
    item.name.toLowerCase().includes(state.query.toLowerCase().trim()));
  byId('count').textContent = products.length + ' 件商品';
  return grid(['商品', '售价', '可售库存', '状态', ''], products.map(item => {
    const stock = item.variants.reduce((sum, v) => sum + Number(v.stock), 0);
    return '<tr><td><div class="product-cell">' + photo(item.image, 'thumb') +
      '<div><div class="name">' + html(item.name) + '</div><div class="sub">' + item.variants.length + ' 个规格</div></div></div></td>' +
      '<td>' + currency(item.price) + '</td><td>' + stock + '</td><td>' + badge(item.active ? '已上架' : '已下架', item.active ? '' : 'off') +
      '</td><td>' + button('编辑商品', 'product', item.id) + '</td></tr>';
  }), state.data.products.length ? '没有符合条件的商品' : '还没有商品，点击「新增商品」开始上架');
}
const countable = state => state === '已付款' || state === '已发货';
function orderRows() {
  const orders = filteredOrders();
  byId('count').textContent = orders.length + ' 笔订单';
  const rows = orders.map(item => '<tr><td><div class="name">' + html(item.name) + '</div><div class="sub">' + html(item.color) + ' / ' + html(item.size) + ' × ' + html(item.quantity) + '</div></td>' +
    '<td>' + html(item.person) + '</td><td>' + currency(item.total) + '</td><td>' + badge(item.state, countable(item.state) ? '' : 'pending') + '</td><td>' +
    html(dateText(item.createdAt)) + '</td><td>' + button('查看订单', 'order', item.id) + '</td></tr>');
  const stats = new Map();
  for (const item of orders.filter(row => countable(row.state))) {
    const key = JSON.stringify([item.productId, item.color, item.size]);
    if (!stats.has(key)) stats.set(key, { ...item, quantity: 0 });
    stats.get(key).quantity += item.quantity;
  }
  const summary = [...stats.values()].map(item => '<tr><td>' + html(item.name) + '</td><td>' + html(item.color) + '</td><td>' +
    html(item.size) + '</td><td>' + html(item.quantity) + '</td></tr>');
  return grid(['商品', '收件人', '实付/应付', '状态', '下单时间', ''], rows, '暂无符合条件的订单') +
    '<section class="summary"><h2>已付款尺码汇总</h2><p class="sub">按当前筛选统计已付款和已发货的商品件数</p><div style="margin-top:12px">' +
    grid(['商品', '颜色', '尺码', '件数'], summary, '暂无可统计的已付款商品') + '</div></section>';
}
function inquiriesRows() {
  const query = state.query.trim().toLowerCase();
  const rows = state.data.inquiries.filter(item => [item.organization, item.person, item.phone, item.wechatId].some(v => String(v || '').toLowerCase().includes(query)));
  byId('count').textContent = rows.length + ' 条需求';
  return grid(['组织名称', '联系人', '微信号', '预计数量', '提交时间', ''], rows.map(item =>
    '<tr><td class="name">' + html(item.organization) + '</td><td>' + html(item.person) + '</td><td>' + html(item.wechatId || '未填写') + '</td><td>' + html(item.quantity) +
    '</td><td>' + html(dateText(item.createdAt)) + '</td><td>' + button('查看需求', 'inquiry', item.id) + '</td></tr>'), '暂无符合条件的定制需求');
}
function contentView() {
  const content = state.data.content;
  const culture = content.culture;
  const banners = content.banners || [];
  const bannerPreview = banners.length ? '<div class="banner-strip">' + banners.map((banner, i) =>
    '<figure>' + photo(banner.image, 'banner-mini', banner.alt) + '<figcaption>' + (i + 1) + ' · ' +
    html(banner.alt || '未填写替代说明') + '</figcaption></figure>').join('') + '</div>' : empty('首页轮播已隐藏');
  const values = (culture?.values || []).map(value =>
    '<div><dt>' + html(value.title) + '</dt><dd>' + html(value.body) + '</dd></div>').join('');
  const works = content.works.length ? '<div class="cards">' + content.works.map((work, i) =>
    '<article class="panel">' + photo(work.images[0], 'case-picture') + '<div class="card-text"><h3>' + html(work.title) +
    '</h3><p>' + html(work.description) + '</p><div>' + button('编辑', 'work', i) + button('移除', 'remove-work', i) +
    '</div></div></article>').join('') + '</div>' : '<div class="panel">' + empty('还没有作品，上传第一组成衣实拍即可展示') + '</div>';
  return '<section><div class="content-top"><h2>首页轮播</h2>' + button('管理轮播图', 'banners', '', 'secondary') +
    '</div><div class="panel">' + bannerPreview + '</div></section>' +
    '<section class="spaced"><div class="content-top"><h2>往期作品</h2>' + button('新增作品', 'work', '', 'primary') +
    '</div>' + works + '</section><section class="spaced"><div class="content-top"><h2>团队文化</h2>' +
    button('编辑团队文化', 'culture', '', 'secondary') + '</div><div class="panel"><div class="editor"><h3>团队介绍</h3>' +
    (content.teamImage ? photo(content.teamImage, 'thumb') : '') + '<p class="prose">' + html(content.about) + '</p></div>' +
    (culture ? '<div class="editor"><h3>' + html(culture.title) + '</h3>' + (culture.image ? photo(culture.image, 'thumb') : '') +
      '<p class="prose">' + html(culture.intro) + '</p>' + (values ? '<dl class="culture-list">' + values + '</dl>' : '') + '</div>'
      : empty('尚未填写文化理念')) + '</div></section>';
}
function renderList() {
  const renderers = { products: productRows, orders: orderRows, inquiries: inquiriesRows };
  byId('list').innerHTML = renderers[state.section]();
}
function render() {
  const section = state.section;
  const config = {
    products: ['商品管理', '搜索商品名称', ['已上架', '已下架']],
    orders: ['订单管理', '搜索商品、收件人、手机号或订单号', ['待付款', '已付款', '已发货', '已取消', '退款中', '已退款']],
    inquiries: ['定制需求', '搜索组织、联系人、手机号或微信号'],
    content: ['展示内容']
  }[section];
  byId('crumb').textContent = nav[section];
  byId('title').textContent = config[0];
  byId('actions').innerHTML = section === 'products' ? button('新增商品', 'product', '', 'primary') :
    section === 'orders' ? button('导出当前订单', 'export', '', 'secondary') : '';
  byId('navigation').innerHTML = Object.entries(nav).map(([key, label]) => '<button type="button" data-action="nav" data-key="' + key +
    '" class="' + (key === section ? 'selected' : '') + '"' + (key === section ? ' aria-current="page"' : '') + '><span class="ico" aria-hidden="true"><svg viewBox="0 0 24 24">' +
    icons[key] + '</svg></span>' + label + '</button>').join('');
  byId('view').innerHTML = section === 'content' ? contentView() : showListTools(config[1], config[2]);
  if (section !== 'content') {
    renderList();
    byId('search').oninput = event => { state.query = event.target.value; renderList(); };
    if (byId('filter')) byId('filter').onchange = event => { state.filter = event.target.value; renderList(); };
  }
}
function variantRow(v = { color: '', size: '', stock: 0 }) {
  return '<div class="variant"><label>颜色<input name="color" maxlength="24" required value="' + html(v.color) + '"></label>' +
    '<label>尺码<input name="size" maxlength="24" required value="' + html(v.size) + '"></label>' +
    '<label>库存<input name="stock" type="number" min="0" max="100000" step="1" required value="' + html(v.stock) + '"></label>' +
    button('移除', 'remove-variant', '', 'quiet') + '</div>';
}
function productEditor(key) {
  const product = state.data.products.find(item => item.id === key);
  const value = product || { name: '', image: '', price: 0, shipping: 0, description: '', sizeGuide: '', active: false, variants: [{ color: '', size: '', stock: 0 }] };
  openModal(product ? '编辑商品' : '新增商品', formWrap(
    '<label>商品名称<input name="name" required maxlength="100" value="' + html(value.name) + '"></label>' +
    '<div><label>商品主图</label>' + fileField('image', value.image) + '</div>' +
    '<div class="two"><label>售价（元）<input name="price" type="number" required min="0.01" max="100000" step="0.01" value="' + (product ? value.price / 100 : '') + '"></label>' +
    '<label>运费（元 / 单）<input name="shipping" type="number" required min="0" max="10000" step="0.01" value="' + value.shipping / 100 + '"></label></div>' +
    '<label>商品介绍<textarea name="description" maxlength="2000">' + html(value.description) + '</textarea></label>' +
    '<label>尺码说明<textarea name="sizeGuide" maxlength="1000">' + html(value.sizeGuide) + '</textarea></label>' +
    '<section><div class="section-head"><h3>商品规格</h3>' + button('添加规格', 'add-variant') + '</div><div class="variants" id="variants">' +
    value.variants.map(variantRow).join('') + '</div></section>' +
    '<label class="check"><input name="active" type="checkbox"' + (value.active ? ' checked' : '') + '>上架到小程序</label>', '保存商品'));
  bindSave(async data => {
    const variants = Array.from(document.querySelectorAll('#variants .variant')).map(row => ({
      color: row.querySelector('[name=color]').value.trim(), size: row.querySelector('[name=size]').value.trim(), stock: Number(row.querySelector('[name=stock]').value)
    }));
    if (new Set(variants.map(v => JSON.stringify([v.color, v.size]))).size !== variants.length) throw new Error('每个颜色和尺码组合只能填写一次');
    const image = await upload(data.get('image'), value.image);
    await api('products', {
      ...(product ? { id: product.id, revision: product.revision } : {}),
      name: data.get('name').trim(), image, price: cents(data.get('price')), shipping: cents(data.get('shipping')),
      description: data.get('description').trim(), sizeGuide: data.get('sizeGuide').trim(), active: data.has('active'), variants
    });
  }, '商品已保存');
}
function detail(pairs) {
  return '<dl class="detail">' + pairs.map(([label, value]) => '<dt>' + html(label) + '</dt><dd>' + html(value || '—') + '</dd>').join('') + '</dl>';
}
function orderModal(key) {
  const order = state.data.orders.find(row => row.id === key);
  const actions = [];
  if (order.state === '已付款') actions.push(button('录入发货信息', 'ship', key, 'primary'));
  if (countable(order.state)) actions.push(button('全额退款', 'refund', key, 'danger'));
  if (order.state === '退款中') actions.push(button('核对退款', 'refund', key, 'secondary'));
  openModal('订单详情', '<div class="form-stack">' + detail([
    ['订单号', order.id], ['下单时间', dateText(order.createdAt)], ['订单状态', order.state], ['商品', order.name],
    ['规格 / 数量', [order.color, order.size, '× ' + order.quantity].join(' / ')], ['商品单价', currency(order.price)],
    ['运费', currency(order.shipping)], ['订单合计', currency(order.total)], ['收件人', order.person],
    ['联系电话', order.phone], ['收货地址', order.address], ['发货信息', order.tracking]
  ]) + (order.paymentException ? '<p class="field-error">' + html(order.paymentException) + '</p>' : '') +
    (order.refundStatus === 'ABNORMAL' ? '<p class="field-error">退款异常，请在微信商户平台核对。</p>' : '') +
    (actions.length ? '<div class="form-footer">' + actions.join('') + '</div>' : '') + '</div>');
}
function shipModal(key) {
  openModal('录入发货信息', formWrap('<label>快递公司及运单号<input name="tracking" maxlength="100" placeholder="例如 顺丰 SF…" required></label>', '确认发货'));
  bindSave(async data => { await api('orders/' + encodeURIComponent(key) + '/ship', { tracking: data.get('tracking').trim() }); }, '发货信息已保存');
}
function refundModal(key) {
  const order = state.data.orders.find(item => item.id === key);
  const preview = state.data.mode === 'preview';
  const checking = order.state === '退款中';
  const explain = checking ? '使用原退款单号核对本次退款结果。' : (preview ? '此订单将执行演示退款。' : '确认后会提交全额原路退款申请。');
  openModal(checking ? '核对退款' : '确认全额退款', formWrap(detail([['订单号', key], ['商品', order.name], ['退款金额', currency(order.total)]]) +
    '<p>' + explain + '</p>', checking ? '核对退款' : '确认退款'));
  bindSave(async () => { await api('orders/' + encodeURIComponent(key) + '/refund', {}); }, '退款请求已处理');
}
function exportOrders() {
  const orders = filteredOrders();
  if (!orders.length) return message('当前筛选无订单');
  const header = ['订单号', '下单时间', '状态', '商品', '颜色', '尺码', '件数', '商品单价(元)', '运费(元)', '订单金额(元)', '收件人', '手机号', '地址', '快递信息'];
  const rows = orders.map(o => [o.id, dateText(o.createdAt), o.state, o.name, o.color, o.size, o.quantity, (o.price / 100).toFixed(2), (o.shipping / 100).toFixed(2), (o.total / 100).toFixed(2), o.person, o.phone, o.address, o.tracking]);
  function csvCell(value) {
    let text = String(value ?? '');
    if (/^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '订单-' + new Date().toISOString().slice(0, 10) + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
function bannerEditor() {
  const content = state.data.content;
  const draft = (content.banners || []).map(b => ({ ...b, preview: imageUrl(b.image) }));
  const urls = new Set();
  openModal('首页轮播图', formWrap(
    '<div><label>添加图片<input id="banner-files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>' +
    '<p class="sub">最多 6 张，按下列顺序展示。移除所有图片并保存后，首页将隐藏轮播。</p></div>' +
    '<div id="banner-draft" class="banner-draft"></div>', '保存轮播图'));
  const form = byId('edit-form');
  const error = form.querySelector('.field-error');
  const rows = byId('banner-draft');
  const files = byId('banner-files');
  byId('modal').addEventListener('close', () => {
    urls.forEach(url => URL.revokeObjectURL(url));
  }, { once: true });
  function moveControl(label, action, disabled) {
    return '<button type="button" class="quiet" data-move="' + action + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>';
  }
  function draw(focusIndex) {
    rows.innerHTML = draft.length ? draft.map((b, index) =>
      '<fieldset data-row="' + index + '" class="banner-item"><legend>第 ' + (index + 1) + ' 张</legend>' +
      '<img alt="' + html(b.alt) + '" src="' + html(b.preview) + '"><div><label>替代说明<input maxlength="120" value="' +
      html(b.alt) + '" placeholder="例如 校园运动系列服饰"></label><div class="banner-tools">' +
      moveControl('前移', 'up', index === 0) + moveControl('后移', 'down', index === draft.length - 1) +
      moveControl('移除', 'remove', false) + '</div></div></fieldset>').join('') : empty('没有轮播图片');
    files.disabled = draft.length === 6;
    if (focusIndex !== undefined) {
      const field = rows.querySelector('[data-row="' + focusIndex + '"] input');
      (field || files).focus();
    }
  }
  rows.oninput = event => {
    if (!event.target.matches('input')) return;
    const row = event.target.closest('[data-row]');
    draft[Number(row.dataset.row)].alt = event.target.value;
    row.querySelector('img').alt = event.target.value;
  };
  rows.onclick = event => {
    const button = event.target.closest('button[data-move]');
    if (!button || button.disabled || modalBusy) return;
    const index = Number(button.closest('[data-row]').dataset.row);
    if (button.dataset.move === 'remove') {
      const [removed] = draft.splice(index, 1);
      if (urls.delete(removed.preview)) URL.revokeObjectURL(removed.preview);
      draw(Math.min(index, draft.length - 1));
    } else {
      const target = index + (button.dataset.move === 'up' ? -1 : 1);
      [draft[index], draft[target]] = [draft[target], draft[index]];
      draw(target);
    }
  };
  files.onchange = () => {
    if (modalBusy) return;
    const added = Array.from(files.files);
    files.value = '';
    if (draft.length + added.length > 6) { error.textContent = '轮播图最多 6 张，请减少选择的图片'; return; }
    if (added.some(file => !file.size || file.size > 32 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
      error.textContent = '请选择 32 MB 以内的 JPG、PNG 或 WebP 图片'; return;
    }
    error.textContent = '';
    for (const file of added) {
      const preview = URL.createObjectURL(file);
      urls.add(preview);
      draft.push({ file, preview, image: '', alt: '' });
    }
    draw();
  };
  draw();
  bindSave(async () => {
    rows.inert = true;
    files.disabled = true;
    try {
      for (const item of draft) {
        if (!item.image) item.image = await upload(item.file);
      }
      const banners = draft.map(item => ({ image: item.image, alt: item.alt.trim() }));
      await api('content', { ...content, banners });
    } finally { rows.inert = false; files.disabled = draft.length === 6; }
  }, '首页轮播已保存');
}
function cultureValueRow(value = { title: '', body: '' }) {
  return '<fieldset class="culture-value"><legend>价值观</legend><label>名称<input name="valueTitle" maxlength="32" required value="' +
    html(value.title) + '"></label><label>说明<textarea name="valueBody" maxlength="240" required>' + html(value.body) +
    '</textarea></label>' + button('移除这项', 'remove-value', '', 'quiet') + '</fieldset>';
}
function updateValueButton() {
  byId('culture-add').disabled = byId('culture-values').children.length >= 6;
}
function cultureEditor() {
  const content = state.data.content;
  const culture = content.culture || { title: '团队文化', intro: '', values: [], image: '' };
  openModal('编辑团队文化', formWrap(
    '<p class="sub">以下介绍、文化理念和价值观将展示在小程序的「团队文化」页面。</p>' +
    '<label>团队介绍<textarea name="about" maxlength="2400">' + html(content.about) + '</textarea></label>' +
    '<div><label>团队照片</label>' + fileField('teamImage', content.teamImage) + '</div>' +
    (content.teamImage ? '<label class="check"><input name="clearTeamImage" type="checkbox">移除团队照片</label>' : '') +
    '<hr class="rule"><label>文化标题<input name="title" maxlength="48" required value="' + html(culture.title) + '"></label>' +
    '<label>文化介绍<textarea name="intro" maxlength="800" required>' + html(culture.intro) + '</textarea></label>' +
    '<div><label>文化配图</label>' + fileField('image', culture.image) + '</div>' +
    (culture.image ? '<label class="check"><input type="checkbox" name="clearImage">移除现有配图</label>' : '') +
    '<div><div class="section-head"><h3>团队价值观</h3><button id="culture-add" class="link" type="button" data-action="add-value">添加一项</button></div>' +
    '<div id="culture-values">' + culture.values.map(cultureValueRow).join('') + '</div></div>', '保存团队文化'));
  updateValueButton();
  bindSave(async data => {
    const titles = data.getAll('valueTitle');
    const bodies = data.getAll('valueBody');
    const values = titles.map((title, i) => ({ title: title.trim(), body: bodies[i].trim() }));
    const image = await upload(data.get('image'), data.has('clearImage') ? '' : culture.image);
    const teamImage = await upload(data.get('teamImage'), data.has('clearTeamImage') ? '' : content.teamImage);
    await api('content', { ...content, about: data.get('about').trim(), teamImage, culture: { title: data.get('title').trim(), intro: data.get('intro').trim(), values, image } });
  }, '团队文化已更新');
}
function workEditor(key) {
  const content = state.data.content;
  const editing = key !== '';
  const work = editing ? content.works[Number(key)] : { title: '', description: '', images: [] };
  const current = [...work.images];
  openModal(editing ? '编辑作品' : '新增作品', formWrap(
    '<label>作品名称<input name="title" maxlength="100" required value="' + html(work.title) + '"></label>' +
    '<label>项目说明<textarea name="description" maxlength="600">' + html(work.description) + '</textarea></label>' +
    '<div><label>作品图片 · 第一张作为封面<input name="images" type="file" multiple accept="image/jpeg,image/png,image/webp"></label></div><div id="gallery" class="gallery"></div>', '保存作品'));
  const gallery = byId('gallery');
  function draw() {
    gallery.innerHTML = current.map((url, index) => '<figure>' + photo(url, 'thumb') +
      '<button type="button" class="quiet" data-index="' + index + '">移除</button></figure>').join('');
  }
  gallery.onclick = event => {
    const image = event.target.closest('button[data-index]');
    if (image && !modalBusy) { current.splice(Number(image.dataset.index), 1); draw(); }
  };
  draw();
  bindSave(async data => {
    const files = data.getAll('images').filter(file => file.size);
    if (current.length + files.length < 1 || current.length + files.length > 6) throw new Error('每个作品请选择 1 至 6 张图片');
    const images = [...current];
    for (const file of files) images.push(await upload(file));
    const updated = { title: data.get('title').trim(), description: data.get('description').trim(), images };
    const works = [...content.works];
    if (editing) works[Number(key)] = updated; else works.push(updated);
    await api('content', { ...content, works });
  }, '作品已保存');
}
function removeWork(key) {
  const content = state.data.content;
  const index = Number(key);
  openModal('移除作品', formWrap('<p>确认从往期作品中移除「' + html(content.works[index].title) + '」？</p>', '确认移除'));
  bindSave(async () => { await api('content', { ...content, works: content.works.filter((_, i) => i !== index) }); }, '作品已移除');
}
function inquiryModal(key) {
  const item = state.data.inquiries.find(row => row.id === key);
  const contact = item.wechatId
    ? '<div class="copy-contact"><label for="contact-wechat">微信号</label><div class="row"><input id="contact-wechat" readonly value="' + html(item.wechatId) +
      '">' + button('复制微信号', 'copy-wechat', '', 'secondary') + '</div><span class="sub" id="copy-result" role="status"></span></div>'
    : detail([['微信号', '未填写']]);
  openModal('定制需求', '<div class="form-stack">' + detail([['组织名称', item.organization], ['联系人', item.person], ['联系电话', item.phone]]) +
    contact + detail([['预计数量', String(item.quantity)], ['定制想法', item.idea], ['提交时间', dateText(item.createdAt)]]) + '</div>');
}
async function copyWechatId() {
  const input = byId('contact-wechat');
  const feedback = byId('copy-result');
  if (!input) return;
  input.focus();
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    feedback.textContent = '微信号已复制';
  } catch {
    feedback.textContent = '微信号已选中，可使用系统复制操作';
  }
}
const handlers = {
  product: productEditor, order: orderModal, ship: shipModal, refund: refundModal, export: exportOrders,
  banners: bannerEditor, culture: cultureEditor, work: workEditor, 'remove-work': removeWork, inquiry: inquiryModal, 'copy-wechat': copyWechatId,
  'add-value': () => {
    const rows = byId('culture-values');
    if (rows.children.length >= 6) return;
    rows.insertAdjacentHTML('beforeend', cultureValueRow());
    rows.lastElementChild.querySelector('input').focus();
    updateValueButton();
  },
  'remove-value': (_key, target) => {
    target.closest('fieldset').remove();
    updateValueButton();
    byId('culture-add').focus();
  },
  nav: key => {
    if (!Object.hasOwn(nav, key) || key === state.section) return;
    state.section = key; state.query = ''; state.filter = '';
    render(); byId('main').focus();
    const view = byId('view');
    if (view.animate && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      view.getAnimations().forEach(animation => animation.cancel());
      view.animate([{ opacity: 0.65, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 145, easing: 'ease-out' });
    }
  },
  close: () => byId('modal').close(),
  'add-variant': () => byId('variants').insertAdjacentHTML('beforeend', variantRow()),
  'remove-variant': (_key, target) => {
    if (byId('variants').children.length > 1) target.closest('.variant').remove();
    else byId('edit-form').querySelector('.field-error').textContent = '请至少保留一个商品规格';
  }
};
document.addEventListener('click', event => {
  const target = event.target.closest('button[data-action]');
  if (target && !modalBusy) handlers[target.dataset.action]?.(target.dataset.key || '', target);
});
function addRipple(event) {
  const target = event.target.closest('button');
  if (!target || target.disabled || !target.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const keyboard = event.type === 'keydown';
  if (keyboard && (event.repeat || !['Enter', ' '].includes(event.key))) return;
  if (!keyboard && event.button !== 0) return;
  const box = target.getBoundingClientRect();
  const x = keyboard ? box.width / 2 : event.clientX - box.left;
  const y = keyboard ? box.height / 2 : event.clientY - box.top;
  const radius = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
  const wave = document.createElement('span');
  wave.className = 'ripple';
  wave.setAttribute('aria-hidden', 'true');
  Object.assign(wave.style, { left: x - radius + 'px', top: y - radius + 'px', width: radius * 2 + 'px', height: radius * 2 + 'px' });
  target.append(wave);
  const animation = wave.animate([{ transform: 'scale(.03)', opacity: .19 }, { transform: 'scale(1)', opacity: 0 }],
    { duration: 340, easing: 'ease-out' });
  animation.onfinish = animation.oncancel = () => wave.remove();
}
document.addEventListener('pointerdown', addRipple);
document.addEventListener('keydown', addRipple);
byId('modal').addEventListener('cancel', event => { if (modalBusy) event.preventDefault(); });
byId('close-modal').onclick = () => { if (!modalBusy) byId('modal').close(); };
byId('refresh').onclick = () => refresh(true).catch(err => message(err.message));
byId('logout').onclick = async () => {
  try { await api('logout', {}); showLogin(); }
  catch (err) { message(err.message); }
};
byId('login-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('button');
  submit.disabled = true;
  byId('login-error').textContent = '';
  try {
    await api('login', { password: form.password.value });
    form.reset(); await refresh();
  } catch (err) {
    byId('login-error').textContent = err.message;
  } finally {
    submit.disabled = false;
  }
};
refresh().catch(err => { if (err.status !== 401) showLogin('后台连接失败，请检查服务后重试'); });
