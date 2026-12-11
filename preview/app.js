import { mountCarousel, enablePressFeedback, revealPage } from './interactions.js';

const main = document.querySelector('#main');
const header = document.querySelector('#header');
const tabs = document.querySelector('#tabs');
const dialog = document.querySelector('#modal');
const modalBody = document.querySelector('#modal-body');
const titles = { home: '校园服饰', product: '商品详情', checkout: '确认订单', custom: '团队定制', works: '往期作品', culture: '团队文化', mine: '我的订单' };
const navigation = { home: '首页', custom: '团队定制', mine: '我的' };
const drawings = {
  shirt: '<path d="m8 3 2 1a4 4 0 0 0 4 0l2-1 5 4-3 4-2-1v10H8V10l-2 1-3-4z"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="m15 5-7 7 7 7"/>'
};
const icon = key => '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24">' + drawings[key] + '</svg>';
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const currency = value => '¥' + (Number(value) / 100).toFixed(2).replace(/\.00$/, '');
const imagePath = (path, fallback = '/assets/hero.jpg') => /^\/(assets|uploads)\/[A-Za-z0-9_.-]+$/.test(path) ? path : fallback;
const dateText = value => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '' : date.toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
};
function stored(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* A session still works in memory when browser storage is full. */ }
}
let mode = '';
let modePromise;
let token = stored('campus-shop.preview-session') || '';
let signingIn;
let ticket = 0;
let currentProduct;
let selection;
let orderIntent;
let inquiryDraft = {};
let inquiryPending = false;
let toastTimer;
let dialogResolver;
let displayedPage = '';
let historyPosition = history.state?.shopPosition ?? 0;
let nextDirection = 'forward';
let nextScroll = 0;
let customSource = '';
history.scrollRestoration = 'manual';
let unmountCarousel;
history.replaceState({ ...history.state, shopPosition: historyPosition }, '');
enablePressFeedback();

