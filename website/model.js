/* 短袖点云模型：纯 Canvas 2D 软件渲染，无第三方库
   · 点云来自 Tshirt.usdz 网格表面采样：面内均匀 + 领口/袖口/下摆/褶皱边缘加密
   · 每帧绕 Y 轴慢转、轻微俯仰、整体悬浮；点按旋转后法线做墨色明暗
   · 鱼群逃散：鼠标进入点时，附近点在模型局部 3D 空间受冲量逸散，弹簧阻尼归位
   reduced-motion：无自动摆动/悬浮，但保留鼠标交互反馈 */
(() => {
  const canvas = document.querySelector('#shirt');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mesh = window.TSHIRT_MESH;
  if (!mesh || !mesh.verts || !mesh.faces) return;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let focal = 800;
  let cx = 0;
  let cy = 0;
  let animate = !motionQuery.matches;
  let visible = true;

  const CAM = 5.2;
  const verts = mesh.verts;
  const faces = mesh.faces;
  const VN = verts.length;
  const FN = faces.length;

  /* ---------- 平滑顶点法线（用于边缘插值与光照） ---------- */
  const faceNormals = new Array(FN);
  const vnorm = new Array(VN);
  for (let i = 0; i < VN; i++) vnorm[i] = [0, 0, 0];
  for (let i = 0; i < FN; i++) {
    const f = faces[i];
    const a = verts[f[0]], b = verts[f[1]], c = verts[f[2]];
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const mag = Math.hypot(nx, ny, nz) || 1;
    nx /= mag; ny /= mag; nz /= mag;
    faceNormals[i] = [nx, ny, nz];
    for (let k = 0; k < 3; k++) {
      const vi = f[k];
      vnorm[vi][0] += nx; vnorm[vi][1] += ny; vnorm[vi][2] += nz;
    }
  }
  for (let i = 0; i < VN; i++) {
    const n = vnorm[i];
    const mag = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= mag; n[1] /= mag; n[2] /= mag;
  }

  /* ---------- 表面采样 ----------
     1) 面内按面积加权随机采样，保证大面积区域不空
     2) 边界边（开口：领口/袖口/下摆）与高曲率边（褶皱）沿线加密
     边缘点带 edge 标记，绘制时更大更黑，形成描边感 */
  const MAX_POINTS = 20000;
  const base = new Float32Array(MAX_POINTS * 3);
  const nrm = new Float32Array(MAX_POINTS * 3);
  const edge = new Uint8Array(MAX_POINTS);
  const seed = new Float32Array(MAX_POINTS);
  const off = new Float32Array(MAX_POINTS * 3);
  const vel = new Float32Array(MAX_POINTS * 3);
  const scrX = new Float32Array(MAX_POINTS);
  const scrY = new Float32Array(MAX_POINTS);
  const escapeAt = new Float32Array(MAX_POINTS);  /* 起散时刻，-1 表示未在逸散 */
  escapeAt.fill(-1);
  let NP = 0;

  function addPoint(x, y, z, nx, ny, nz, isEdge) {
    if (NP >= MAX_POINTS) return;
    const i3 = NP * 3;
    base[i3] = x; base[i3 + 1] = y; base[i3 + 2] = z;
    const m = Math.hypot(nx, ny, nz) || 1;
    nrm[i3] = nx / m; nrm[i3 + 1] = ny / m; nrm[i3 + 2] = nz / m;
    edge[NP] = isEdge ? 1 : 0;
    seed[NP] = Math.random();
    NP++;
  }

  const cdf = new Float64Array(FN);
  let areaSum = 0;
  for (let i = 0; i < FN; i++) {
    const f = faces[i];
    const a = verts[f[0]], b = verts[f[1]], c = verts[f[2]];
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    areaSum += Math.hypot(nx, ny, nz) * 0.5;
    cdf[i] = areaSum;
  }

  const SURFACE_POINTS = 9000;
  for (let s = 0; s < SURFACE_POINTS; s++) {
    const target = Math.random() * areaSum;
    let lo = 0, hi = FN - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < target) lo = mid + 1; else hi = mid;
    }
    const f = faces[lo];
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const a = verts[f[0]], b = verts[f[1]], c = verts[f[2]];
    const na = vnorm[f[0]], nb = vnorm[f[1]], nc = vnorm[f[2]];
    addPoint(
      a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]),
      a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]),
      a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]),
      na[0] + u * (nb[0] - na[0]) + v * (nc[0] - na[0]),
      na[1] + u * (nb[1] - na[1]) + v * (nc[1] - na[1]),
      na[2] + u * (nb[2] - na[2]) + v * (nc[2] - na[2]),
      0
    );
  }

  /* 边表：key = min*VN + max */
  const edgeMap = new Map();
  for (let i = 0; i < FN; i++) {
    const f = faces[i];
    for (let k = 0; k < 3; k++) {
      const a = f[k], b = f[(k + 1) % 3];
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const key = lo * VN + hi;
      let rec = edgeMap.get(key);
      if (!rec) {
        rec = { a: lo, b: hi, n: 0, f1: -1, f2: -1, angle: 0 };
        edgeMap.set(key, rec);
      }
      if (rec.n === 0) rec.f1 = i; else if (rec.n === 1) rec.f2 = i;
      rec.n++;
    }
  }
  for (const rec of edgeMap.values()) {
    if (rec.n === 2) {
      const n1 = faceNormals[rec.f1], n2 = faceNormals[rec.f2];
      rec.angle = Math.acos(Math.max(-1, Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2])));
    }
  }

  for (const rec of edgeMap.values()) {
    const isOpen = rec.n === 1;
    const isCrease = rec.n === 2 && rec.angle > 0.58;
    if (!isOpen && !isCrease) continue;
    const a = verts[rec.a], b = verts[rec.b];
    const na = vnorm[rec.a], nb = vnorm[rec.b];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    /* 跳过减面产生的短裂缝边——它们的采样点会飘离表面，形成悬空黑点 */
    const minLen = isOpen ? 0.06 : 0.09;
    if (len < minLen) continue;
    /* 开口边更密，褶皱边次之；点数克制，避免沿边排成直线 */
    const spacing = isOpen ? 0.024 : 0.034;
    const steps = Math.max(1, Math.ceil(len / spacing));
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.15 + Math.random() * 0.7) / steps;
      /* 横向抖动打散直线感，仍贴合表面 */
      const jx = (Math.random() - 0.5) * 0.008;
      const jy = (Math.random() - 0.5) * 0.008;
      const jz = (Math.random() - 0.5) * 0.008;
      addPoint(
        a[0] + t * (b[0] - a[0]) + jx,
        a[1] + t * (b[1] - a[1]) + jy,
        a[2] + t * (b[2] - a[2]) + jz,
        na[0] + t * (nb[0] - na[0]),
        na[1] + t * (nb[1] - na[1]),
        na[2] + t * (nb[2] - na[2]),
        1
      );
    }
  }

  const L = (() => {
    const l = [-0.42, 0.52, -0.74];
    const m = Math.hypot(l[0], l[1], l[2]);
    return [l[0] / m, l[1] / m, l[2] / m];
  })();

  /* 墨色阶：亮部浅而小，暗部深而大；edge 单独一档形成轮廓 */
  const INK = [
    'rgba(26,27,32,0.20)', 'rgba(26,27,32,0.27)', 'rgba(25,26,31,0.34)', 'rgba(24,25,30,0.41)',
    'rgba(23,24,29,0.49)', 'rgba(21,22,27,0.58)', 'rgba(19,20,25,0.67)', 'rgba(17,18,23,0.78)'
  ];
  const C_EDGE = 'rgba(14,15,19,0.94)';
  const C_BACK = 'rgba(26,27,32,0.09)';
  /* 逸散点色阶：位置（衣服局部坐标）+ 时间（逸散持续时长）共同决定
     色相 275°紫 → 210°蓝 → 145°绿，12 档；拖尾同色系更淡 */
  const ESC_STEPS = 12;
  const ESCAPE_PALETTE = [];
  const TRAIL_PALETTE = [];
  for (let i = 0; i < ESC_STEPS; i++) {
    const hue = Math.round(275 - (i / (ESC_STEPS - 1)) * 130);
    ESCAPE_PALETTE.push('hsla(' + hue + ',64%,54%,0.80)');
    TRAIL_PALETTE.push('hsla(' + hue + ',72%,66%,0.32)');
  }
  const buckets = [];
  for (let i = 0; i < 8; i++) buckets.push([]);
  const backBucket = [];
  const edgeBucket = [];
  const escapeBuckets = [];
  for (let i = 0; i < ESC_STEPS; i++) escapeBuckets.push([]);

  /* 鼠标交互 */
  let mx = -9999, my = -9999, mouseIn = false;
  const RADIUS = 125;
  const F_PUSH = 0.075;
  const SPRING = 0.030;
  const DAMP = 0.90;

  canvas.addEventListener('pointermove', event => {
    const r = canvas.getBoundingClientRect();
    mx = event.clientX - r.left;
    my = event.clientY - r.top;
    mouseIn = true;
  }, { passive: true });
  canvas.addEventListener('pointerleave', () => { mouseIn = false; }, { passive: true });

  function resize() {
    width = canvas.clientWidth || 800;
    height = canvas.clientHeight || 480;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    focal = Math.min(height * 2.0, width * 1.05);
    cx = width / 2;
    cy = height * 0.47;
    if (!animate) draw(0);
  }

  function draw(now) {
    const t = animate ? now / 1000 : 0;
    const ry = animate ? Math.sin(t * 0.28) * 0.32 : 0.26;
    const rx = animate ? 0.11 + Math.sin(t * 0.5) * 0.035 : 0.11;
    const floatY = animate ? Math.sin(t * 0.8) * height * 0.008 : 0;
    const cY = Math.cos(ry), sY = Math.sin(ry);
    const cX = Math.cos(rx), sX = Math.sin(rx);
    const s0 = focal / CAM;

    /* 悬浮软阴影 */
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.translate(cx, cy + height * 0.4);
    ctx.scale(1, 0.15);
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, height * 0.46);
    shade.addColorStop(0, 'rgba(18,19,22,.12)');
    shade.addColorStop(0.55, 'rgba(18,19,22,.04)');
    shade.addColorStop(1, 'rgba(18,19,22,0)');
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.arc(0, 0, height * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    for (let i = 0; i < 8; i++) buckets[i].length = 0;
    backBucket.length = 0;
    edgeBucket.length = 0;
    for (let i = 0; i < ESC_STEPS; i++) escapeBuckets[i].length = 0;

    for (let p = 0; p < NP; p++) {
      const i3 = p * 3;
      const bx = base[i3], by = base[i3 + 1], bz = base[i3 + 2];
      let ox = off[i3], oy = off[i3 + 1], oz = off[i3 + 2];
      let vx = vel[i3], vy = vel[i3 + 1], vz = vel[i3 + 2];

      /* 用上一帧屏幕位置判定鼠标距离，省一次投影 */
      if (mouseIn) {
        const dx = scrX[p] - mx;
        const dy = scrY[p] - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < RADIUS * RADIUS) {
          const d = Math.sqrt(d2) || 1;
          const fall = (1 - d / RADIUS);
          const f = F_PUSH * fall * fall;
          /* 屏幕逃逸方向反投影到局部空间 + 法线朝外 + 相位扰动（鱼群感） */
          const ux = dx / d, uy = dy / d;
          const lx = ux * cY - uy * sX * sY;
          const ly = -uy * cX;
          const lz = ux * sY + uy * sX * cY;
          const ph = seed[p] * 6.283;
          vx += f * (lx * 0.60 + nrm[i3] * 0.90 + Math.sin(ph + t * 1.7) * 0.24);
          vy += f * (ly * 0.60 + nrm[i3 + 1] * 0.90 + Math.cos(ph * 1.3 + t * 1.4) * 0.24);
          vz += f * (lz * 0.60 + nrm[i3 + 2] * 0.90 + Math.sin(ph * 0.7 + t * 2.1) * 0.24);
        }
      }

      /* 弹簧归位 + 阻尼（开场爆炸期间用弱弹簧，让爆炸更舒展） */
      const spring = burstAt >= 0 && now - burstAt < 1400 ? 0.011 : SPRING;
      vx = (vx - spring * ox) * DAMP;
      vy = (vy - spring * oy) * DAMP;
      vz = (vz - spring * oz) * DAMP;
      ox += vx; oy += vy; oz += vz;
      const dist2 = ox * ox + oy * oy + oz * oz;
      if (dist2 > 0.49) {
        const k = 0.7 / Math.sqrt(dist2);
        ox *= k; oy *= k; oz *= k;
        vx *= 0.6; vy *= 0.6; vz *= 0.6;
      }
      off[i3] = ox; off[i3 + 1] = oy; off[i3 + 2] = oz;
      vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
      const escaping = dist2 > 0.0016;
      /* 滞回：必须真正回到原位附近才清掉起散时刻，避免平衡点抖动导致时间重置 */
      if (escaping && escapeAt[p] < 0) escapeAt[p] = now;
      else if (dist2 < 0.0004 && escapeAt[p] >= 0) escapeAt[p] = -1;

      /* 旋转（点 + 局部偏移一起转，逸散跟随衣服） */
      const x1 = (bx + ox) * cY + (bz + oz) * sY;
      const z1 = -(bx + ox) * sY + (bz + oz) * cY;
      const y1 = (by + oy) * cX - z1 * sX;
      const z2 = (by + oy) * sX + z1 * cX;
      const s = focal / (CAM + z2);
      const px = cx + x1 * s;
      const py = cy - y1 * s + floatY;
      scrX[p] = px; scrY[p] = py;

      if (px < -8 || px > width + 8 || py < -8 || py > height + 8) continue;

      /* 法线旋转后判正背面；背面淡化处理，保留体积感 */
      const nx0 = nrm[i3], ny0 = nrm[i3 + 1], nz0 = nrm[i3 + 2];
      const nx1 = nx0 * cY + nz0 * sY;
      const nz1 = -nx0 * sY + nz0 * cY;
      const ny1 = ny0 * cX - nz1 * sX;
      const nz2 = ny0 * sX + nz1 * cX;

      /* 视角轮廓带：法线侧向的点自然投影压缩，这里再放大加深，强化边缘密度感 */
      const silhouette = Math.max(0, 1 - Math.abs(nz2) / 0.30);
      const size = Math.max(0.8, Math.min(3.0,
        (edge[p] ? 1.80 : 1.32) * (1 + 0.48 * silhouette) * s / s0));
      if (escaping) {
        /* 紫蓝绿渐变：位置（衣服局部 x/y）+ 逸散持续时长共同决定色阶 */
        const spatial = Math.max(0, Math.min(1,
          ((by + 1) * 0.5) * 0.75 + ((bx + 1) * 0.5) * 0.25));
        const temporal = Math.max(0, Math.min(1, (now - escapeAt[p]) / 1400));
        const blend = Math.max(0, Math.min(1, spatial * 0.45 + temporal * 0.55));
        let lv = Math.floor(blend * (ESC_STEPS - 1));
        if (lv < 0) lv = 0; else if (lv >= ESC_STEPS) lv = ESC_STEPS - 1;

        /* 速度拖尾 */
        const rsx = vx * cY + vz * sY;
        const rsy = -(vy * cX - (-(vx * sY) + vz * cY) * sX);
        const sp = Math.hypot(rsx, rsy);
        const tail = Math.min(11, sp * s0 * 0.24);
        if (tail > 1.2) {
          escapeBuckets[lv].push([px, py, px - rsx / sp * tail, py - rsy / sp * tail, size]);
        } else {
          escapeBuckets[lv].push([px, py, px, py, size]);
        }
        continue;
      }
      if (nz2 > 0.06) {
        backBucket.push([px, py, Math.max(0.7, size * 0.65)]);
        continue;
      }
      if (edge[p]) {
        edgeBucket.push([px, py, size]);
        continue;
      }
      const nd = Math.max(0, nx1 * L[0] + ny1 * L[1] + nz2 * L[2]);
      const lum = (0.24 + 0.76 * Math.pow(nd, 0.72)) * (1 - 0.18 * Math.abs(nx1));
      let lv = 7 - Math.floor(lum * 8);
      lv += Math.round(silhouette * 2);
      if (lv < 0) lv = 0; else if (lv > 7) lv = 7;
      buckets[lv].push([px, py, size]);
    }

    /* 批量绘制：每个色阶一次 fill，避免上万次 fillStyle 切换 */
    function dots(bucket, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < bucket.length; i++) {
        const q = bucket[i];
        ctx.rect(q[0] - q[2] * 0.5, q[1] - q[2] * 0.5, q[2], q[2]);
      }
      ctx.fill();
    }
    /* 逸散桶：[px,py,尾端x,尾端y,size]，尺寸在第 5 项 */
    function escapeDots(bucket, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < bucket.length; i++) {
        const q = bucket[i];
        ctx.rect(q[0] - q[4] * 0.5, q[1] - q[4] * 0.5, q[4], q[4]);
      }
      ctx.fill();
    }
    dots(backBucket, C_BACK);
    for (let i = 0; i < 8; i++) dots(buckets[i], INK[i]);
    dots(edgeBucket, C_EDGE);

    /* 逸散点：按色阶分批，每批先画同色拖尾、再画点 */
    ctx.lineWidth = 1.3;
    for (let b = 0; b < ESC_STEPS; b++) {
      const bucket = escapeBuckets[b];
      if (!bucket.length) continue;
      ctx.strokeStyle = TRAIL_PALETTE[b];
      ctx.beginPath();
      for (let i = 0; i < bucket.length; i++) {
        const q = bucket[i];
        if (q[0] === q[2] && q[1] === q[3]) continue;
        ctx.moveTo(q[2], q[3]);
        ctx.lineTo(q[0], q[1]);
      }
      ctx.stroke();
      escapeDots(bucket, ESCAPE_PALETTE[b]);
    }
  }

  let lastFrame = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible) return;
    if (!animate && !mouseIn) {
      /* 静止且无交互：保持归位后的一次静态绘制 */
      if (!frame.settled) {
        let moving = false;
        for (let i = 0; i < NP * 3; i++) {
          if (Math.abs(vel[i]) > 0.0005 || Math.abs(off[i]) > 0.0005) { moving = true; break; }
        }
        if (!moving) frame.settled = true;
      }
      if (frame.settled) return;
    } else {
      frame.settled = false;
    }
    if (now - lastFrame < 24) return;
    lastFrame = now;
    draw(now);
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
    }, { threshold: 0.05 }).observe(canvas);
  }

  window.addEventListener('resize', resize, { passive: true });
  motionQuery.addEventListener('change', event => {
    animate = !event.matches;
    frame.settled = false;
    draw(performance.now());
  });

  /* ---------- 开场彩色爆炸 ----------
     所有点获得向外的初速度，在 3D 空间炸开（走逸散色阶：紫→蓝→绿渐变），
     弹簧阻尼把它们聚回 T 恤形状。reduced-motion 下跳过。 */
  let burstAt = -1;
  function burst() {
    if (!animate || window.__SKIP_BURST__) return;
    burstAt = performance.now();
    for (let p = 0; p < NP; p++) {
      const i3 = p * 3;
      const th = Math.random() * 6.283;                 /* 水平方向角 */
      const up = Math.random() * 1.6 - 0.3;             /* 垂直分量，略偏上 */
      const power = 0.055 + Math.random() * 0.075;      /* 每点速度独立随机 */
      vel[i3] = Math.cos(th) * power;
      vel[i3 + 1] = up * power;
      vel[i3 + 2] = Math.sin(th) * power;
      off[i3] = Math.cos(th) * 0.04;
      off[i3 + 1] = up * 0.04;
      off[i3 + 2] = Math.sin(th) * 0.04;
      escapeAt[p] = performance.now();                  /* 点亮彩色渐变计时 */
    }
    frame.settled = false;
  }

  resize();
  requestAnimationFrame(frame);
  burst();
})();
