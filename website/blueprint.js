/* 背景层：#lattice —— 六边形格点铺满视口，墨线沿格边随机蔓延（离屏预渲染静态格网，逐帧只画蔓延线）
   · 形态是直线；生长速度按缓动函数非线性（前快后慢），同一顶点向不同方向的速度彼此独立随机
   · 无沿边移动的亮点，只留下逐渐生长、淡出的线
   视差：格网随页面滚动以 PARALLAX 倍率缓慢移动，循环平铺
   reduced-motion：格网静态、无线条蔓延。 */
(() => {
  const latticeCanvas = document.querySelector('#lattice');
  if (!latticeCanvas) return;

  const ctx = latticeCanvas.getContext('2d');
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  const PARALLAX = 0.28;          /* 格网移动速度：页面文字的 28% */
  const HEX_S = 44;               /* 六边形外接圆半径 */
  const DY = HEX_S * Math.sqrt(3);/* 纵向平铺周期 */

  let width = 0;
  let height = 0;
  let gridH = 0;                  /* 离屏格网高度，取 DY 整数倍以便无缝平铺 */
  let dpr = 1;
  let animate = !motionQuery.matches;

  /* 静态格网离屏层：上千条边只画一次 */
  const grid = document.createElement('canvas');
  const gctx = grid.getContext('2d');

  let nodes = [];
  let edges = [];
  let pulses = [];
  let nextWaveAt = 0;

  function gridShift() {
    const y = window.scrollY || window.pageYOffset || 0;
    return (y * PARALLAX) % DY;
  }

  const easeInOut = v => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);
  const wave = (t, speed, phase) => (Math.sin(t * speed + phase) + 1) / 2;
  const mix = (a, b, v) => a + (b - a) * v;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    [latticeCanvas].forEach(canvas => {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
    });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gridH = (Math.ceil(height / DY) + 1) * DY;
    grid.width = Math.round(width * dpr);
    grid.height = Math.round(gridH * dpr);
    gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildLattice();
    paintLattice();
    paintStatic();
  }

  /* 静态重绘：reduced-motion / resize 时用，含视差偏移
     gridH 为 DY 整数倍且大于视口，单段即可无缝覆盖 */
  function paintStatic() {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(grid, 0, -gridShift(), width, gridH);
  }

  /* 平顶六边形铺排：顶点去重后成为格点，相邻顶点连成边 */
  function buildLattice() {
    nodes = [];
    edges = [];
    pulses = [];
    const s = HEX_S;
    const dx = s * 1.5;
    const dy = DY;
    const cols = Math.ceil(width / dx) + 2;
    const rows = Math.ceil(gridH / dy) + 2;
    const map = new Map();

    const nodeAt = (x, y) => {
      const key = Math.round(x * 2) + ',' + Math.round(y * 2);
      let index = map.get(key);
      if (index === undefined) {
        index = nodes.length;
        nodes.push({ x, y, adj: [] });
        map.set(key, index);
      }
      return index;
    };

    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const cx = c * dx - s;
        const cy = r * dy + (c % 2 ? dy / 2 : 0) - s;
        if (cx < -s * 2 || cy < -s * 2 || cx > width + s * 2 || cy > gridH + s * 2) continue;
        const ring = [];
        for (let k = 0; k < 6; k++) {
          const angle = (Math.PI / 3) * k;
          ring.push(nodeAt(cx + Math.cos(angle) * s, cy + Math.sin(angle) * s));
        }
        for (let k = 0; k < 6; k++) {
          const a = ring[k];
          const b = ring[(k + 1) % 6];
          if (nodes[a].adj.indexOf(b) !== -1) continue;
          nodes[a].adj.push(b);
          nodes[b].adj.push(a);
          edges.push({ a, b });
        }
      }
    }
  }

  function paintLattice() {
    gctx.clearRect(0, 0, width, gridH);
    gctx.lineWidth = 1;
    gctx.strokeStyle = 'rgba(18, 19, 22, .055)';
    gctx.beginPath();
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      const A = nodes[edge.a];
      const B = nodes[edge.b];
      gctx.moveTo(A.x, A.y);
      gctx.lineTo(B.x, B.y);
    }
    gctx.stroke();

    /* 顶点：比边略重，让“格点”成为纹理主体 */
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const pulse = 0.14 + 0.05 * Math.sin(i * 0.7);
      gctx.fillStyle = 'rgba(18, 19, 22, ' + pulse.toFixed(3) + ')';
      gctx.fillRect(n.x - 0.7, n.y - 0.7, 1.4, 1.4);
    }
  }

  /* 墨线蔓延：从随机格点出发，沿边接力生长。
     子边严格等父边抵达该格点后才起步，无错位；每条边生长时长独立随机，
     因此同一顶点向不同方向的延伸速度有差异。 */
  const easeOutCubic = v => 1 - Math.pow(1 - v, 3);

  function spawnWave(now) {
    if (!nodes.length) return;
    const start = Math.floor(Math.random() * nodes.length);
    const visited = new Set([start]);
    const arrive = new Map([[start, now]]);  /* 波前抵达每个格点的时刻 */
    let frontier = [start];
    let made = 0;
    for (let depth = 0; depth < 9 && made < 72; depth++) {
      const next = [];
      const branchChance = 0.52 - depth * 0.045;  /* 越往外分支越少，避免指数爆炸 */
      for (let i = 0; i < frontier.length && made < 72; i++) {
        const from = frontier[i];
        const candidates = nodes[from].adj.filter(n => !visited.has(n));
        if (!candidates.length) continue;
        const branches = Math.min(candidates.length, 1 + (Math.random() < branchChance ? 1 : 0));
        for (let k = 0; k < branches && made < 72; k++) {
          const pick = candidates[Math.floor(Math.random() * candidates.length)];
          if (pick === undefined || visited.has(pick)) continue;
          visited.add(pick);
          next.push(pick);
          /* 父边抵达时刻 = 子边起步时刻，波前严格接力 */
          const born = arrive.get(from);
          const dur = 320 + Math.random() * 700;   /* 单边独立生长时长 → 速度差异 */
          pulses.push({
            a: from,
            b: pick,
            born,
            dur,
            tail: 0.45 + Math.random() * 0.75      /* 生长完成后淡出时长（相对 dur） */
          });
          arrive.set(pick, born + dur);
          made++;
        }
      }
      frontier = next;
      if (!frontier.length) break;
    }
    if (pulses.length > 420) pulses.splice(0, pulses.length - 420);
  }

  function drawPulses(now) {
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      const t = (now - p.born) / p.dur;
      if (t < 0) continue;
      if (t > 1 + p.tail) {
        pulses.splice(i, 1);
        continue;
      }
      const A = nodes[p.a];
      const B = nodes[p.b];
      if (!A || !B) { pulses.splice(i, 1); continue; }

      /* 形态是直线；缓出生长让速度前快后慢，非线性但连续平滑 */
      const grow = easeOutCubic(Math.min(1, t));
      if (grow <= 0.001) continue;
      const alpha = 0.5 * Math.pow(t <= 1 ? 1 : 1 - (t - 1) / p.tail, 1.45);
      ctx.strokeStyle = 'rgba(18, 19, 22, ' + alpha.toFixed(3) + ')';
      ctx.lineWidth = 1.25;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(A.x + (B.x - A.x) * grow, A.y + (B.y - A.y) * grow);
      ctx.stroke();
    }
  }

  let lastFrame = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!animate) return;
    if (now - lastFrame < 33) return;
    lastFrame = now;

    const shift = gridShift();
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(grid, 0, -shift, width, gridH);

    if (now > nextWaveAt) {
      spawnWave(now);
      nextWaveAt = now + 950 + Math.random() * 1100;
    }
    /* 蔓延线与格网共用坐标，随视差一起平移 */
    ctx.save();
    ctx.translate(0, -shift);
    drawPulses(now);
    ctx.restore();
  }

  window.addEventListener('resize', resize, { passive: true });
  /* reduced-motion 下没有动画帧，滚动时手动重绘视差层 */
  window.addEventListener('scroll', () => {
    if (!animate) paintStatic();
  }, { passive: true });
  motionQuery.addEventListener('change', event => {
    animate = !event.matches;
    if (!animate) paintStatic();
  });

  resize();
  if (animate) {
    nextWaveAt = performance.now() + 200;
    requestAnimationFrame(frame);
  }
})();