function toast(message) {
  const node = document.querySelector('#toast');
  node.textContent = message;
  node.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.className = ''; }, 3100);
}
async function request(path, options = {}) {
  const response = await fetch('/api/' + path, {
    method: options.method || 'GET',
    headers: { ...(options.data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}) },
    body: options.data === undefined ? undefined : JSON.stringify(options.data),
    cache: 'no-store'
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error || '请求失败，请重试'), { status: response.status });
  return payload;
}
function ensureMode() {
  if (mode) return Promise.resolve(mode);
  if (!modePromise) modePromise = request('config').then(config => {
    if (!['preview', 'live'].includes(config.mode)) throw new Error('服务模式不可用');
    mode = config.mode;
    return mode;
  }).finally(() => { modePromise = null; });
  return modePromise;
}
async function ensureToken() {
  if (await ensureMode() !== 'preview') throw new Error('请在微信小程序中登录并继续');
  if (token) return token;
  if (!signingIn) signingIn = request('session', { method: 'POST', data: {} }).then(session => {
    token = session.token;
    stored('campus-shop.preview-session', token);
    return token;
  }).finally(() => { signingIn = null; });
  return signingIn;
}
async function customer(path, options = {}) {
  try { return await request(path, { ...options, token: await ensureToken() }); }
  catch (error) {
    if (error.status === 401) {
      token = '';
      stored('campus-shop.preview-session', null);
      throw new Error('体验身份已过期，请重新打开此页');
    }
    throw error;
  }
}
function route() {
  const [name, ...parts] = location.hash.slice(1).split('/');
  return { name: Object.hasOwn(titles, name) ? name : 'home', id: parts[0] || '' };
}
function navigate(target) {
  if (location.hash === '#' + target) render();
  else location.hash = target;
}
function finishDialog(result = false) {
  if (dialog.open) dialog.close();
  if (dialogResolver) {
    const resolver = dialogResolver;
    dialogResolver = null;
    resolver(result);
  }
}
function promptUser(title, message, accept = '确定', cancel = '') {
  finishDialog();
  modalBody.innerHTML = '<h2>' + escape(title) + '</h2><p class="body-copy">' + escape(message) + '</p><div class="actions">' +
    (cancel ? '<button class="subtle-btn" data-decision="cancel">' + escape(cancel) + '</button>' : '') +
    '<button class="subtle-btn prominent" data-decision="accept">' + escape(accept) + '</button></div>';
  dialog.showModal();
  return new Promise(resolve => { dialogResolver = resolve; });
}
dialog.addEventListener('click', event => {
  const decision = event.target.closest('[data-decision]');
  if (decision) finishDialog(decision.dataset.decision === 'accept');
  else if (event.target === dialog) finishDialog();
});
dialog.addEventListener('cancel', event => { event.preventDefault(); finishDialog(); });
const crumb = () => '<a href="#home" class="breadcrumb">' + icon('back') + '首页</a>';
function frame(name, id) {
  const topLevel = Object.hasOwn(navigation, name);
  const parent = history.state?.shopParent || (name === 'checkout' ? 'product/' + id : 'home');
  const showBack = !topLevel || (name === 'custom' && history.state?.shopCustomBack);
  const links = Object.entries(navigation).map(([page, label]) =>
    '<a href="#' + page + '"' + (name === page ? ' class="current" aria-current="page"' : '') + '>' + label + '</a>').join('');
  document.body.dataset.page = name;
  document.body.classList.toggle('tabs-visible', topLevel);
  document.title = name === 'home' ? titles.home : titles[name] + ' · 校园服饰';
  header.innerHTML = '<div class="top"><a class="brand" href="#home">' + icon('shirt') + '校园服饰</a>' +
    (showBack ? '<a class="mobile-back" href="#' + escape(parent) + '" aria-label="返回" data-back>' + icon('back') + '</a>' : '') +
    '<div class="mobile-heading">' + titles[name] + '</div><nav class="menu" aria-label="主导航">' + links + '</nav></div>';
  tabs.innerHTML = links;
}
const picture = (source, alt, classes, eager = false) => '<img class="' + classes + '" src="' + escape(imagePath(source)) + '" alt="' + escape(alt) + '" loading="' + (eager ? 'eager' : 'lazy') + '" decoding="async">';
const empty = (message, link = '') => '<div class="empty">' + escape(message) + link + '</div>';
const customLink = '<a class="custom-cta" href="#custom">团队定制</a>';
function carousel(banners) {
  if (!Array.isArray(banners) || !banners.length) return '';
  const multiple = banners.length > 1;
  const slides = banners.map((banner, index) => {
    const source = escape(imagePath(banner.image));
    return '<div class="carousel-slide' + (index ? '' : ' is-current') + '" aria-hidden="' + Boolean(index) + '">' +
      '<img alt="' + escape(banner.alt || '校园服饰照片') + '" draggable="false"' +
      (index ? ' data-src="' : ' fetchpriority="high" src="') + source + '" decoding="async"></div>';
  }).join('');
  const dots = multiple ? banners.map((_, i) => '<button type="button" data-index="' + i +
    '" aria-label="显示第 ' + (i + 1) + ' 张" aria-current="' + (i === 0) + '"></button>').join('') : '';
  const controls = multiple ? '<div class="carousel-controls"><button type="button" data-slide="prev" aria-label="上一张">' +
    icon('back') + '</button><div class="carousel-dots">' + dots + '</div><button type="button" data-slide="next" aria-label="下一张">' +
    icon('next') + '</button></div>' : '';
  return '<section class="carousel" role="region" aria-label="服饰图集"' + (multiple ? ' aria-roledescription="轮播图"' : '') +
    '><div class="carousel-window"' + (multiple ? ' tabindex="0" aria-label="使用左右方向键切换照片"' : '') + '>' +
    slides + '</div>' + controls + '</section>';
}
function home(products, banners) {
  const cards = products.map((product, index) => {
    const hasStock = product.variants.some(item => item.stock > 0);
    return '<a class="product' + (hasStock ? '' : ' sold') + '" href="#product/' + encodeURIComponent(product.id) + '">' +
      picture(product.image, product.name, '', index < 2) + '<h2>' + escape(product.name) + '</h2><span class="price">' +
      currency(product.price) + (!hasStock ? ' · 售罄' : '') + '</span></a>';
  }).join('');
  return '<section class="home">' + carousel(banners) + '<div class="collection-heading">' +
    '<h1>哈工大校园服饰</h1>' + customLink + '</div>' +
    '<div class="home-right"><section class="catalog"><div class="section-title"><h2>在售商品</h2></div>' +
    (cards ? '<div class="product-grid">' + cards + '</div>' : empty('新品正在准备中')) +
    '</section><div class="home-features"><a class="feature-link" href="#culture">' + picture('/assets/culture.jpg', '', '') +
    '<strong>团队文化</strong>' + icon('next') + '</a><a class="feature-link" href="#works">' + picture('/assets/custom.jpg', '', '') +
    '<strong>往期作品</strong>' + icon('next') + '</a></div></div></section>';
}
function initialSelection(product) {
  const variant = product.variants.find(item => item.stock > 0) || product.variants[0];
  return { id: product.id, color: variant?.color || '', size: variant?.size || '', quantity: 1 };
}
function chosenVariant() {
  return currentProduct?.variants.find(item => item.color === selection?.color && item.size === selection?.size);
}
function detail(product) {
  const colors = [...new Set(product.variants.map(variant => variant.color))];
  const sizes = product.variants.filter(variant => variant.color === selection.color);
  const variant = chosenVariant();
  const chips = (values, attribute, chosen) => values.map(({ value, disabled }) =>
    '<button type="button" class="chip' + (value === chosen ? ' active' : '') + '" aria-pressed="' + (value === chosen) + '" data-action="' + attribute + '" data-value="' + escape(value) + '"' + (disabled ? ' disabled' : '') + '>' + escape(value) + '</button>').join('');
  return crumb() + '<section class="detail">' + picture(product.image, product.name, 'detail-photo', true) +
    '<div class="detail-info"><h1>' + escape(product.name) + '</h1><div class="price detail-price">' + currency(product.price) + '</div>' +
    (product.description ? '<p class="body-copy">' + escape(product.description) + '</p>' : '') + '<div class="options">' +
    '<div class="option"><span class="opt-label">颜色</span><div class="chips">' + chips(colors.map(value => ({ value, disabled: !product.variants.some(v => v.color === value && v.stock > 0) })), 'color', selection.color) + '</div></div>' +
    '<div class="option"><span class="opt-label">尺码</span><div class="chips">' + chips(sizes.map(v => ({ value: v.size, disabled: !v.stock })), 'size', selection.size) +
    '</div>' + (product.sizeGuide ? '<button class="textlink" data-action="sizeguide">尺码表</button>' : '') + '</div>' +
    '<div class="option"><span class="opt-label">数量</span><div class="counter"><button aria-label="减少数量" data-action="minus"' + (selection.quantity <= 1 ? ' disabled' : '') + '>−</button><output>' +
    selection.quantity + '</output><button aria-label="增加数量" data-action="plus"' + (selection.quantity >= Math.min(999, variant?.stock || 0) ? ' disabled' : '') + '>+</button></div></div></div>' +
    '<div class="action-bar"><button class="primary" data-action="buy"' + (variant?.stock ? '' : ' disabled') + '>' + (variant?.stock ? '立即购买' : '该规格已售罄') + '</button></div></div></section>';
}
const field = (label, name, attributes = '', multi = false) => '<label class="field"><span>' + label + '</span>' +
  (multi ? '<textarea name="' + name + '" required ' + attributes + '></textarea>' : '<input name="' + name + '" required ' + attributes + '>') + '</label>';
