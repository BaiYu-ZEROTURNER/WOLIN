const form = document.querySelector('form');
const button = form.querySelector('button');
const status = document.querySelector('#status');
const buttonLabel = button.textContent;

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (button.disabled) return;
  if (location.protocol === 'file:') {
    status.textContent = '当前是本地预览，未连接服务；提交请通过本地服务或线上站点。';
    return;
  }
  button.disabled = true;
  button.textContent = '正在提交…';
  status.textContent = '正在提交…';

  try {
    const response = await fetch('/api/inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || '提交失败，请稍后重试。');
    form.reset();
    status.textContent = '已收到你的需求，我们会联系你。';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = buttonLabel;
  }
});
/* 页码圆点：随当前所在页高亮；第二页时圆点切换为浅色 */
(() => {
  const dots = document.querySelectorAll('.page-dots .dot');
  const pages = dots.length ? [...dots].map(d => document.querySelector(d.getAttribute('href'))) : [];
  if (!dots.length || pages.some(p => !p)) return;
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      const i = pages.indexOf(en.target);
      dots.forEach((d, k) => d.classList.toggle('is-active', k === i));
      document.body.classList.toggle('page-dark-active', en.target.classList.contains('page-dark'));
    });
  }, { threshold: 0.55 });
  pages.forEach(p => io.observe(p));
})();
