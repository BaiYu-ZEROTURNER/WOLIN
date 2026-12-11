const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const rotationInterval = 5500;

export function mountCarousel(region) {
  const slides = Array.from(region?.querySelectorAll('.carousel-slide') || []);
  if (slides.length < 2) return;
  const viewport = region.querySelector('.carousel-window');
  const dots = Array.from(region.querySelectorAll('[data-index]'));
  const firstImage = slides[0].querySelector('img');
  const events = new AbortController();
  const options = { signal: events.signal };
  let index = 0;
  let timer = 0;
  let idle = 0;
  let visible = true;
  let gesture = null;
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  }) : null;

  function loadImage(i) {
    const image = slides[i].querySelector('img[data-src]');
    if (image) {
      image.src = image.dataset.src;
      image.removeAttribute('data-src');
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (!gesture && visible && !document.hidden && !reduceMotion.matches) {
      timer = setTimeout(() => select(index + 1), rotationInterval);
    }
  }
  function select(target) {
    const next = (target + slides.length) % slides.length;
    loadImage(next);
    slides[index].classList.remove('is-current');
    slides[index].setAttribute('aria-hidden', 'true');
    dots[index].setAttribute('aria-current', 'false');
    index = next;
    slides[index].classList.add('is-current');
    slides[index].setAttribute('aria-hidden', 'false');
    dots[index].setAttribute('aria-current', 'true');
    loadImage((index + 1) % slides.length);
    schedule();
  }
  region.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-index')) select(Number(button.dataset.index));
    else select(index + (button.dataset.slide === 'next' ? 1 : -1));
  }, options);
  region.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const requested = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: slides.length - 1 };
    select(requested[event.key]);
  }, options);
  viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || event.clientX < 20 || event.clientX > innerWidth - 20) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
    viewport.setPointerCapture(event.pointerId);
    schedule();
  }, options);
  viewport.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture = null;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3) select(index + (dx < 0 ? 1 : -1));
    else schedule();
  }, options);
  viewport.addEventListener('lostpointercapture', () => { gesture = null; schedule(); }, options);
  viewport.addEventListener('pointercancel', () => { gesture = null; schedule(); }, options);
  document.addEventListener('visibilitychange', schedule, options);
  reduceMotion.addEventListener('change', schedule, options);
  observer?.observe(region);
  schedule();

  function prepareNext() {
    if (window.requestIdleCallback) idle = requestIdleCallback(() => loadImage(1), { timeout: 1200 });
    else loadImage(1);
  }
  if (firstImage.complete) prepareNext();
  else firstImage.addEventListener('load', prepareNext, { ...options, once: true });

  return () => {
    clearTimeout(timer);
    if (idle) cancelIdleCallback(idle);
    observer?.disconnect();
    events.abort();
  };
}

const pressable = 'button:not(:disabled),.custom-cta,.secondary,.menu a,#tabs a,.mobile-back,.breadcrumb,.brand,.feature-link,.work summary';
export function enablePressFeedback() {
  let lastKeyTarget = null;
  let keyTime = 0;
  function ripple(target, x, y) {
    if (reduceMotion.matches || !Element.prototype.animate) return;
    const box = target.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const localX = x === undefined ? box.width / 2 : x - box.left;
    const localY = y === undefined ? box.height / 2 : y - box.top;
    const diameter = 2 * Math.min(180, Math.hypot(Math.max(localX, box.width - localX), Math.max(localY, box.height - localY)));
    const holder = document.createElement('span');
    holder.className = 'ink-feedback' + (target.matches('.primary,.prominent') ? ' on-dark' : '');
    holder.setAttribute('aria-hidden', 'true');
    Object.assign(holder.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px', borderRadius: getComputedStyle(target).borderRadius });
    const ink = document.createElement('span');
    Object.assign(ink.style, { width: diameter + 'px', height: diameter + 'px', left: localX - diameter / 2 + 'px', top: localY - diameter / 2 + 'px' });
    holder.append(ink);
    (target.closest('dialog[open]') || document.body).append(holder);
    ink.animate([
      { transform: 'scale(.045)', opacity: .92 },
      { transform: 'scale(.67)', opacity: .86, offset: .38 },
      { transform: 'scale(1)', opacity: 0 }
    ], { duration: 400, easing: 'cubic-bezier(.24,.64,.23,1)' }).finished.then(() => holder.remove(), () => holder.remove());
  }
  document.addEventListener('pointerdown', event => {
    const target = event.target.closest(pressable);
    if (target && event.isPrimary && event.button === 0) ripple(target, event.clientX, event.clientY);
  }, { passive: true, capture: true });
  document.addEventListener('keydown', event => {
    const target = event.target.closest(pressable);
    if (!target || event.repeat || (event.key !== 'Enter' && !(event.key === ' ' && target.matches('button,summary')))) return;
    lastKeyTarget = target;
    keyTime = performance.now();
    ripple(target);
  }, true);
  document.addEventListener('click', event => {
    const target = event.target.closest(pressable);
    if (target && event.detail === 0 && (lastKeyTarget !== target || performance.now() - keyTime > 850)) ripple(target);
  }, true);
}

export function revealPage(container, direction) {
  if (reduceMotion.matches || !Element.prototype.animate) return;
  const layers = container.querySelectorAll('.carousel,.collection-heading,.home-right,.detail-photo,.detail-info>h1,.options,.inquiry-cover,#inquiry,.culture-image,.culture-copy,.team-introduction,.works-heading,.work-grid,.narrow>h1,.narrow>.panel,.narrow>form,.narrow>.empty');
  const offset = direction === 'back' ? -5 : 8;
  Array.from(layers).slice(0, 4).forEach((layer, i) => {
    layer.animate([{ opacity: .74, transform: 'translateY(' + offset + 'px)' }, { opacity: 1, transform: 'none' }],
      { duration: 180, delay: Math.min(i, 2) * 20, easing: 'cubic-bezier(.2,.65,.25,1)', fill: 'backwards' });
  });
}
