/* =========================================================
 * 火柴人对战 · 主流程 / UI / 三种模式 / 渲染循环
 * 摇杆布局可配置 · 蓄力跳 · 能量盾 · 地图库 · 自适应性能
 * ======================================================= */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const clamp = Physics.clamp;
  const STEP = 1 / 120;
  const SAVE_KEY = 'huochairen-duizhan-v2';
  const PALETTE = ['#e2513f', '#2f6fd0', '#2f9e6d', '#8b6ce0', '#e29b2f', '#2c3542', '#d8578f', '#3aa6b9'];
  const PV_SCALE = 800 / 1280;   // 摇杆预览相对战场的缩放

  const DEFAULT_JOY = [{ size: 1, x: 120, y: 608 }, { size: 1, x: 1160, y: 608 }];
  const DEFAULT_JOY_OPT = { sensitivity: 1, dead: .14, spinGain: 1, floating: false };
  const DEFAULT_DESKTOP = { enabled: 'auto', scheme: 'hybrid', mouseGain: 1, keyRate: 13.5, showHints: true };
  const DEFAULT_SETTINGS = {
    colors: [PALETTE[0], PALETTE[1]],
    w1: 'dao', w2: 'jian',
    aiLevel: 1, hpBar: true, mirror: false, trail: false, lowfx: false,
    mapId: 'platform', map: null,
    joy: JSON.parse(JSON.stringify(DEFAULT_JOY)),
    joyOpt: Object.assign({}, DEFAULT_JOY_OPT),
    desktop: Object.assign({}, DEFAULT_DESKTOP)
  };

  let S = loadSettings();
  let screen = 'menu';
  let mode = 'single';
  let state = 'idle';           // idle | countdown | playing | paused | over
  let world = null;
  let input = null;
  let ai = null;
  let net = new Net.NetClient();
  let snapBuf = new Net.SnapshotBuffer(110);
  let remoteInput = null;
  let selectedWeapon = 'dao';
  let weaponGroup = 'classic';
  let countdownLeft = 0;
  let lastTs = 0, acc = 0, lastHp = [100, 100];
  let netInputTimer = 0, netStateTimer = 0, pendingJump = false;
  let resultTimer = 0;
  let pendingResult = null;
  let lastWinner = 0;
  let localSpin = 0;
  let desktop = (typeof Desktop !== 'undefined') ? new Desktop.DesktopControls('game-canvas') : null;
  let deskReturn = 'menu';
  let joyPage = 'layout';
  let joyEditPlayer = 0;
  let joyReturn = { screen: 'menu', state: 'idle' };
  let gameCtx = null;
  let perfFrames = 0, perfSlow = 0, perfLow = false;
  const hudCache = {};

  function loadSettings() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { /* 忽略 */ }
    if (!raw) { try { raw = JSON.parse(localStorage.getItem('ragdoll-duel-settings-v1') || 'null'); } catch (e) { /* 旧版存档 */ } }
    const s = Object.assign({}, DEFAULT_SETTINGS, raw || {});
    s.colors = Array.isArray(s.colors) && s.colors.length >= 2 ? s.colors.slice(0, 2) : DEFAULT_SETTINGS.colors.slice();
    s.joy = Array.isArray(s.joy) && s.joy.length >= 2
      ? s.joy.slice(0, 2).map((j, i) => Object.assign({}, DEFAULT_JOY[i], j || {}))
      : JSON.parse(JSON.stringify(DEFAULT_JOY));
    s.joyOpt = Object.assign({}, DEFAULT_JOY_OPT, (raw && raw.joyOpt) || {});
    s.desktop = Object.assign({}, DEFAULT_DESKTOP, (raw && raw.desktop) || {});
    if (!['auto', 'on', 'off'].includes(s.desktop.enabled)) s.desktop.enabled = 'auto';
    if (!['hybrid', 'keyboard'].includes(s.desktop.scheme)) s.desktop.scheme = 'hybrid';
    return s;
  }
  function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) { /* 容量不足时忽略 */ } }

  function currentMap() {
    if (S.map) return normalizeMap(S.map);
    return (typeof Maps !== 'undefined' && Maps.get(S.mapId)) || Physics.DEFAULT_MAP;
  }
  function normalizeMap(raw) {
    const d = Physics.DEFAULT_MAP;
    const num = (v, f) => typeof v === 'number' && isFinite(v) ? v : f;
    const rects = arr => Array.isArray(arr) ? arr.filter(r => r && typeof r === 'object').map(r => ({
      x: num(r.x, 0), y: num(r.y, 588), w: num(r.w, 200), h: num(r.h, 120), color: r.color || '#e7ecf3'
    })) : [];
    const b = raw.bounds || d.bounds;
    const bg = raw.background || d.background;
    const closed = !!(raw.closed || b.closed);
    const out = {
      name: String(raw.name || '自定义地图').slice(0, 24),
      desc: String(raw.desc || '自定义导入 · 平台与陷阱'),
      closed,
      platforms: rects(raw.platforms).length ? rects(raw.platforms) : d.platforms,
      walls: rects(raw.walls),
      hazards: rects(raw.hazards).map((h, i) => Object.assign({ type: 'spike', power: 1, push: 0 }, (raw.hazards || [])[i] || {}, h)),
      spawns: Array.isArray(raw.spawns) && raw.spawns.length >= 2
        ? [{ x: num(raw.spawns[0].x, 400), y: num(raw.spawns[0].y, 588) }, { x: num(raw.spawns[1].x, 880), y: num(raw.spawns[1].y, 588) }]
        : d.spawns,
      bounds: {
        left: num(b.left, d.bounds.left), right: num(b.right, d.bounds.right),
        top: num(b.top, d.bounds.top), bottom: num(b.bottom, d.bounds.bottom), closed
      },
      background: {
        top: bg.top || d.background.top, bottom: bg.bottom || d.background.bottom,
        grid: bg.grid !== false, shapes: Array.isArray(bg.shapes) ? bg.shapes : [],
        image: typeof bg.image === 'string' ? bg.image : null
      }
    };
    if (out.background.image) {
      const img = new Image();
      img.onload = () => { if (world) world.map.background.imageObj = img; };
      img.src = out.background.image;
      out.background.imageObj = img;
    }
    return out;
  }

  /* ---------------- 电脑版独立操控 ---------------- */
  let pcOn = false;             // 缓存启用状态，避免每帧重复查询设备能力
  function refreshPC() {
    pcOn = !!(desktop && typeof Desktop !== 'undefined' && Desktop.resolveEnabled(S.desktop));
    return pcOn;
  }
  function desktopActive() { return pcOn; }
  function applyDesktopMode() {
    const on = refreshPC();
    document.body.classList.toggle('desktop-mode', on);
    if (input) input.setKeyboardEnabled(!on);       // 关闭键盘备用，避免两套系统抢键
    if (desktop) desktop.setOptions(S.desktop);
    const j1 = $('joy-1'), j2 = $('joy-2');
    if (j1) j1.classList.toggle('hidden', on);
    if (j2) j2.classList.toggle('hidden', on || mode !== 'local');
    const hint = $('desktop-hints');
    const visible = on && !!S.desktop.showHints && screen === 'game';
    hint.classList.toggle('show', visible);
    if (visible) updateDesktopHints();
  }
  function updateDesktopHints() {
    const hybrid = S.desktop.scheme === 'hybrid';
    const p1 = hybrid
      ? 'P1  A/D 移动 · W 蓄力 · 空格 跳 · S / 右键 能量盾 · 甩鼠标 / 左键连挥'
      : 'P1  A/D 移动 · W 跳 · S 能量盾 · J / L 挥臂';
    const p2 = 'P2  ←/→ 移动 · ↑ 跳 · ↓ 盾 · , / . 挥臂';
    $('desktop-hints').textContent = (mode === 'local' ? p1 + '    |    ' + p2 : p1) + '    |    Esc 暂停 · R 重开';
  }
  function buildDesktopKeys() {
    const hybrid = S.desktop.scheme === 'hybrid';
    const rows = hybrid ? [
      ['移动', ['A', 'D'], '玩家 1 左右走位'],
      ['跳跃', ['W', '空格'], '按住 W 蓄力跳，空格立即起跳'],
      ['能量盾', ['S', '右键'], '按住展开，能量逐渐缩小'],
      ['挥击', ['鼠标', '左键'], '甩动鼠标带动手臂，左键连续挥击'],
      ['方向', ['滚轮', 'Q'], '反转挥击方向'],
      ['键盘备用', ['J', 'L'], '不使用鼠标时也能挥臂'],
      ['玩家 2', ['←', '→', '↑', '↓', ',', '.'], '移动 / 跳 / 盾 / 挥臂'],
      ['通用', ['Esc', 'R'], '暂停 / 重新开始']
    ] : [
      ['玩家 1 移动', ['A', 'D'], '左右走位'],
      ['玩家 1 跳 / 盾', ['W', 'S'], 'W 起跳，S 展开能量盾'],
      ['玩家 1 挥臂', ['J', 'L', 'Q'], 'J / L 双向挥击，Q 反转'],
      ['玩家 2 移动', ['←', '→'], '左右走位'],
      ['玩家 2 跳 / 盾', ['↑', '↓'], '↑ 起跳，↓ 展开能量盾'],
      ['玩家 2 挥臂', [',', '.', '/'], ', / . 双向挥击，/ 反转'],
      ['通用', ['Esc', 'R'], '暂停 / 重新开始']
    ];
    $('desk-keymap').innerHTML = rows.map(([label, keys, note]) =>
      '<div class="desk-krow"><b>' + label + '</b><div>' +
      keys.map(k => '<kbd>' + k + '</kbd>').join('') +
      '<small>' + note + '</small></div></div>').join('');
    $('desk-keys-scheme').textContent = hybrid ? '键鼠混合' : '纯键盘双人';
  }
  function syncDesktopUI() {
    refreshPC();
    const o = S.desktop;
    $('desk-enabled').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === o.enabled));
    $('desk-scheme').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === o.scheme));
    $('desk-mouse').value = Math.round(o.mouseGain * 100);
    $('desk-mouse-val').textContent = Math.round(o.mouseGain * 100) + '%';
    $('desk-key').value = Math.round(o.keyRate * 10);
    $('desk-key-val').textContent = Number(o.keyRate).toFixed(1);
    $('sw-desk-hints').classList.toggle('on', !!o.showHints);
    const on = desktopActive();
    $('desk-state').textContent = on
      ? '已启用：桌面端走独立键鼠 / 键盘系统，虚拟摇杆自动隐藏。'
      : '当前使用手机摇杆系统；可切换为「始终开启」强制使用电脑操控。';
    $('desk-device').textContent = (typeof Desktop !== 'undefined' && Desktop.isDesktop())
      ? '已识别为桌面设备' : '触屏 / 移动设备';
    buildDesktopKeys();
    applyDesktopMode();
  }
  function openDesktop() {
    deskReturn = (screen === 'menu' || screen === 'settings') ? screen : 'menu';
    show('desktop');
  }
  function closeDesktop() { show(deskReturn); }

  /* ---------------- 屏幕切换 ---------------- */
  const SCREENS = {
    menu: 'screen-menu', weapons: 'screen-weapons', settings: 'screen-settings',
    online: 'screen-online', joystick: 'screen-joystick', desktop: 'screen-desktop',
    help: 'screen-help', game: 'screen-game', result: 'screen-result'
  };
  function show(name, opts) {
    screen = name;
    Object.entries(SCREENS).forEach(([k, id]) => $(id).classList.toggle('active', k === name));
    if (name !== 'game' && !(opts && opts.keepState)) state = 'idle';
    if (name === 'weapons') renderWeaponGrid();
    if (name === 'settings') syncSettingsUI();
    if (name === 'joystick') { updateJoyEditor(); syncJoyControls(); }
    if (name === 'desktop') syncDesktopUI();
    if (name === 'help') drawHelpJoystick();
    if (name === 'result') { drawResultPreview(); renderResultStats(); }
    applyDesktopMode();
  }
  function openJoy() {
    joyReturn = { screen, state };
    show('joystick', { keepState: true });
  }
  function closeJoy() {
    const back = joyReturn.screen;
    show(back, { keepState: true });
    if (back === 'game') {
      state = joyReturn.state;
      $('pause-panel').classList.toggle('show', state === 'paused');
      if (input) input.refreshGeometry();
    }
  }

  /* ---------------- 缩放 / 横屏 / 移动浏览器兼容 ---------------- */
  let lastScale = 0, heightSamples = [];
  function fit() {
    const vv = window.visualViewport;
    const w = (vv ? vv.width : window.innerWidth) || window.innerWidth;
    let h = (vv ? vv.height : window.innerHeight) || window.innerHeight;
    // iOS Safari 地址栏收放会让高度来回跳，取近期最大值避免整屏反复重排
    heightSamples.push(h); if (heightSamples.length > 6) heightSamples.shift();
    h = Math.max.apply(null, heightSamples);
    const s = Math.min(w / 1280, h / 720);
    if (Math.abs(s - lastScale) > .002) {
      lastScale = s;
      document.documentElement.style.setProperty('--scale', String(s));
    }
    if (input) input.refreshGeometry();
  }
  function checkOrientation() {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const portrait = window.innerHeight > window.innerWidth;
    document.body.classList.toggle('portrait-lock', coarse && portrait);
  }
  function refit() { heightSamples.length = 0; fit(); checkOrientation(); }
  window.addEventListener('resize', refit);
  window.addEventListener('orientationchange', () => { setTimeout(refit, 200); setTimeout(refit, 500); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { fit(); }, { passive: true });
  fit(); checkOrientation();

  // 屏蔽 iOS 双击缩放、双指缩放、长按菜单与多指滚动
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(t =>
    document.addEventListener(t, e => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('touchstart', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
  document.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('visibilitychange', () => { lastTs = 0; acc = 0; });

  // 安卓 Chrome 首次触摸尝试进全屏并锁定横屏；iOS 不支持时保持横屏引导
  let lockTried = false;
  document.addEventListener('pointerdown', () => {
    if (lockTried) return;
    lockTried = true;
    if (window.innerWidth < window.innerHeight) return;
    try {
      const fn = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
      const p = fn && fn.call(document.documentElement);
      if (p && p.then) p.then(() => {
        const ori = window.screen && window.screen.orientation;
        if (ori && ori.lock) ori.lock('landscape').catch(() => { });
      }).catch(() => { });
    } catch (e) { /* 不支持则显示横屏引导 */ }
    setTimeout(fit, 300);
  }, { passive: true });

  /* ---------------- 摇杆布局 ---------------- */
  function applyJoyLayout() {
    S.joy.forEach((cfg, i) => {
      const el = $('joy-' + (i + 1));
      if (!el) return;
      const size = clamp(Number(cfg.size) || 1, .6, 1.6), d = 172 * size;
      el.style.width = d + 'px'; el.style.height = d + 'px';
      el.style.left = (clamp(Number(cfg.x) || 0, 0, 1280) - d / 2) + 'px';
      el.style.top = (clamp(Number(cfg.y) || 0, 0, 720) - d / 2) + 'px';
      el.style.right = 'auto'; el.style.bottom = 'auto';
      el.style.setProperty('--joy-knob', (60 * size) + 'px');
    });
    if (input) { input.refreshGeometry(); input.setOptions(S.joyOpt); }
    updateJoyEditor();
  }
  function syncJoyFeel() {
    const o = S.joyOpt;
    $('joy-sens').value = Math.round(o.sensitivity * 100);
    $('joy-dead').value = Math.round(o.dead * 100);
    $('joy-spin').value = Math.round(o.spinGain * 100);
    $('joy-sens-val').textContent = Math.round(o.sensitivity * 100) + '%';
    $('joy-dead-val').textContent = Math.round(o.dead * 100) + '%';
    $('joy-spin-val').textContent = Math.round(o.spinGain * 100) + '%';
    $('sw-joy-float').classList.toggle('on', !!o.floating);
  }
  function syncJoyControls() {
    const c = S.joy[joyEditPlayer] || DEFAULT_JOY[0];
    $('joy-size').value = Math.round((c.size || 1) * 100);
    $('joy-x').value = Math.round(c.x);
    $('joy-y').value = Math.round(c.y);
    $('joy-size-val').textContent = Math.round((c.size || 1) * 100) + '%';
    $('joy-x-val').textContent = Math.round(c.x);
    $('joy-y-val').textContent = Math.round(c.y);
    $('joy-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.p === joyEditPlayer));
    [0, 1].forEach(i => $('joy-edit-' + (i + 1)).classList.toggle('sel', i === joyEditPlayer));
    syncJoyFeel();
  }
  function updateJoyEditor() {
    const pv = $('joy-preview'); if (!pv) return;
    drawJoyPreviewBg();
    S.joy.forEach((cfg, i) => {
      const el = $('joy-edit-' + (i + 1));
      const d = 172 * clamp(Number(cfg.size) || 1, .6, 1.6) * PV_SCALE;
      el.style.width = d + 'px'; el.style.height = d + 'px';
      el.style.left = (clamp(cfg.x, 0, 1280) * PV_SCALE - d / 2) + 'px';
      el.style.top = (clamp(cfg.y, 0, 720) * PV_SCALE - d / 2) + 'px';
    });
    syncJoyControls();
  }
  function drawJoyPreviewBg() {
    const cv = $('joy-preview-bg'); if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 800, 450);
    const g = ctx.createLinearGradient(0, 0, 0, 450);
    g.addColorStop(0, '#fbfcfe'); g.addColorStop(1, '#eef2f7');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 800, 450);
    ctx.strokeStyle = 'rgba(60,90,130,.06)'; ctx.lineWidth = 1;
    for (let x = 0; x <= 800; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 450); ctx.stroke(); }
    for (let y = 0; y <= 450; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(800, y); ctx.stroke(); }
    ctx.fillStyle = '#e7ecf3'; ctx.fillRect(56, 367, 688, 83);
    ctx.fillStyle = '#cfd9e6'; ctx.fillRect(56, 367, 688, 3);
    ctx.fillStyle = '#8895a4'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('战场区域 · 1280 × 720', 400, 32);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(250, 12, 300, 24);
    ctx.fillStyle = '#465363'; ctx.font = 'bold 11px sans-serif';
    ctx.fillText('生命条 / 时间 / 蓄力 · 护盾状态', 400, 28);
    [150, 650].forEach((x, i) => {
      ctx.strokeStyle = S.colors[i]; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, 367); ctx.lineTo(x, 313); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, 300, 9, 0, Math.PI * 2); ctx.stroke();
    });
  }
  function bindJoyEditor() {
    const pv = $('joy-preview');
    [0, 1].forEach(i => {
      const el = $('joy-edit-' + (i + 1));
      let dragging = false, pid = null;
      const setFrom = (clientX, clientY) => {
        const r = pv.getBoundingClientRect();
        const sx = 800 / (r.width || 800), sy = 450 / (r.height || 450);
        S.joy[i].x = clamp((clientX - r.left) * sx / PV_SCALE, 0, 1280);
        S.joy[i].y = clamp((clientY - r.top) * sy / PV_SCALE, 0, 720);
        save(); applyJoyLayout();
      };
      if (window.PointerEvent) {
        el.addEventListener('pointerdown', e => {
          dragging = true; pid = e.pointerId; joyEditPlayer = i;
          try { el.setPointerCapture(pid); } catch (err) { /* 忽略 */ }
          e.preventDefault(); setFrom(e.clientX, e.clientY);
        }, { passive: false });
        el.addEventListener('pointermove', e => {
          if (dragging && e.pointerId === pid) { e.preventDefault(); setFrom(e.clientX, e.clientY); }
        }, { passive: false });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t =>
          el.addEventListener(t, () => { dragging = false; pid = null; }));
      } else {
        el.addEventListener('touchstart', e => {
          const t = e.changedTouches[0]; if (!t) return;
          dragging = true; joyEditPlayer = i; e.preventDefault(); setFrom(t.clientX, t.clientY);
        }, { passive: false });
        el.addEventListener('touchmove', e => {
          if (!dragging) return; e.preventDefault();
          const t = e.changedTouches[0]; if (t) setFrom(t.clientX, t.clientY);
        }, { passive: false });
        ['touchend', 'touchcancel'].forEach(t => el.addEventListener(t, () => { dragging = false; }));
      }
    });
    $('joy-tabs').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      joyEditPlayer = +b.dataset.p; syncJoyControls();
    }));
    const onSlider = (id, key, scale) => $(id).addEventListener('input', e => {
      S.joy[joyEditPlayer][key] = scale ? (+e.target.value) / scale : (+e.target.value);
      save(); applyJoyLayout();
    });
    onSlider('joy-size', 'size', 100);
    onSlider('joy-x', 'x', 1);
    onSlider('joy-y', 'y', 1);
    $('btn-joy-reset').addEventListener('click', () => {
      S.joy = JSON.parse(JSON.stringify(DEFAULT_JOY)); save(); applyJoyLayout();
      $('joy-tip').textContent = '已恢复默认布局：左右下角，大小 100%。';
    });
    $('btn-joy-swap').addEventListener('click', () => {
      const t = S.joy[0].x; S.joy[0].x = S.joy[1].x; S.joy[1].x = t;
      save(); applyJoyLayout();
    });
    // 布局 / 手感分页
    $('joy-mode-tabs').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      joyPage = b.dataset.page;
      $('joy-mode-tabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      $('joy-page-layout').classList.toggle('on', joyPage === 'layout');
      $('joy-page-feel').classList.toggle('on', joyPage === 'feel');
    }));
    const applyFeel = () => { save(); if (input) input.setOptions(S.joyOpt); syncJoyFeel(); };
    $('joy-sens').addEventListener('input', e => { S.joyOpt.sensitivity = +e.target.value / 100; applyFeel(); });
    $('joy-dead').addEventListener('input', e => { S.joyOpt.dead = +e.target.value / 100; applyFeel(); });
    $('joy-spin').addEventListener('input', e => { S.joyOpt.spinGain = +e.target.value / 100; applyFeel(); });
    $('sw-joy-float').addEventListener('click', () => { S.joyOpt.floating = !S.joyOpt.floating; applyFeel(); });
    $('btn-joy-feel-reset').addEventListener('click', () => {
      S.joyOpt = Object.assign({}, DEFAULT_JOY_OPT); applyFeel();
      $('joy-tip').textContent = '已恢复默认手感：灵敏度 100%、死区 14%、转圈 100%、浮动摇杆关闭。';
    });
    $('btn-joy-back').addEventListener('click', closeJoy);
    $('btn-joy-done').addEventListener('click', closeJoy);
  }

  /* ---------------- 武器库 ---------------- */
  function weaponPreview(canvas, w, scale, cx, cy, angle) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    Weapons.drawWeaponArt(ctx, w, { x: cx, y: cy, scale, angle: angle == null ? -.3 : angle, glow: true });
  }
  function renderWeaponGrid() {
    const grid = $('weapon-grid');
    const list = Weapons.byGroup(weaponGroup);
    $('weapon-count').textContent = `共 ${Weapons.LIST.length} 把 · ${Weapons.GROUPS[weaponGroup].note}`;
    grid.className = 'weapon-grid' + (weaponGroup === 'hero' ? ' hero-grid' : '');
    grid.innerHTML = '';
    list.forEach(w => {
      const card = document.createElement('button');
      card.className = 'wcard' + (selectedWeapon === w.id ? ' selected' : '') + (S.w1 === w.id ? ' equipped1' : '') + (S.w2 === w.id ? ' equipped2' : '');
      card.dataset.id = w.id;
      const cv = document.createElement('canvas'); cv.width = 220; cv.height = 132;
      card.appendChild(cv);
      const n = document.createElement('div'); n.className = 'wc-name'; n.textContent = w.name; card.appendChild(n);
      const t = document.createElement('div'); t.className = 'wc-type'; t.textContent = w.tag.split(' · ')[0]; card.appendChild(t);
      const badge = document.createElement('div'); badge.className = 'wc-badge'; card.appendChild(badge);
      grid.appendChild(card);
      const sc = 190 / (w.reach + 26);
      weaponPreview(cv, w, sc, 16, 66, -.28);
      card.addEventListener('click', () => { selectedWeapon = w.id; renderWeaponGrid(); updateWeaponDetail(); });
    });
    $('weapon-tabs').querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.group === weaponGroup));
    updateWeaponDetail();
  }
  function updateWeaponDetail() {
    const w = Weapons.get(selectedWeapon);
    $('wd-name').textContent = w.name;
    $('wd-tag').textContent = `${Weapons.GROUPS[w.group].label} · ${w.tag}`;
    $('wd-desc').textContent = w.desc;
    const rows = [['重量', w.weight, 10], ['范围', w.range, 10], ['击退', w.knock, 10], ['攻速', w.speed, 10], ['伤害', w.damage, 21]];
    $('wd-stats').innerHTML = rows.map(([n, v, max]) =>
      `<div class="stat-row"><label>${n}</label><div class="stat-bar"><i style="width:${Math.round(v / max * 100)}%"></i></div><b>${v}</b></div>`).join('');
    const cv = $('weapon-preview'), ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    const sc = 290 / (w.reach + 30);
    Weapons.drawWeaponArt(ctx, w, { x: 34, y: 120, scale: sc, angle: -.22, glow: true });
    const eq = [];
    if (S.w1 === w.id) eq.push('玩家 1');
    if (S.w2 === w.id) eq.push('玩家 2');
    $('wd-equipped').textContent = eq.length ? `当前装备：${eq.join('、')}` : '尚未装备给任何玩家';
  }

  /* ---------------- 设置 ---------------- */
  function buildSelects() {
    [$('select-w1'), $('select-w2')].forEach(sel => {
      sel.innerHTML = ['classic', 'hero'].map(g =>
        `<optgroup label="${Weapons.GROUPS[g].label}">` + Weapons.byGroup(g).map(w => `<option value="${w.id}">${w.name}</option>`).join('') + '</optgroup>'
      ).join('');
    });
  }
  function buildSwatches() {
    [0, 1].forEach(i => {
      const box = $('colors-p' + (i + 1));
      box.innerHTML = PALETTE.map(c => `<button class="swatch" data-c="${c}" style="background:${c}"></button>`).join('');
      box.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => {
        S.colors[i] = b.dataset.c; save(); syncSettingsUI();
      }));
    });
  }
  function buildMapList() {
    const box = $('map-list');
    const list = (typeof Maps !== 'undefined' ? Maps.LIST : []);
    box.innerHTML = '';
    const closedCount = list.filter(m => m.closed || (m.bounds && m.bounds.closed)).length;
    $('map-head-tip').textContent = `${list.length} 张内置 · ${closedCount} 张全封闭无出界 · 支持自定义导入`;
    list.forEach(m => {
      const closed = !!(m.closed || (m.bounds && m.bounds.closed));
      const b = document.createElement('button');
      b.className = 'map-chip' + (!S.map && S.mapId === m.id ? ' on' : '') + (closed ? ' closed' : '');
      b.innerHTML = m.name + '<small>' + (closed ? '无出界' : '可出界') + '</small>';
      b.addEventListener('click', () => { S.mapId = m.id; S.map = null; save(); syncSettingsUI(); });
      box.appendChild(b);
    });
    if (S.map) {
      const b = document.createElement('button');
      b.className = 'map-chip on';
      b.innerHTML = '自定义地图<small>已导入 · 点内置图可切换</small>';
      box.appendChild(b);
    }
  }
  function syncSettingsUI() {
    [0, 1].forEach(i => {
      $('colors-p' + (i + 1)).querySelectorAll('.swatch').forEach(b => b.classList.toggle('on', b.dataset.c === S.colors[i]));
    });
    $('select-w1').value = S.w1; $('select-w2').value = S.w2;
    $('ai-levels').querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.level === S.aiLevel));
    const cfg = Input.LEVELS[S.aiLevel];
    $('ai-desc').textContent = `${cfg.name}：反应 ${(cfg.react * 1000) | 0}ms · 挥击速率 ${cfg.rate} rad/s · 闪避倾向 ${Math.round(cfg.dodge * 100)}%`;
    $('sw-hp').classList.toggle('on', S.hpBar);
    $('sw-mirror').classList.toggle('on', S.mirror);
    $('sw-trail').classList.toggle('on', S.trail);
    $('sw-lowfx').classList.toggle('on', !!S.lowfx);
    buildMapList();
    const m = currentMap();
    $('map-name').textContent = m.name;
    const closed = !!(m.closed || (m.bounds && m.bounds.closed));
    $('map-desc').textContent = `${m.desc} · ${m.platforms.length} 个平台 / ${(m.walls || []).length} 面墙 / ${m.hazards.length} 处陷阱${closed ? ' · 无出界' : ''}`;
    drawMapThumb($('map-preview'), m);
  }
  function drawMapThumb(cv, map) {
    const ctx = cv.getContext('2d'), sx = cv.width / 1280, sy = cv.height / 720;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const bg = map.background || {};
    const g = ctx.createLinearGradient(0, 0, 0, cv.height);
    g.addColorStop(0, bg.top || '#fbfcfe'); g.addColorStop(1, bg.bottom || '#eef2f7');
    ctx.fillStyle = g; ctx.fillRect(0, 0, cv.width, cv.height);
    (map.platforms || []).forEach(r => {
      ctx.fillStyle = r.color || '#e7ecf3';
      ctx.fillRect(r.x * sx, r.y * sy, r.w * sx, Math.max(3, r.h * sy));
      ctx.fillStyle = '#cfd9e6'; ctx.fillRect(r.x * sx, r.y * sy, r.w * sx, 1.5);
    });
    (map.walls || []).forEach(r => {
      ctx.fillStyle = '#b9c8dc'; ctx.fillRect(r.x * sx, r.y * sy, Math.max(2, r.w * sx), Math.max(2, r.h * sy));
    });
    (map.hazards || []).forEach(h => {
      ctx.fillStyle = 'rgba(226,145,60,.55)'; ctx.fillRect(h.x * sx, h.y * sy, h.w * sx, Math.max(2, h.h * sy));
    });
    (map.spawns || []).forEach((s, i) => {
      ctx.fillStyle = S.colors[i]; ctx.beginPath(); ctx.arc(s.x * sx, (s.y - 60) * sy, 3, 0, 6.2832); ctx.fill();
    });
  }

  /* ---------------- 在线大厅 ---------------- */
  let onlineReady = false;
  async function initOnline() {
    if (onlineReady) return;
    onlineReady = true;
    net.onSeats(seats => {
      $('seat-1').textContent = seats[0] ? '已就位' : '等待中';
      $('seat-2').textContent = seats[1] ? '已就位' : '等待中';
      const full = !!seats[0] && !!seats[1];
      $('btn-online-start').disabled = !full;
      if (full) $('room-state').textContent = '对手已加入，可以开始对战';
      else if (net.room) $('room-state').textContent = '房间号 ' + net.room + ' · 等待对手加入…';
    });
    net.on('transport', t => { $('online-transport').textContent = t; });
    net.on('input', d => { if (net.isHost) remoteInput = d.c || null; });
    net.on('state', d => { if (!net.isHost && d && d.s) snapBuf.push(d.s); });
    net.on('config', d => { if (!net.isHost && d) applyRemoteConfig(d); });
    net.on('start', d => {
      if (net.isHost) return;
      if (d && d.cfg) applyRemoteConfig(d.cfg);
      startBattle('online', true);
    });
    net.on('bye', () => {
      // 对手离线：大厅恢复等待状态；对战中直接判本方获胜，避免画面卡死
      $('seat-2').textContent = '已离开';
      $('btn-online-start').disabled = true;
      onlineStatus('对手已离开房间 · 请重新创建或匹配');
      if (mode === 'online' && screen === 'game' && state !== 'over' && !pendingResult) {
        scheduleResult(net.seat, '对手已离开房间 · 本局结束');
      }
    });
    await net.init();
  }
  function onlineStatus(t) { $('room-state').textContent = t; }

  /* ---------------- 对战配置 ---------------- */
  function battleConfig() {
    const map = currentMap();
    let names = ['玩家 1', '玩家 2'];
    if (mode === 'single') names = ['玩家 1', 'AI 对手 · ' + Input.LEVELS[S.aiLevel].name];
    else if (mode === 'online') names = net.seat === 0 ? ['我 · 房主', '对手'] : ['对手 · 房主', '我'];
    return {
      colors: [S.colors[0], S.colors[1]],
      weapons: [Weapons.get(S.w1), Weapons.get(S.w2)],
      names, mirror: S.mirror, trail: S.trail, hpBar: S.hpBar, map
    };
  }
  function serializableConfig() {
    return {
      colors: S.colors.slice(), w1: S.w1, w2: S.w2,
      mirror: S.mirror, trail: S.trail, hpBar: S.hpBar,
      mapId: S.mapId, map: S.map,
      names: mode === 'online' ? (net.seat === 0 ? ['我 · 房主', '对手'] : ['对手 · 房主', '我']) : ['玩家 1', '玩家 2']
    };
  }
  function applyRemoteConfig(d) {
    S.colors = d.colors || S.colors;
    S.w1 = d.w1 || S.w1; S.w2 = d.w2 || S.w2;
    S.mirror = !!d.mirror; S.trail = !!d.trail; S.hpBar = d.hpBar !== false;
    S.mapId = d.mapId || 'platform'; S.map = d.map || null;
    const cfg = battleConfig();
    cfg.names = d.names || cfg.names;
    createWorld(cfg);
    setupHUD(cfg);
  }
  function createWorld(cfg) {
    world = new Physics.Duel(cfg.map, cfg);
    world.reset(cfg);
    world.iterations = (S.lowfx || perfLow) ? 4 : 6;
    lastHp = [100, 100];
    snapBuf.clear();
    remoteInput = null;
  }
  function setupHUD(cfg) {
    $('hud-name-1').textContent = cfg.names[0];
    $('hud-name-2').textContent = cfg.names[1];
    $('hud-weapon-1').textContent = cfg.weapons[0].name;
    $('hud-weapon-2').textContent = cfg.weapons[1].name;
    $('hud').classList.toggle('nohp', !cfg.hpBar);
    const label = mode === 'single' ? '单人模式 · ' + Input.LEVELS[S.aiLevel].name
      : mode === 'local' ? '本地双人' : '在线联机 · ' + (net.isHost ? '房主' : '加入者');
    $('hud-mode').textContent = label;
    $('hud-timer').textContent = '00:00';
    $('hp-1').style.width = '100%'; $('hp-2').style.width = '100%';
    $('charge-1').style.width = '0%'; $('charge-2').style.width = '0%';
    $('shield-1').style.width = '100%'; $('shield-2').style.width = '100%';
    Object.keys(hudCache).forEach(k => delete hudCache[k]);
  }

  function startBattle(m, skipNetMessages) {
    mode = m || mode;
    if (mode === 'online' && net.seat < 0 && !skipNetMessages) mode = 'single';
    const cfg = battleConfig();
    createWorld(cfg);
    setupHUD(cfg);
    if (!input) input = new Input.InputManager();
    else input.resetAll();
    if (desktop) desktop.reset();
    input.syncArmToJoystick(0, .35);
    input.syncArmToJoystick(1, .35);
    ai = new Input.AIController(S.aiLevel);
    localSpin = 0; pendingJump = false;
    netInputTimer = 0; netStateTimer = 0;
    const j1 = $('joy-1'), j2 = $('joy-2');
    applyJoyLayout();
    j1.classList.remove('hidden'); j2.classList.toggle('hidden', mode !== 'local');
    j1.classList.remove('right'); j2.classList.add('right');
    j1.querySelector('.joy-label').textContent = mode === 'online' ? '我' : '玩家 1';
    j2.querySelector('.joy-label').textContent = '玩家 2';
    $('power-hud').style.display = 'block';
    $('pause-panel').classList.remove('show');
    show('game');
    // 隐藏时拿不到真实矩形，进对战后再缓存一次
    input.refreshGeometry();
    requestAnimationFrame(() => { if (input) input.refreshGeometry(); });
    if (mode === 'online' && net.isHost && !skipNetMessages) {
      net.send('start', { cfg: serializableConfig() });
    }
    beginCountdown();
  }
  function beginCountdown() {
    state = 'countdown';
    countdownLeft = 2.4;
    acc = 0;
    $('countdown').classList.add('show');
    pendingResult = null;
    resultTimer = 0;
  }

  /* ---------------- 输入采集 ---------------- */
  function neutral(armAngle) {
    return { mx: 0, my: 0, crouch: false, up: false, shield: false, jump: false, armAngle: armAngle == null ? .35 : armAngle, spin: 0, radius: 0 };
  }
  function gatherControls(dt) {
    input.decay(dt);
    // 电脑操控启用时完全走独立的键鼠 / 键盘控制器，不再经过虚拟摇杆与键盘备用
    const pc = desktopActive();
    const local = i => pc ? desktop.get(i, dt, world) : input.get(i, dt);
    let c0, c1;
    if (mode === 'online') {
      c0 = local(0);
      if (net.isHost) c1 = remoteInput || neutral();
      else c1 = neutral();
    } else {
      c0 = local(0);
      c1 = mode === 'single' ? ai.update(dt, world, 1) : local(1);
    }
    return [c0, c1];
  }
  function gameContext() {
    if (!gameCtx) {
      const cv = $('game-canvas');
      try { gameCtx = cv.getContext('2d', { alpha: false, desynchronized: true }); }
      catch (e) { gameCtx = cv.getContext('2d'); }
    }
    return gameCtx;
  }

  /* ---------------- 主循环 ---------------- */
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!lastTs) lastTs = ts;
    const dt = clamp((ts - lastTs) / 1000, 0, .06);
    lastTs = ts;
    if (!world) { if (screen === 'menu') drawMenuPreview(ts); return; }

    // 自适应画质：连续慢帧时自动降低约束迭代与特效开销
    perfFrames++; if (dt > .026) perfSlow++;
    if (perfFrames >= 90) {
      perfLow = perfSlow / perfFrames > .35;
      perfFrames = 0; perfSlow = 0;
      world.iterations = (S.lowfx || perfLow) ? 4 : 6;
    }

    const ctx = gameContext();
    if (screen === 'menu') { drawMenuPreview(ts); return; }
    if (screen !== 'game') return;

    if (state === 'countdown') {
      countdownLeft -= dt;
      const n = Math.ceil(countdownLeft / .6);
      $('countdown').textContent = countdownLeft <= .25 ? '开始' : (n > 3 ? '3' : String(Math.max(1, n)));
      if (countdownLeft <= 0) { state = 'playing'; $('countdown').classList.remove('show'); }
      world.render(ctx, 1);
      return;
    }
    if (state === 'paused') { world.render(ctx, 1); return; }

    if (state === 'playing') {
      if (mode === 'online' && !net.isHost) {
        netInputTimer += dt;
        input.decay(dt);
        const c = desktopActive() ? desktop.get(0, dt, world) : input.get(0, dt);
        pendingJump = pendingJump || c.jump;
        localSpin = Math.max(localSpin * .9, c.spin || 0);
        if (netInputTimer >= 1 / 30) {
          net.send('input', { c: Object.assign({}, c, { jump: pendingJump }) });
          pendingJump = false;
          netInputTimer = 0;
        }
        const res = snapBuf.sample();
        if (res) {
          const latest = snapBuf.apply(world, res);
          updateHUD(latest);
          if (latest && latest.w >= 0 && !pendingResult) scheduleResult(latest.w, latest.r);
        }
        world.render(ctx, res ? res.t : 1);
      } else {
        acc += dt;
        if (acc > .12) acc = 0;            // 长时间卡顿不补算，避免「螺旋死亡」
        let steps = 0, lastC0 = null;
        while (acc >= STEP && steps < 5) {
          const controls = gatherControls(STEP);
          lastC0 = controls[0];
          let c1 = controls[1];
          if (mode === 'online' && net.isHost) {
            if (c1.jump) c1 = Object.assign({}, c1, { jump: false });
            if (remoteInput && remoteInput.jump) { c1 = Object.assign({}, c1, { jump: true }); remoteInput = Object.assign({}, remoteInput, { jump: false }); }
          }
          world.update(STEP, [controls[0], c1]);
          acc -= STEP; steps++;
        }
        if (lastC0) localSpin = Math.max(lastC0.spin || 0, world.fighters[0].spinPower || 0);
        if (mode === 'online' && net.isHost) {
          netStateTimer += dt;
          if (netStateTimer >= 1 / 20) { net.send('state', { s: world.snapshot() }); netStateTimer = 0; }
        }
        updateHUD(null);
        if (world.winner >= 0 && !pendingResult) {
          scheduleResult(world.winner, world.reason);
          if (mode === 'online' && net.isHost) net.send('state', { s: world.snapshot() });
        }
        world.render(ctx, clamp(acc / STEP, 0, 1));
      }
    } else if (state === 'over') {
      world.render(ctx, 1);
    }

    if (pendingResult) {
      resultTimer -= dt;
      if (resultTimer <= 0) { const r = pendingResult; pendingResult = null; showResult(r.w, r.reason); }
    }
  }
  requestAnimationFrame(frame);

  function scheduleResult(w, reason) {
    state = 'over';
    pendingResult = { w, reason };
    resultTimer = 1.15;
  }
  function showResult(w, reason) {
    lastWinner = w;
    const name = mode === 'online'
      ? (w === net.seat ? '你获胜了' : '对手获胜')
      : (world.fighters[w].name + ' 获胜');
    $('result-title').textContent = name;
    $('result-reason').textContent = reason || '对战结束';
    // V1.1：每局结束写入本地战绩（只存本机，不联网）
    if (typeof Stats !== 'undefined') {
      const localSeat = mode === 'online' ? net.seat : 0;
      const myWeapon = localSeat === 0 ? S.w1 : S.w2;
      Stats.record({
        win: w === localSeat, mode,
        weaponName: (Weapons.get(myWeapon) || {}).name || myWeapon,
        mapName: (world.map && world.map.name) || '自定义地图',
        duration: Math.round(world.time || 0),
        reason: reason || '对战结束'
      });
    }
    show('result');
  }
  function renderResultStats() {
    if (typeof Stats === 'undefined') return;
    const s = Stats.summary();
    $('rs-summary').textContent = s.total ? `累计 ${s.total} 局 · 胜率 ${s.rate}%` : '尚无对局记录';
    $('rs-grid').innerHTML = [
      ['总场次', s.total], ['胜场', s.wins], ['败场', s.losses], ['胜率', s.rate + '%']
    ].map(([k, v]) => `<div class="rs-cell"><b>${v}</b><small>${k}</small></div>`).join('');
    const fav = s.weapons && s.weapons.length ? s.weapons[0].name + ' ×' + s.weapons[0].n : '—';
    const recent = s.recent.length
      ? s.recent.map(r => {
        const t = new Date(r.t);
        const stamp = isNaN(t.getTime()) ? '' :
          `${String(t.getMonth() + 1).padStart(2, '0')}/${String(t.getDate()).padStart(2, '0')} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
        const sec = Math.round(r.duration || 0);
        return `<div><span class="${r.win ? 'rs-win' : 'rs-lose'}">${r.win ? '胜' : '负'}</span> · ${Stats.modeName(r.mode)} · ${r.weaponName || '—'} · ${r.mapName || '—'} · ${Math.floor(sec / 60)}分${sec % 60}秒<i>${stamp}</i></div>`;
      }).join('')
      : '<div style="color:var(--muted)">完成一局后这里会显示记录</div>';
    $('rs-recent').innerHTML = '<div>常用武器：' + fav + '</div>' + recent;
  }
  function setW(id, key, value) {
    if (hudCache[key] != null && Math.abs(hudCache[key] - value) < .6) return;
    hudCache[key] = value;
    $(id).style.width = clamp(value, 0, 100) + '%';
  }
  function updateHUD(latest) {
    const f = world.fighters;
    const hpA = latest ? (latest.f[0] ? latest.f[0].hp : f[0].hp) : f[0].hp;
    const hpB = latest ? (latest.f[1] ? latest.f[1].hp : f[1].hp) : f[1].hp;
    setW('hp-1', 'hp1', hpA); setW('hp-2', 'hp2', hpB);
    setW('power-fill', 'pw', localSpin / 1.45 * 100);
    const st = i => latest && latest.f && latest.f[i]
      ? { jc: latest.f[i].jc || 0, se: latest.f[i].se == null ? 1 : latest.f[i].se }
      : { jc: f[i].jumpCharge || 0, se: f[i].shieldEnergy == null ? 1 : f[i].shieldEnergy };
    const s0 = st(0), s1 = st(1);
    setW('charge-1', 'c1', s0.jc * 100); setW('charge-2', 'c2', s1.jc * 100);
    setW('shield-1', 's1', s0.se * 100); setW('shield-2', 's2', s1.se * 100);
    const t = latest ? latest.t : world.time;
    const mm = String(Math.floor(t / 60)).padStart(2, '0'), ss = String(Math.floor(t % 60)).padStart(2, '0');
    const label = mm + ':' + ss;
    if (hudCache.timer !== label) { hudCache.timer = label; $('hud-timer').textContent = label; }
    if (latest) {
      if (hpA < lastHp[0] - 1) world.spark(f[0].center().x, f[0].center().y, '#e2513f', 6);
      if (hpB < lastHp[1] - 1) world.spark(f[1].center().x, f[1].center().y, '#2f6fd0', 6);
    }
    lastHp = [hpA, hpB];
  }

  /* ---------------- 装饰画布 ---------------- */
  function drawMenuPreview(ts) {
    const cv = $('menu-preview'); if (!cv) return;
    const ctx = cv.getContext('2d'), t = ts / 1000;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = '#d9e2ed'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, 208); ctx.lineTo(600, 208); ctx.stroke();
    const fig = (x, col, facing, w, ph) => {
      const bob = Math.sin(t * 2 + ph) * 3;
      const ay = Math.sin(t * 3 + ph) * .45;
      ctx.save(); ctx.translate(x, 208 + bob); ctx.scale(facing, 1);
      ctx.strokeStyle = col; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(0, -72); ctx.lineTo(0, -34); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -68); ctx.lineTo(-16, -44); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(-14, 0); ctx.moveTo(0, -34); ctx.lineTo(16, 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -86, 13, 0, 6.2832); ctx.stroke();
      const hx = 27 + Math.cos(ay) * 10, hy = -52 + Math.sin(ay) * 10;
      ctx.beginPath(); ctx.moveTo(0, -68); ctx.lineTo(hx, hy); ctx.stroke();
      Weapons.drawWeaponArt(ctx, w, { x: hx, y: hy, scale: .55, angle: ay - .5 });
      ctx.restore();
    };
    fig(170, S.colors[0], 1, Weapons.get(S.w1), 0);
    fig(440, S.colors[1], -1, Weapons.get(S.w2), 1.6);
    const a = (Math.sin(t * 2.2) + 1) / 2;
    ctx.globalAlpha = .25 + a * .5;
    ctx.strokeStyle = '#e2a13f'; ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      const ang = i * 1.3 + t * .7, r = 10 + a * 9;
      ctx.beginPath(); ctx.moveTo(305 + Math.cos(ang) * 5, 120 + Math.sin(ang) * 5);
      ctx.lineTo(305 + Math.cos(ang) * r, 120 + Math.sin(ang) * r); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function drawHelpJoystick() {
    const cv = $('help-joystick'); if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 260, 260);
    ctx.strokeStyle = '#d6e0ec'; ctx.lineWidth = 2; ctx.setLineDash([6, 7]);
    [110, 78, 44].forEach(r => { ctx.beginPath(); ctx.arc(130, 130, r, 0, 6.2832); ctx.stroke(); });
    ctx.setLineDash([]);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#93a6bd'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(130, 130, 30, 0, 6.2832); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e2513f';
    ctx.beginPath(); ctx.arc(130, 52, 9, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = '#2f6fd0'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(130, 130, 92, -1.15, .9); ctx.stroke();
    ctx.fillStyle = '#2f6fd0'; ctx.save(); ctx.translate(130 + Math.cos(.9) * 92, 130 + Math.sin(.9) * 92); ctx.rotate(.9);
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -6); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.fillStyle = '#8895a4'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('转圈挥击', 130, 246);
    ctx.fillText('上蓄力 / 下护盾', 130, 20);
  }
  function drawResultPreview() {
    const cv = $('result-preview'); if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = '#dbe3ed'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(30, 148); ctx.lineTo(530, 148); ctx.stroke();
    const col = S.colors[lastWinner] || S.colors[0];
    ctx.strokeStyle = col; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(250, 142); ctx.lineTo(250, 88); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(250, 88); ctx.lineTo(230, 142); ctx.moveTo(250, 88); ctx.lineTo(272, 142); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(250, 92); ctx.lineTo(282, 68); ctx.moveTo(250, 92); ctx.lineTo(224, 70); ctx.stroke();
    ctx.beginPath(); ctx.arc(250, 54, 14, 0, 6.2832); ctx.stroke();
    ctx.strokeStyle = '#b9c5d4'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(355, 138); ctx.lineTo(392, 128); ctx.lineTo(420, 138); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(392, 128); ctx.lineTo(400, 104); ctx.stroke();
    ctx.beginPath(); ctx.arc(340, 132, 12, 0, 6.2832); ctx.stroke();
    Weapons.drawWeaponArt(ctx, Weapons.get(S.w1), { x: 282, y: 68, scale: .55, angle: -.8 });
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      const m = b.dataset.mode;
      mode = m;
      if (m === 'online') { show('online'); initOnline(); }
      else startBattle(m);
    }));
    $('btn-goto-settings').addEventListener('click', () => show('settings'));
    $('btn-goto-weapons').addEventListener('click', () => show('weapons'));
    $('btn-goto-help').addEventListener('click', () => show('help'));
    $('btn-goto-joystick').addEventListener('click', openJoy);
    $('btn-goto-joystick2').addEventListener('click', openJoy);
    $('btn-goto-desktop').addEventListener('click', openDesktop);
    $('btn-goto-desktop2').addEventListener('click', openDesktop);
    $('btn-desk-back').addEventListener('click', closeDesktop);
    $('btn-desk-done').addEventListener('click', closeDesktop);
    document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => show(b.dataset.back)));

    $('weapon-tabs').querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
      weaponGroup = t.dataset.group;
      selectedWeapon = Weapons.byGroup(weaponGroup)[0].id;
      renderWeaponGrid();
    }));
    $('btn-set-p1').addEventListener('click', () => { S.w1 = selectedWeapon; save(); renderWeaponGrid(); });
    $('btn-set-p2').addEventListener('click', () => { S.w2 = selectedWeapon; save(); renderWeaponGrid(); });

    buildSelects(); buildSwatches(); bindJoyEditor();
    $('select-w1').addEventListener('change', e => { S.w1 = e.target.value; save(); syncSettingsUI(); });
    $('select-w2').addEventListener('change', e => { S.w2 = e.target.value; save(); syncSettingsUI(); });
    $('ai-levels').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      S.aiLevel = +b.dataset.level; save(); syncSettingsUI();
    }));
    [['sw-hp', 'hpBar'], ['sw-mirror', 'mirror'], ['sw-trail', 'trail'], ['sw-lowfx', 'lowfx']].forEach(([id, key]) => {
      $(id).addEventListener('click', () => {
        S[key] = !S[key]; save(); syncSettingsUI();
        if (world && key === 'lowfx') world.iterations = (S.lowfx || perfLow) ? 4 : 6;
      });
    });
    $('btn-open-weapons').addEventListener('click', () => show('weapons'));
    $('desk-enabled').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      S.desktop.enabled = b.dataset.v; save(); syncDesktopUI();
    }));
    $('desk-scheme').querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      S.desktop.scheme = b.dataset.v; save(); syncDesktopUI();
    }));
    $('desk-mouse').addEventListener('input', e => { S.desktop.mouseGain = +e.target.value / 100; save(); syncDesktopUI(); });
    $('desk-key').addEventListener('input', e => { S.desktop.keyRate = +e.target.value / 10; save(); syncDesktopUI(); });
    $('sw-desk-hints').addEventListener('click', () => { S.desktop.showHints = !S.desktop.showHints; save(); syncDesktopUI(); });
    $('btn-settings-start').addEventListener('click', () => startBattle(mode));
    $('btn-import-map').addEventListener('click', () => $('map-file').click());
    $('map-file').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          const raw = JSON.parse(rd.result);
          if (!raw || typeof raw !== 'object') throw new Error('格式不是对象');
          if (!Array.isArray(raw.platforms) || !raw.platforms.length) throw new Error('缺少 platforms 平台数组');
          S.map = raw; S.mapId = 'custom'; save(); syncSettingsUI();
          $('map-desc').textContent = '导入成功：' + (raw.platforms || []).length + ' 个平台 / ' + (raw.walls || []).length + ' 面墙 / ' + (raw.hazards || []).length + ' 处陷阱';
        } catch (err) {
          $('map-desc').textContent = '导入失败：' + err.message + '（需要 platforms 数组）';
        }
        $('map-file').value = '';
      };
      rd.readAsText(f);
    });
    $('btn-random-map').addEventListener('click', () => {
      const list = (typeof Maps !== 'undefined' ? Maps.LIST : []);
      if (!list.length) return;
      const pick = list[Math.floor(Math.random() * list.length)];
      S.mapId = pick.id; S.map = null; save(); syncSettingsUI();
      $('map-desc').textContent = '随机选图：' + pick.name + ' · ' + pick.desc;
    });
    $('btn-reset-map').addEventListener('click', () => { S.map = null; S.mapId = 'platform'; save(); syncSettingsUI(); });

    $('btn-room-create').addEventListener('click', async () => {
      await initOnline();
      try { const r = await net.create(); $('room-code').textContent = r.room; onlineStatus('房间号 ' + r.room + ' · 等待对手加入…'); $('seat-1').textContent = '已就位（房主）'; }
      catch (e) { onlineStatus('创建失败：' + e.message); }
    });
    $('btn-room-join').addEventListener('click', async () => {
      await initOnline();
      const code = $('room-input').value.trim();
      if (code.length !== 6) { onlineStatus('请输入 6 位房间号'); return; }
      try { const r = await net.join(code); $('room-code').textContent = r.room; onlineStatus('已加入房间 ' + r.room); }
      catch (e) { onlineStatus('加入失败：' + e.message); }
    });
    $('btn-random-match').addEventListener('click', async () => {
      await initOnline(); onlineStatus('匹配中，请稍候…');
      try { const r = await net.random(); $('room-code').textContent = r.room; onlineStatus('匹配成功 · 房间 ' + r.room); }
      catch (e) { onlineStatus(e.message || '匹配失败，请重试'); }
    });
    $('btn-online-start').addEventListener('click', () => {
      if (!net.isHost) { onlineStatus('等待房主开始对战…'); return; }
      startBattle('online');
    });
    $('room-input').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });

    $('btn-pause').addEventListener('click', togglePause);
    $('btn-resume').addEventListener('click', togglePause);
    $('btn-pause-joy').addEventListener('click', openJoy);
    $('btn-restart').addEventListener('click', () => { $('pause-panel').classList.remove('show'); startBattle(mode); });
    $('btn-quit').addEventListener('click', () => {
      $('pause-panel').classList.remove('show');
      if (mode === 'online') net.leave();
      show('menu');
    });

    $('btn-clear-stats').addEventListener('click', () => {
      if (typeof Stats !== 'undefined') { Stats.clear(); renderResultStats(); }
    });
    $('btn-again').addEventListener('click', () => startBattle(mode));
    $('btn-change-weapon').addEventListener('click', () => show('weapons'));
    $('btn-result-menu').addEventListener('click', () => { if (mode === 'online') net.leave(); show('menu'); });

    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && screen === 'game') { e.preventDefault(); togglePause(); }
      if ((e.key === 'r' || e.key === 'R') && screen === 'game') { e.preventDefault(); startBattle(mode); }
    });
  }
  function togglePause() {
    if (screen !== 'game' || state === 'over') return;
    if (state === 'paused') { state = 'playing'; $('pause-panel').classList.remove('show'); }
    else if (state === 'playing') { state = 'paused'; $('pause-panel').classList.add('show'); }
  }

  /* ---------------- 启动 ---------------- */
  refreshPC();
  applyJoyLayout();
  buildSelects(); buildSwatches(); syncSettingsUI(); renderWeaponGrid(); bind(); show('menu');
  // 便于直接分享 / 调试某个界面：?screen=weapons / settings / joystick / game&mode=single
  const qp = new URLSearchParams(location.search);
  const jumpTo = qp.get('screen');
  if (jumpTo === 'game') startBattle(qp.get('mode') || 'single');
  else if (jumpTo && SCREENS[jumpTo]) { show(jumpTo); if (jumpTo === 'online') initOnline(); }

  // 供后续追加武器 / 地图使用的对外接口
  window.RagdollDuel = {
    get settings() { return S; },
    get world() { return world; },
    get net() { return net; },
    addWeapon(def) { const w = Weapons.registerWeapon(def); renderWeaponGrid(); buildSelects(); return w; },
    addMap(def) { const m = Maps.register(def); syncSettingsUI(); return m; },
    setMap(raw) { S.map = raw; S.mapId = 'custom'; save(); syncSettingsUI(); },
    setJoystick(i, cfg) { Object.assign(S.joy[i], cfg); save(); applyJoyLayout(); },
    setJoystickOptions(cfg) { Object.assign(S.joyOpt, cfg || {}); save(); applyJoyLayout(); },
    setDesktopOptions(cfg) { Object.assign(S.desktop, cfg || {}); save(); syncDesktopUI(); },
    get desktopMode() { return desktopActive(); },
    get desktopControls() { return desktop; },
    start: startBattle,
    showResult,
    show
  };
})();