function checkout(product) {
  if (mode !== 'preview') return empty('请在微信小程序内完成购买');
  const subtotal = product.price * selection.quantity;
  return crumb() + '<div class="narrow"><h1>确认订单</h1><div class="panel summary">' + picture(product.image, product.name, '', true) +
    '<div><h3>' + escape(product.name) + '</h3><small>' + escape(selection.color + ' / ' + selection.size) + ' × ' + selection.quantity + '</small><p class="price">' + currency(product.price) + '</p></div></div>' +
    '<form id="checkout"><section class="panel"><h2>收货信息</h2>' + field('收件人', 'person', 'autocomplete="name" maxlength="60"') +
    field('联系电话', 'phone', 'type="tel" autocomplete="tel" pattern="1[0-9]{10}" maxlength="11" title="请输入 11 位手机号"') +
    field('详细地址', 'address', 'autocomplete="street-address" maxlength="240"', true) + '</section>' +
    '<div class="panel totals"><div><span>商品金额</span><span>' + currency(subtotal) + '</span></div><div><span>运费</span><span>' + currency(product.shipping) +
    '</span></div><div class="total"><span>合计</span><span>' + currency(subtotal + product.shipping) + '</span></div></div>' +
    '<p class="flag">体验订单使用模拟支付，请填写测试收货信息。</p><button class="primary" type="submit">提交体验订单</button></form></div>';
}
function orders(items) {
  const cards = items.map(item => {
    const pay = item.state === '待付款';
    return '<article class="panel order-card"><header class="order-head"><time>' + escape(dateText(item.createdAt)) + '</time><strong>' + escape(item.state) + '</strong></header>' +
      '<div><h3>' + escape(item.name) + '</h3><small>' + escape(item.color + ' / ' + item.size) + ' × ' + Number(item.quantity) + '</small></div>' +
      '<div class="order-total">合计 ' + currency(item.total) + '</div>' +
      (item.tracking ? '<p class="order-info">快递单号 ' + escape(item.tracking) + '</p>' : '') +
      '<details class="order-info"><summary>收货信息</summary><p>' + escape(item.person) + '　' + escape(item.phone) + '<br>' + escape(item.address) + '</p></details>' +
      (pay ? '<div class="actions"><button class="subtle-btn prominent" data-action="pay" data-id="' + escape(item.id) + '">模拟支付</button><button class="subtle-btn" data-action="cancel" data-id="' + escape(item.id) + '">取消订单</button></div>' : '') + '</article>';
  }).join('');
  return '<div class="narrow"><h1>我的订单</h1>' + (cards || empty('还没有订单', '<a class="secondary" href="#home">浏览商品</a>')) + '</div>';
}
function inquiry() {
  return '<div class="formpage"><aside class="inquiry-cover">' +
    picture('/assets/custom.jpg', '团队运动服款式', 'large-photo', true) + '<h1>团队定制</h1></aside>' +
    '<form id="inquiry"><p class="inquiry-note">提交需求后，我们会通过微信联系你，确认款式、数量和报价。</p>' +
    field('组织名称', 'organization', 'maxlength="100"') + field('联系人', 'person', 'maxlength="60"') +
    field('微信号', 'wechatId', 'maxlength="64" placeholder="必填，用于联系设计与报价" autocomplete="off" autocapitalize="none" spellcheck="false"') +
    field('联系电话', 'phone', 'type="tel" maxlength="32"') + field('预计数量', 'quantity', 'type="number" min="1" max="100000" step="1"') +
    field('定制想法', 'idea', 'maxlength="1000"', true) + '<button class="primary" type="submit"' +
    (inquiryPending ? ' disabled>提交中…' : '>提交需求') + '</button></form></div>';
}
function contentPage(name, content) {
  if (name === 'culture') {
    const culture = content.culture || {};
    const values = (culture.values || []).map(value =>
      '<article class="culture-value"><h2>' + escape(value.title) + '</h2><p>' + escape(value.body) + '</p></article>').join('');
    return '<section class="culture-page"><div class="culture-image">' +
      picture(culture.image || '/assets/culture.jpg', '服装与面料', '', true) +
      '</div><div class="culture-copy"><h1>' + escape(culture.title || '团队文化') + '</h1>' +
      (culture.intro ? '<p class="culture-intro">' + escape(culture.intro) + '</p>' : '') +
      '<div class="culture-values">' + values + '</div></div>' +
      '<div class="team-introduction"><div class="team-text"><h2>关于我们</h2><p class="body-copy">' + escape(content.about) +
      '</p><h3>服务流程</h3><p class="steps">沟通需求　→　确认设计　→　生产交付</p>' +
      customLink + '</div>' +
      (content.teamImage ? picture(content.teamImage, '团队工作照', 'team-photo') : '') + '</div></section>';
  }
  const cards = (content.works || []).map((item, i) => '<details class="work"><summary>' + picture(item.images[0], item.title, 'large-photo', i === 0) +
    '<span class="work-title"><strong>' + escape(item.title) + '</strong>' + icon('next') + '</span></summary><p class="body-copy">' + escape(item.description) + '</p>' +
    item.images.slice(1).map((src, j) => picture(src, item.title + ' 细节 ' + (j+1), 'more-image')).join('') + '</details>').join('');
  return '<div class="work-page"><div class="works-heading"><h1>往期作品</h1>' + customLink + '</div><div class="work-grid">' + (cards || empty('作品整理中')) + '</div></div>';
}
function showPage(html, page, sequence) {
  if (sequence !== ticket) return;
  const previous = displayedPage;
  displayedPage = page;
  main.innerHTML = html;
  if (page === 'home') unmountCarousel = mountCarousel(main.querySelector('.carousel'));
  if (page === 'custom') {
    const form = main.querySelector('#inquiry');
    for (const [name, value] of Object.entries(inquiryDraft)) form.elements.namedItem(name).value = value;
  }
  if (!previous || previous === page) return;
  main.focus({ preventScroll: true });
  window.scrollTo(0, nextScroll);
  revealPage(main, nextDirection);
}
async function render() {
  const sequence = ++ticket;
  const inquiryForm = main.querySelector('#inquiry');
  if (inquiryForm) inquiryDraft = Object.fromEntries(new FormData(inquiryForm));
  unmountCarousel?.();
  unmountCarousel = null;
  if (location.hash === '#about') history.replaceState(history.state, '', '#culture');
  const { name, id } = route();
  frame(name, id);
  finishDialog();
  const loading = setTimeout(() => {
    if (sequence === ticket) main.innerHTML = '<p class="loading">正在加载…</p>';
  }, 120);
  try {
    let html;
    if (name === 'home') {
      const [products, content] = await Promise.all([request('products'), request('content').catch(() => null)]);
      html = home(products, content?.banners);
    } else if (name === 'product' || name === 'checkout') {
      const [products] = await Promise.all([request('products'), ensureMode()]);
      if (sequence !== ticket) return;
      currentProduct = products.find(product => product.id === id);
      if (!currentProduct) html = empty('商品已下架', '<a class="secondary" href="#home">返回首页</a>');
      else {
        if (!selection || selection.id !== id || !chosenVariant()) selection = initialSelection(currentProduct);
        const variant = chosenVariant();
        selection.quantity = Math.max(1, Math.min(selection.quantity, variant?.stock || 1));
        if (name === 'checkout' && !variant?.stock) html = empty('所选规格已售罄', '<a class="secondary" href="#home">重新选购</a>');
        else html = name === 'product' ? detail(currentProduct) : checkout(currentProduct);
      }
    } else if (name === 'mine') {
      html = await ensureMode() === 'preview' ? orders(await customer('orders')) : empty('请在微信小程序中查看订单');
    } else if (name === 'custom') html = inquiry();
    else html = contentPage(name, await request('content'));
    if (sequence === ticket) showPage(html, name === 'product' || name === 'checkout' ? name + '/' + id : name, sequence);
  } catch (error) {
    if (sequence === ticket) main.innerHTML = empty(error.message || '加载失败', '<button class="secondary" data-action="retry">重新加载</button>');
  } finally { clearTimeout(loading); }
}
async function payOrder(orderId) {
  if (await ensureMode() !== 'preview') throw new Error('请在微信小程序中支付');
  const ok = await promptUser('模拟支付', '确认后将此体验订单标为已付款，不会产生真实扣款。', '确认模拟支付', '稍后付款');
  if (!ok) return;
  const result = await customer('orders/' + encodeURIComponent(orderId) + '/pay', { method: 'POST', data: {} });
  if (result.mode !== 'preview') throw new Error('请在微信小程序中支付');
  toast('模拟支付完成');
  await render();
}
main.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const { action, value, id } = button.dataset;
  try {
    if (['size', 'color', 'plus', 'minus'].includes(action)) {
      if (action === 'size') selection.size = value;
      if (action === 'color') {
        selection.color = value;
        const matches = currentProduct.variants.filter(v => v.color === value && v.stock > 0);
        selection.size = (matches.find(v => v.size === selection.size) || matches[0]).size;
      }
      const delta = action === 'plus' ? 1 : action === 'minus' ? -1 : 0;
      selection.quantity = Math.max(1, Math.min(999, chosenVariant().stock, selection.quantity + delta));
      const restoreFocus = button.matches(':focus-visible');
      main.innerHTML = detail(currentProduct);
      if (restoreFocus) {
        const control = [...main.querySelectorAll('[data-action]')].find(item =>
          item.dataset.action === action && item.dataset.value === value && !item.disabled);
        (control || main).focus({ preventScroll: true });
      }
    } else if (action === 'sizeguide') await promptUser('尺码表', currentProduct.sizeGuide);
    else if (action === 'buy') {
      if (await ensureMode() !== 'preview') return void promptUser('请在微信内购买', '请进入微信小程序选择规格并完成支付。');
      orderIntent = null;
      navigate('checkout/' + currentProduct.id);
    } else if (action === 'retry') await render();
    else if (action === 'pay') {
      button.disabled = true;
      await payOrder(id);
    } else if (action === 'cancel') {
      button.disabled = true;
      if (await promptUser('取消订单', '确定取消这笔待付款订单？', '取消订单', '保留订单')) {
        await customer('orders/' + encodeURIComponent(id) + '/cancel', { method: 'POST', data: {} });
        await render();
      }
    }
  } catch (error) { toast(error.message); }
  finally { if (button.isConnected) button.disabled = false; }
});
main.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('[type=submit]');
  if (submit.disabled || (form.id === 'inquiry' && inquiryPending)) return;
  submit.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    if (form.id === 'inquiry') {
      const wechatId = data.wechatId.trim();
      if (!wechatId || wechatId.length > 64) {
        form.elements.wechatId.focus();
        throw new Error('请填写 1–64 个字符的微信号');
      }
      inquiryPending = true;
      submit.textContent = '提交中…';
      await request('inquiries', { method: 'POST', data: { ...data, wechatId, quantity: Number(data.quantity) } });
      const openForm = main.querySelector('#inquiry');
      const currentDraft = openForm ? Object.fromEntries(new FormData(openForm)) : inquiryDraft;
      if (Object.entries(currentDraft).every(([name, value]) => value === data[name])) {
        inquiryDraft = {};
        openForm?.reset();
      }
      if (!openForm) return;
      await promptUser('需求已提交', '团队会通过你留下的微信号联系你。', '完成');
    } else if (form.id === 'checkout') {
      const payload = { ...data, productId: currentProduct.id, color: selection.color, size: selection.size, quantity: selection.quantity, expectedTotal: currentProduct.price * selection.quantity + currentProduct.shipping };
      const fingerprint = JSON.stringify(payload);
      if (orderIntent?.fingerprint !== fingerprint) orderIntent = { fingerprint, requestId: crypto.randomUUID() };
      await customer('orders', { method: 'POST', data: { ...payload, requestId: orderIntent.requestId } });
      if (!form.isConnected) return;
      orderIntent = null;
      navigate('mine');
      toast('订单已创建，可继续模拟支付');
    }
  } catch (error) { toast(error.message || '提交失败，请重试'); }
  finally {
    submit.disabled = false;
    if (form.id === 'inquiry') {
      inquiryPending = false;
      const currentSubmit = main.querySelector('#inquiry [type=submit]');
      if (currentSubmit) {
        currentSubmit.disabled = false;
        currentSubmit.textContent = '提交需求';
      }
    }
  }
});
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    customSource = link.matches('.custom-cta') ? location.href : '';
  }
  if (link) history.replaceState({ ...history.state, scrollY: window.scrollY }, '');
  const back = event.target.closest('a[data-back]');
  if (back && history.state?.shopParent && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    history.back();
  }
});
window.addEventListener('hashchange', event => {
  let position = history.state?.shopPosition;
  if (position == null) {
    position = historyPosition + 1;
    const parent = new URL(event.oldURL).hash.slice(1) || 'home';
    const fromCustomLink = route().name === 'custom' && customSource === event.oldURL;
    history.replaceState({ ...history.state, shopPosition: position, shopParent: parent, shopCustomBack: fromCustomLink }, '');
  }
  customSource = '';
  nextDirection = position < historyPosition || route().name === 'home' ? 'back' : 'forward';
  historyPosition = position;
  nextScroll = history.state?.scrollY || 0;
  render();
});
render();
