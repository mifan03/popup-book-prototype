/* ============================================================
   我想赢，也不怕输 · 立体翻页书原型
   - CSS 3D硬页翻页引擎（无第三方依赖）
   - 分层剪纸弹出 / 视差 / 粒子 / WebAudio 合成音效
   ============================================================ */
(() => {
  'use strict';

  const D = window.BOOK_DATA || {};
  const TOTAL = 17;          // spreads 1..17
  const SHEETS = 18;         // sheets 0..17  (0 = cover leaf)
  const LAST = TOTAL + 1;    // 18 = closed at end page
  const NAMES = { 1: '我一定能赢！', 10: '我要赢！', 17: '我能赢！' };

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');

  const stage = $('stage');
  const book = $('book');
  const bookInner = book.querySelector('.book-inner');
  const sheetsEl = $('sheets');
  const popups = $('popups');
  const hint = $('hint');
  const pageLabel = $('page-label');
  const popTag = $('pop-tag');
  const speakTag = $('speak-tag');
  const track = $('track');
  const trackFill = $('track-fill');
  const navPrev = $('nav-prev');
  const navNext = $('nav-next');
  const btnReplay = $('btn-replay');
  const btnSound = $('btn-sound');
  const loading = $('loading');
  const loadingFill = $('loading-fill');
  const loadingText = $('loading-text');

  /* ============================================================
     Sound (WebAudio, no assets)
     ============================================================ */
  const Sound = (() => {
    let ctx = null, noise = null, on = true;
    function ensure() {
      if (!on) return null;
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch (e) { return null; }
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function getNoise(c) {
      if (noise) return noise;
      const len = Math.floor(c.sampleRate * 1.2);
      noise = c.createBuffer(1, len, c.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      return noise;
    }
    function env(g, t, a, d, peak) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    }
    function flip(half) {
      const c = ensure(); if (!c) return;
      const t = c.currentTime;
      const src = c.createBufferSource(); src.buffer = getNoise(c); src.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
      bp.frequency.setValueAtTime(480, t);
      bp.frequency.exponentialRampToValueAtTime(1900, t + (half ? 0.16 : 0.24));
      bp.frequency.exponentialRampToValueAtTime(380, t + (half ? 0.32 : 0.6));
      const g = c.createGain(); env(g, t, 0.07, half ? 0.3 : 0.52, half ? 0.1 : 0.2);
      src.connect(bp); bp.connect(g); g.connect(c.destination);
      src.start(t); src.stop(t + 0.9);
    }
    function thud() {
      const c = ensure(); if (!c) return;
      const t = c.currentTime;
      const o = c.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(130, t);
      o.frequency.exponentialRampToValueAtTime(52, t + 0.13);
      const g = c.createGain(); env(g, t, 0.006, 0.17, 0.22);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.3);
    }
    function pop() {
      const c = ensure(); if (!c) return;
      const t = c.currentTime;
      // paper pop
      const o = c.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(220, t);
      o.frequency.exponentialRampToValueAtTime(70, t + 0.16);
      const g = c.createGain(); env(g, t, 0.008, 0.2, 0.28);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.3);
      // airy burst
      const src = c.createBufferSource(); src.buffer = getNoise(c);
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2400;
      const g2 = c.createGain(); env(g2, t, 0.01, 0.14, 0.06);
      src.connect(hp); hp.connect(g2); g2.connect(c.destination);
      src.start(t); src.stop(t + 0.3);
      // sparkle
      [1046, 1318, 1568, 2093].forEach((f, i) => {
        const tt = t + 0.06 + i * 0.055;
        const s = c.createOscillator(); s.type = 'sine'; s.frequency.value = f;
        const sg = c.createGain(); env(sg, tt, 0.008, 0.34, 0.05);
        s.connect(sg); sg.connect(c.destination); s.start(tt); s.stop(tt + 0.45);
      });
    }
    function tap() {
      const c = ensure(); if (!c) return;
      const t = c.currentTime;
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 880;
      const g = c.createGain(); env(g, t, 0.004, 0.05, 0.05);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.1);
    }
    return {
      flip, thud, pop, tap,
      setOn(v) { on = v; if (!v && ctx) { try { ctx.suspend(); } catch (e) {} } else if (v) { ensure(); } },
      get on() { return on; }
    };
  })();

  /* ============================================================
     Narration (cute female voice, local mp3 assets)
     ============================================================ */
  const Narr = (() => {
    const audio = new Audio();
    audio.preload = 'auto';
    const preloaded = new Set();
    let enabled = true;
    let want = -1;

    function srcFor(v) {
      if (v >= 1 && v <= TOTAL) return `assets/audio/s${pad(v)}.mp3`;
      if (v === LAST) return 'assets/audio/end.mp3';
      return null;
    }
    function setSpeaking(on) {
      document.body.classList.toggle('speaking', !!on);
      if (speakTag) speakTag.hidden = !on;
    }
    audio.addEventListener('ended', () => {
      if (want === view) setSpeaking(false);
    });
    audio.addEventListener('error', () => setSpeaking(false));

    function stop() {
      want = -1;
      try { audio.pause(); } catch (e) {}
      setSpeaking(false);
    }
    function play(v) {
      if (!enabled) return;
      const src = srcFor(v);
      if (!src) { stop(); return; }
      want = v;
      audio.src = src;
      try { audio.currentTime = 0; } catch (e) {}
      setSpeaking(true);
      const p = audio.play();
      if (p && p.catch) {
        p.catch(() => {
          if (want !== v) return;
          setSpeaking(false);
          showHint('轻点书页翻页，故事会自动读给你听');
          setTimeout(hideHint, 4600);
        });
      }
    }
    function preload(v) {
      const src = srcFor(v);
      if (!src || preloaded.has(src)) return;
      preloaded.add(src);
      const a = new Audio();
      a.preload = 'auto';
      a.src = src;
    }
    return {
      play, stop, preload,
      setEnabled(on) { enabled = !!on; if (!on) stop(); },
      get enabled() { return enabled; }
    };
  })();

  /* ============================================================
     Particles (canvas)
     ============================================================ */
  const FX = (() => {
    const cv = $('fx'), cx = cv.getContext('2d');
    const COLORS = ['#ffd166', '#ff9f43', '#ff6b8b', '#5cc8e8', '#fff6dc', '#e63946', '#7bd389', '#c084fc'];
    let W = 0, H = 0, dpr = 1, raf = 0;
    let parts = [];
    let ambientOn = false, ambientAt = 0;

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.width = Math.floor(innerWidth * dpr);
      H = cv.height = Math.floor(innerHeight * dpr);
      cv.style.width = innerWidth + 'px';
      cv.style.height = innerHeight + 'px';
    }
    function push(x, y, opt) {
      parts.push(Object.assign({
        x: x * dpr, y: y * dpr,
        vx: 0, vy: 0, g: 0.12,
        s: 5, rot: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.25,
        c: COLORS[(Math.random() * COLORS.length) | 0],
        life: 1, decay: 0.012, shape: 'r', spin: 0
      }, opt));
    }
    function burst(x, y, n, pow) {
      pow = pow || 1;
      const k = (innerWidth / 1300 + 0.45) * pow;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = (2.0 + Math.random() * 5.2) * k;
        push(x, y, {
          vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2.2 * k,
          g: 0.10 + Math.random() * 0.10,
          s: 3.5 + Math.random() * 5.5,
          decay: 0.008 + Math.random() * 0.008,
          shape: Math.random() < 0.3 ? 'c' : 'r'
        });
      }
      start();
    }
    function fountain(x, y, n) {
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
        const v = 2.0 + Math.random() * 3.0;
        push(x, y, {
          vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          g: 0.09 + Math.random() * 0.05,
          s: 2.5 + Math.random() * 4,
          decay: 0.006 + Math.random() * 0.005,
          shape: Math.random() < 0.5 ? 'c' : 'r',
          vr: (Math.random() - 0.5) * 0.2
        });
      }
      start();
    }
    function start() { if (!raf) raf = requestAnimationFrame(tick); }
    function tick(ts) {
      cx.clearRect(0, 0, W, H);
      // ambient sparkle dust while on a popup spread
      if (ambientOn && ts - ambientAt > 420) {
        ambientAt = ts;
        const x = innerWidth * (0.15 + Math.random() * 0.7);
        push(x, innerHeight * (0.1 + Math.random() * 0.45), {
          vx: (Math.random() - 0.5) * 0.4, vy: 0.15 + Math.random() * 0.35,
          g: -0.004, s: 1.6 + Math.random() * 2.4,
          decay: 0.0035 + Math.random() * 0.003, shape: 'c', vr: 0.02
        });
      }
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.vy += p.g; p.vx *= 0.992; p.vy *= 0.995;
        p.x += p.vx * dpr; p.y += p.vy * dpr;
        p.rot += p.vr;
        p.life -= p.decay;
        if (p.life <= 0 || p.y > H + 40) { parts.splice(i, 1); continue; }
        cx.save();
        cx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));
        cx.translate(p.x, p.y);
        cx.rotate(p.rot);
        cx.fillStyle = p.c;
        const s = p.s * dpr;
        if (p.shape === 'c') {
          cx.beginPath(); cx.arc(0, 0, s * 0.5, 0, 6.283); cx.fill();
        } else {
          cx.fillRect(-s, -s * 0.42, s * 2, s * 0.84);
        }
        cx.restore();
      }
      raf = parts.length ? requestAnimationFrame(tick) : 0;
      if (!raf && ambientOn) start();
    }
    return {
      resize, burst, fountain,
      setAmbient(v) {
        ambientOn = !!v;
        if (ambientOn) start();
      }
    };
  })();

  /* ============================================================
     Sheets
     ============================================================ */
  // Lazy background assignment: faces show an inline low-res LQIP first, then
  // swap to the device-appropriate spread image once it finishes loading.
  const facesBySpread = new Map();
  const spreadPromises = new Map();
  function registerFace(v, el) {
    if (!facesBySpread.has(v)) facesBySpread.set(v, []);
    facesBySpread.get(v).push(el);
  }
  function ensureSpread(v, priority) {
    if (v < 0 || v > TOTAL) return Promise.resolve(false);
    if (spreadPromises.has(v)) return spreadPromises.get(v);
    const faces = facesBySpread.get(v) || [];
    const lq = (D._lqip && D._lqip[String(v)]) || '';
    if (lq) faces.forEach((el) => { el.style.backgroundImage = `url("${lq}")`; });
    const url = spreadUrl(v);
    const p = getImage(url, priority || 'auto').then((ok) => {
      if (ok) faces.forEach((el) => { el.style.backgroundImage = `url("${url}")`; });
      return ok;
    });
    spreadPromises.set(v, p);
    return p;
  }

  const sheetEls = [];
  for (let i = 0; i < SHEETS; i++) {
    const s = document.createElement('div');
    s.className = 'sheet';
    s.dataset.i = i;

    const front = document.createElement('div');
    front.className = 'face front';
    if (i === 0) {
      front.classList.add('cover');
      registerFace(0, front);
    } else {
      registerFace(i, front);
    }

    let back = document.createElement('div');
    if (i + 1 <= TOTAL) {
      back.className = 'face back';
      registerFace(i + 1, back);
    } else {
      back.className = 'face back endpage';
      back.innerHTML =
        '<div class="end-inner">' +
        '<div class="end-mark">完</div><div class="end-line"></div>' +
        '<p class="end-title">我想赢，也不怕输</p>' +
        '<p class="end-p">谢谢陪小艾读完这本书。<br>输赢之外，还有一起欢呼的人。</p>' +
        '<button class="btn-restart" type="button">再读一遍</button>' +
        '</div>';
    }
    s.append(front, back);
    sheetsEl.appendChild(s);
    sheetEls.push(s);
  }

  function stackZ(view, i, flipped) {
    // flipped (left stack): higher index on top; unflipped (right stack): lower index on top
    return flipped ? 4 + i * 0.5 : 4 + (SHEETS - 1 - i) * 0.5;
  }
  function applySheet(sheet, ry, z) {
    sheet.style.setProperty('--ry', ry);
    sheet.style.setProperty('--z', z);
  }

  /* ============================================================
     State & HUD
     ============================================================ */
  let view = 0;
  let busy = false;
  let scaleS = 1;
  let hintStage = 0;

  function chromeForView(v) {
    book.classList.toggle('closed-front', v === 0);
    book.classList.toggle('closed-back', v === LAST);
    // closed cover only shows one half (460px of the 920px book); shift by half
    // of that visible half, scaled with the book, so it stays centered.
    const tx = v === 0 ? -230 * scaleS : v === LAST ? 230 * scaleS : 0;
    book.style.setProperty('--tx', tx.toFixed(2) + 'px');
    book.style.setProperty('--spine-o', (v >= 1 && v <= TOTAL) ? 1 : 0);
    stage.style.setProperty('--sw', (v === 0 || v === LAST) ? 0.5 : 1);
  }

  function updateHud(v) {
    let label;
    if (v === 0) label = '封面';
    else if (v === LAST) label = '封底 · 完';
    else label = `跨页 ${v} / ${TOTAL}` + (NAMES[v] ? ` · ${NAMES[v]}` : '');
    pageLabel.textContent = label;
    const hasPop = !!D[String(v)];
    popTag.hidden = !hasPop;
    btnReplay.hidden = !hasPop;
    const fill = v === 0 ? 0 : Math.min(100, (v / TOTAL) * 100);
    trackFill.style.setProperty('--fill', fill.toFixed(2) + '%');
    document.querySelectorAll('.dot').forEach((d) => {
      d.classList.toggle('active', +d.dataset.v === v);
    });
    navPrev.disabled = v <= 0;
    navNext.disabled = v >= LAST;
    try { history.replaceState(null, '', '#' + v); } catch (e) {}
  }

  function showHint(text) {
    hint.textContent = text;
    hint.classList.remove('hide');
  }
  function hideHint() { hint.classList.add('hide'); }

  /* ============================================================
     Pop-ups
     ============================================================ */
  let popTimers = [];

  function clearPopups() {
    popTimers.forEach(clearTimeout); popTimers = [];
    popups.classList.remove('popped');
    popups.innerHTML = '';
    popups.dataset.view = '';
  }

  function buildPopups(v) {
    const cfg = D[String(v)];
    clearPopups();
    if (!cfg) return null;
    popups.dataset.view = v;
    cfg.pieces.forEach((p, i) => {
      const el = document.createElement('div');
      el.className = 'piece';
      el.style.setProperty('--l', p.l);
      el.style.setProperty('--t', p.t);
      el.style.setProperty('--w', p.w);
      el.style.setProperty('--h', p.h);
      el.style.setProperty('--pz', (p.z * 0.8).toFixed(1));
      el.style.setProperty('--d', p.d);
      el.style.setProperty('--f', p.f);
      if (p.m) {
        el.dataset.motion = p.m;
        el.style.setProperty('--sg', p.s != null ? p.s : (i % 2 ? -1 : 1));
        el.style.setProperty('--o', (i * 0.35).toFixed(2) + 's');
      }
      const isText = /_(text|title|toptext|bubble)(_|$)/.test(p.id);
      if (isText) el.classList.add('is-text');
      const inner = document.createElement('div');
      inner.className = 'inner';
      if (p.lqip && !isText) inner.style.backgroundImage = `url("${p.lqip}")`;
      const img = document.createElement('img');
      img.alt = ''; img.draggable = false; img.decoding = 'async';
      img.onload = () => {
        img.classList.add('loaded');
        // drop the blurred placeholder once the crisp image has faded in, so
        // its soft alpha edge never shows through transparent areas as a halo
        setTimeout(() => { inner.style.backgroundImage = ''; }, 360);
      };
      img.onerror = () => img.classList.add('loaded');
      img.src = assetUrl(p.src);
      inner.appendChild(img);
      el.appendChild(inner);
      popups.appendChild(el);
    });
    return cfg;
  }

  function showPopups(v) {
    const cfg = buildPopups(v);
    if (!cfg) { FX.setAmbient(false); updateHud(view); return; }
    popups.classList.remove('leaving');

    // measure flat anchors before animating
    const anchors = [...popups.children].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height * 0.62, z: parseFloat(el.style.getPropertyValue('--pz')) || 40 };
    });

    void popups.offsetWidth; // reflow → restart animations
    popups.classList.add('popped');

    // sound + sparkle FX synced with pieces
    const minD = Math.min(...cfg.pieces.map((p) => p.d));
    popTimers.push(setTimeout(() => Sound.pop(), minD + 180));
    cfg.pieces.forEach((p, i) => {
      const a = anchors[i];
      popTimers.push(setTimeout(() => {
        if (a && !popups.classList.contains('leaving')) FX.burst(a.x, a.y, 10 + Math.round(p.z / 14), 0.65 + p.z / 260);
      }, p.d + 380));
    });
    const r = book.getBoundingClientRect();
    popTimers.push(setTimeout(() => {
      if (!popups.classList.contains('leaving')) {
        FX.fountain(r.left + r.width / 2, r.top + r.height * 0.45, 26);
        Sound.pop();
      }
    }, minD + 520));

    FX.setAmbient(true);
  }

  /* ============================================================
     Flip engine
     ============================================================ */
  function afterLand() {
    Sound.thud();
    if (D[String(view)]) {
      showPopups(view);
    } else {
      clearPopups();
      FX.setAmbient(false);
    }
    if (hintStage === 0) {
      hintStage = 1;
      showHint('点击书页两侧或左右拖动翻页');
      popTimers.push(setTimeout(hideHint, 4600));
    }
    updateHud(view);
    Narr.play(view);
    prefetchView(view + 1);
    prefetchView(view - 1);
    preloadNearAudio(view);
  }

  function flip(dir) {
    if (busy) return;
    const v = view;
    if (dir > 0 && v >= LAST) return;
    if (dir < 0 && v <= 0) return;

    const idx = dir > 0 ? v : v - 1;
    const sheet = sheetEls[idx];
    const newView = v + dir;
    ensureSpread(newView);

    busy = true;
    hideHint();
    Sound.flip(false);
    Narr.stop();
    popups.classList.add('leaving');
    FX.setAmbient(false);
    popTimers.forEach(clearTimeout);

    book.classList.remove('no-trans');
    chromeForView(newView);

    sheet.classList.remove('dragging');
    sheet.classList.add('turning');
    // eslint-disable-next-line no-unused-expressions
    sheet.offsetWidth;
    applySheet(sheet, dir > 0 ? -180 : 0, stackZ(newView, idx, dir > 0));

    let done = false;
    const finish = () => {
      if (done) return; done = true;
      sheet.removeEventListener('transitionend', onEnd);
      sheet.classList.remove('turning');
      view = newView;
      busy = false;
      afterLand();
    };
    const onEnd = (e) => { if (e.target === sheet && e.propertyName === 'transform') finish(); };
    sheet.addEventListener('transitionend', onEnd);
    setTimeout(finish, 1020);
  }

  function setViewInstant(v) {
    view = v;
    book.classList.add('no-trans');
    sheetEls.forEach((s, i) => {
      s.classList.add('no-trans');
      const fl = i < view;
      applySheet(s, fl ? -180 : 0, stackZ(view, i, fl));
    });
    chromeForView(view);
    updateHud(view);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      book.classList.remove('no-trans');
      sheetEls.forEach((s) => s.classList.remove('no-trans'));
    }));
  }

  function jumpTo(v) {
    if (busy || v === view) return;
    if (Math.abs(v - view) === 1) { flip(v > view ? 1 : -1); return; }
    busy = true;
    hideHint();
    Sound.flip(false);
    Narr.stop();
    clearPopups();
    FX.setAmbient(false);
    ensureSpread(v);
    setViewInstant(v);
    busy = false;
    Sound.thud();
    if (D[String(v)]) showPopups(v);
    if (hintStage === 0) hintStage = 1;
    Narr.play(v);
    prefetchView(v + 1);
    prefetchView(v - 1);
    preloadNearAudio(v);
  }

  /* ============================================================
     Drag / click / keyboard
     ============================================================ */
  let drag = null;

  function onDown(e) {
    if (e.target.closest('button')) return;
    if (busy) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), active: false };
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.active) {
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.05) return;
      let dir = dx < 0 ? 1 : -1;
      if (dir === 1 && view >= LAST) dir = -1;
      if (dir === -1 && view <= 0) dir = 1;
      if ((dir === 1 && view >= LAST) || (dir === -1 && view <= 0)) return;
      const idx = dir === 1 ? view : view - 1;
      const sheet = sheetEls[idx];
      if (!sheet) return;
      drag.active = true;
      drag.dir = dir;
      drag.idx = idx;
      drag.sheet = sheet;
      ensureSpread(view + dir);
      drag.baseZ = stackZ(view, idx, dir === -1);
      drag.prog = 0;
      sheet.classList.remove('no-trans');
      sheet.classList.add('dragging', 'turning');
      popups.classList.add('leaving');
      FX.setAmbient(false);
      popTimers.forEach(clearTimeout);
      document.body.classList.add('dragging');
      hideHint();
      Sound.flip(true);
      Narr.stop();
    }
    if (drag.active) {
      const w = Math.max(220, 920 * scaleS * 0.56);
      let prog = drag.dir === 1 ? (-dx / w) : (dx / w);
      prog = Math.max(0, Math.min(1, prog));
      drag.prog = prog;
      const eased = prog * prog * (3 - 2 * prog) * 0.35 + prog * 0.65;
      const ry = drag.dir === 1 ? -180 * eased : -180 * (1 - eased);
      const z = drag.baseZ + prog * 14;
      drag.sheet.style.setProperty('--ry', ry.toFixed(2));
      drag.sheet.style.setProperty('--z', z.toFixed(2));
    }
  }

  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.upX = e.clientX; drag.upY = e.clientY;
    const dt = performance.now() - drag.t0;
    drag.moved = Math.abs(e.clientX - drag.x0) > 8 || Math.abs(e.clientY - drag.y0) > 8;
    let commit = false;
    if (drag.active) {
      const fast = dt < 300 && drag.prog > 0.10;
      commit = drag.prog > 0.32 || fast;
    }
    const d = drag; drag = null;
    releaseDragWith(d, commit);
  }

  function releaseDragWith(d, commit) {
    document.body.classList.remove('dragging');
    if (!d.active) {
      if (!d.moved) handleTap(d.upX, d.upY);
      return;
    }
    const sheet = d.sheet;
    const newView = view + d.dir;
    if (commit) {
      busy = true;
      sheet.classList.remove('dragging');
      chromeForView(newView);
      applySheet(sheet, d.dir === 1 ? -180 : 0, stackZ(newView, d.idx, d.dir === 1));
      let done = false;
      const finish = () => {
        if (done) return; done = true;
        sheet.removeEventListener('transitionend', onEnd);
        sheet.classList.remove('turning');
        view = newView;
        busy = false;
        afterLand();
      };
      const onEnd = (ev) => { if (ev.target === sheet && ev.propertyName === 'transform') finish(); };
      sheet.addEventListener('transitionend', onEnd);
      setTimeout(finish, 1020);
    } else {
      sheet.classList.remove('dragging');
      applySheet(sheet, d.dir === 1 ? 0 : -180, d.baseZ);
      if (popups.dataset.view === String(view) && popups.children.length) {
        popups.classList.remove('leaving');
        FX.setAmbient(true);
      }
      Narr.play(view);
      setTimeout(() => sheet.classList.remove('turning'), 900);
    }
  }

  function handleTap(x, y) {
    if (busy) return;
    if (view === 0) {
      // tap left of cover still opens
      flip(1);
      return;
    }
    if (view === LAST) { flip(-1); return; }
    const r = book.getBoundingClientRect();
    flip(x > r.left + r.width * 0.5 ? 1 : -1);
  }

  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onUp);
  stage.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ============================================================
     UI wiring
     ============================================================ */
  navPrev.addEventListener('click', () => { Sound.tap(); flip(-1); });
  navNext.addEventListener('click', () => { Sound.tap(); flip(1); });
  btnReplay.addEventListener('click', () => {
    if (busy || !D[String(view)]) return;
    Sound.tap();
    showPopups(view);
    Narr.play(view);
  });
  btnSound.addEventListener('click', () => {
    const on = !document.body.classList.toggle('sound-off');
    Sound.setOn(on);
    Narr.setEnabled(on);
    btnSound.setAttribute('aria-pressed', String(on));
    if (on) Narr.play(view); else Sound.tap();
  });
  document.querySelectorAll('.dot').forEach((d) => {
    d.addEventListener('click', (e) => {
      e.stopPropagation();
      Sound.tap();
      jumpTo(+d.dataset.v);
    });
  });
  track.addEventListener('click', (e) => {
    if (e.target.closest('.dot')) return;
    const r = track.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = Math.max(1, Math.min(TOTAL, Math.round(f * TOTAL)));
    Sound.tap();
    jumpTo(v);
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('.btn-restart')) {
      Sound.tap();
      jumpTo(0);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
      e.preventDefault(); Sound.tap(); flip(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault(); Sound.tap(); flip(-1);
    } else if (e.key === 'Home') {
      jumpTo(0);
    } else if (e.key === 'End') {
      jumpTo(LAST);
    }
  });

  /* ============================================================
     Layout / tilt
     ============================================================ */
  function computeScale() {
    const vw = innerWidth, vh = innerHeight;
    const small = vw < 760;
    const padX = small ? 14 : 56;
    const topH = small ? 54 : 78;
    const botH = small ? 92 : 112;
    const availW = vw - padX * 2;
    const availH = vh - topH - botH;
    const s = Math.max(0.18, Math.min(availW / 920, availH / 540));
    scaleS = s;
    stage.style.setProperty('--s', s.toFixed(4));
    stage.style.perspective = (2100 * s).toFixed(1) + 'px';
  }

  const tiltCur = { x: 9, y: 0 }, tiltTgt = { x: 9, y: 0 };
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (drag && drag.active) return;
    const nx = e.clientX / innerWidth - 0.5;
    const ny = e.clientY / innerHeight - 0.5;
    tiltTgt.y = nx * 7.5;
    tiltTgt.x = 9 - ny * 6;
  });
  window.addEventListener('pointerleave', () => { tiltTgt.x = 9; tiltTgt.y = 0; });

  function tickTilt() {
    tiltCur.x += (tiltTgt.x - tiltCur.x) * 0.075;
    tiltCur.y += (tiltTgt.y - tiltCur.y) * 0.075;
    bookInner.style.setProperty('--bx', tiltCur.x.toFixed(2) + 'deg');
    bookInner.style.setProperty('--by', tiltCur.y.toFixed(2) + 'deg');
    requestAnimationFrame(tickTilt);
  }

  window.addEventListener('resize', () => {
    computeScale();
    FX.resize();
    chromeForView(view);
  });

  /* ============================================================
     Boot
     ============================================================ */
  // Pick a responsive asset variant based on how many physical pixels the
  // spread actually occupies on this screen (book width = 920 * scaleS).
  function variantSuffix() {
    if (innerWidth < 760) return '-s';
    const need = 920 * scaleS * Math.min(2, window.devicePixelRatio || 1);
    return need <= 1550 ? '-m' : '';
  }
  function assetUrl(src) {
    const suf = variantSuffix();
    return suf ? src.replace(/\.webp$/, suf + '.webp') : src;
  }
  // The closed cover only shows a 460px-wide face, so it needs much less
  // resolution than an open spread; pick its variant from that real size.
  function coverUrl() {
    const need = 460 * scaleS * Math.min(2, window.devicePixelRatio || 1);
    const suf = need <= 560 ? '-s' : need <= 1000 ? '-m' : '';
    return `assets/spreads/spread-00${suf}.webp`;
  }
  function spreadUrl(v) {
    if (v === 0) return coverUrl();
    return assetUrl(`assets/spreads/spread-${pad(v)}.webp`);
  }

  // Shared image loader: deduplicates requests, keeps references alive, and
  // exposes per-request priority so current-page images win over warm-up.
  const imgCache = new Map();
  const imgRefs = [];
  function getImage(url, priority) {
    if (imgCache.has(url)) return imgCache.get(url);
    const rec = new Promise((res) => {
      let done = false;
      const fin = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        res(ok);
      };
      const t = setTimeout(() => fin(false), 15000);
      const im = new Image();
      im.decoding = 'async';
      if (priority && 'fetchPriority' in im) im.fetchPriority = priority;
      im.onload = () => fin(true);
      im.onerror = () => fin(false);
      im.src = url;
      imgRefs.push(im); // keep references so downloads are never GC'd/cancelled
    });
    imgCache.set(url, rec);
    return rec;
  }

  function prefetchPiece(src, priority) {
    if (!src) return;
    getImage(assetUrl(src), priority || 'auto');
  }

  function prefetchView(v, priority) {
    if (v < 0 || v > TOTAL) return;
    const pr = ensureSpread(v, priority || 'auto');
    if (v >= 1) {
      const cfg = D[String(v)];
      if (cfg) {
        const pieces = () => cfg.pieces.forEach((p) => prefetchPiece(p.src, priority || 'auto'));
        // let the page background win first; popup pieces start right after
        if (priority === 'low') pieces(); else pr.then(pieces);
      }
    }
  }

  function preloadNearAudio(v) {
    // Let current-page images & narration win bandwidth first.
    setTimeout(() => {
      Narr.preload(v + 1);
      Narr.preload(v - 1);
    }, 900);
  }

  let warmStarted = false;
  function warmRemaining() {
    if (warmStarted) return;
    warmStarted = true;
    // Warm remaining spreads + pieces lazily, nearest views first, low priority.
    const order = [];
    for (let d = 1; d <= TOTAL; d++) {
      const a = view + d, b = view - d;
      if (a <= TOTAL) order.push(a);
      if (b >= 0) order.push(b);
    }
    for (let v = 0; v <= TOTAL; v++) if (!order.includes(v)) order.push(v);
    const urls = [];
    const seen = new Set();
    const add = (u) => { if (!seen.has(u)) { seen.add(u); urls.push(u); } };
    order.forEach((v) => {
      add(spreadUrl(v));
      const cfg = v >= 1 ? D[String(v)] : null;
      if (cfg) cfg.pieces.forEach((p) => add(assetUrl(p.src)));
    });
    let idx = 0;
    const worker = async () => {
      while (idx < urls.length) {
        await getImage(urls[idx++], 'low');
      }
    };
    worker(); worker(); worker();
  }

  async function boot() {
    computeScale();
    FX.resize();
    requestAnimationFrame(tickTilt);

    // deep link (#1..#18)
    let startV = 0;
    const m = (location.hash || '').match(/(\d{1,2})/);
    if (m) startV = Math.max(0, Math.min(LAST, +m[1]));

    // First screen: apply inline LQIPs and start full images at high priority.
    const first = [];
    if (startV === 0) {
      first.push(ensureSpread(0, 'high'));
    } else if (startV >= 1 && startV <= TOTAL) {
      first.push(ensureSpread(startV, 'high'));
      const cfg = D[String(startV)];
      if (cfg) cfg.pieces.forEach((p) => first.push(getImage(assetUrl(p.src), 'high')));
    }

    setViewInstant(startV);
    hintStage = 0;

    // Update the progress bar as first-screen images arrive, but never keep
    // the curtain down for long: LQIPs are already visible underneath.
    let done = 0;
    const total = first.length;
    first.forEach((pr) => pr.then(() => {
      done++;
      const pct = total ? Math.min(96, Math.round((done / total) * 96)) : 96;
      loadingFill.style.width = pct + '%';
      loadingText.textContent = `正在装订绘本… ${pct}%`;
    }));
    await Promise.race([
      Promise.all(first),
      new Promise((r) => setTimeout(r, 500)),
    ]);
    loadingFill.style.width = '100%';
    loadingText.textContent = '正在装订绘本… 100%';
    loading.classList.add('done');

    if (startV === 0) {
      showHint('点击封面翻开');
    } else {
      showHint(startV === LAST ? '点击「再读一遍」重新开始' : '点击书页两侧或左右拖动翻页');
      setTimeout(hideHint, 4200);
      hintStage = 1;
      if (D[String(startV)]) setTimeout(() => showPopups(startV), 260);
      if (startV >= 1) setTimeout(() => Narr.play(startV), 320);
    }

    // Immediately warm neighbors so the first flip is instant.
    prefetchView(startV + 1);
    prefetchView(startV - 1);
    preloadNearAudio(startV);

    // Slowly warm remaining spreads + popup pieces in the background.
    setTimeout(warmRemaining, 1800);
  }

  boot();
})();
