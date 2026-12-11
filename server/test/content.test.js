'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ShopStore } = require('../store');

test('旧内容自动补充文化字段，旧客户端更新介绍时保留新文化内容', t => {
  const store = new ShopStore(':memory:', 'live');
  t.after(() => store.db.close());
  const legacy = { about: '原有介绍', teamImage: '', works: [] };
  store.db.prepare('INSERT INTO content VALUES(1,?)').run(JSON.stringify(legacy));
  const before = store.content();
  assert.equal(before.about, legacy.about);
  assert.equal(before.revision, 0);
  assert.equal(before.culture.image, '/assets/culture.jpg');
  assert.equal(before.culture.values.length, 3);
  const culture = { title: '我们的工作室', intro: '记录打样的过程。', values: [{ title: '协作', body: '一起核对尺寸。' }], image: '/uploads/' + 'a'.repeat(32) + '.jpg' };
  const edited = store.saveContent({ ...before, culture });
  assert.equal(edited.revision, 1);
  assert.deepEqual(store.adminData('live').content.culture, culture);
  assert.throws(() => store.saveContent({ ...before, culture }), { status: 409 });
  assert.deepEqual(store.saveContent({ ...legacy, about: '更新的介绍' }).culture, culture);
  const cleared = store.saveContent({ ...store.content(), culture: { ...culture, image: '', values: [] } });
  assert.deepEqual(cleared.culture.values, []);
  assert.equal(cleared.culture.image, '');
});

test('无效文化编辑不覆盖原内容', t => {
  const store = new ShopStore(':memory:', 'preview');
  t.after(() => store.db.close());
  const old = store.content();
  const culture = old.culture;
  for (const bad of [
    null, { ...culture, values: undefined }, { ...culture, title: '' }, { ...culture, intro: '长'.repeat(801) },
    { ...culture, values: Array(7).fill(culture.values[0]) }, { ...culture, values: [null] },
    { ...culture, values: [{ title: '测试', body: '长'.repeat(241) }] }, { ...culture, image: 'https://other.invalid/photo.jpg' }
  ]) {
    assert.throws(() => store.saveContent({ ...old, culture: bad }), { status: 400 });
    assert.deepEqual(store.content(), old);
  }
});

test('无微信号的历史定制记录仍可在后台查看', t => {
  const store = new ShopStore(':memory:', 'preview');
  t.after(() => store.db.close());
  const legacy = { id: 'legacy', organization: '旧社团', phone: '13800000000' };
  store.db.prepare('INSERT INTO inquiries VALUES (?,?)').run(legacy.id, JSON.stringify(legacy));
  assert.deepEqual(store.adminData('preview').inquiries[0], { ...legacy, wechatId: '' });
});

test('首页轮播支持顺序、关闭、旧客户端编辑和冲突恢复', t => {
  const store = new ShopStore(':memory:', 'live');
  t.after(() => store.db.close());
  const legacy = { about: '原有介绍', teamImage: '', works: [] };
  store.db.prepare('INSERT INTO content VALUES(1,?)').run(JSON.stringify(legacy));
  const defaults = [
    { image: '/assets/editorial-01.jpg', alt: '浅色卫衣与棉质面料' },
    { image: '/assets/editorial-02.jpg', alt: '运动夹克与剪裁细节' }
  ];
  assert.deepEqual(store.content().banners, defaults);
  const banners = [defaults[1], { image: '/uploads/' + 'a'.repeat(32) + '.webp', alt: '社团活动' }, defaults[0]];
  store.saveContent({ ...legacy, revision: 0, banners });
  assert.deepEqual(store.adminData('live').content.banners, banners);
  assert.deepEqual(store.saveContent(legacy).banners, banners);
  assert.throws(() => store.saveContent({ ...legacy, revision: 0, banners: [] }), { status: 409 });
  for (const bad of [null, {}, [{ image: '' }], [{ image: 'https://example.org/foo.jpg' }], Array(7).fill(defaults[0]), [{ ...defaults[0], alt: '长'.repeat(121) }]]) {
    assert.throws(() => store.saveContent({ ...legacy, banners: bad }), { status: 400 });
    assert.deepEqual(store.content().banners, banners);
  }
  store.saveContent({ ...legacy, banners: [] });
  assert.deepEqual(store.saveContent(legacy).banners, []);
});
