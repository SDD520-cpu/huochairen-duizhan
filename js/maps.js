/* =========================================================
 * 地图注册表（数据驱动，可通过 Maps.register 继续追加）
 * 字段：platforms 可站立平台 / walls 只碰撞不站立 / hazards 陷阱
 *      bounds.closed = true 表示全封闭，禁用出界胜负
 * ======================================================= */
(function (global) {
  'use strict';

  function bounds(left, right, top, bottom, closed) {
    return { left: left, right: right, top: top, bottom: bottom, closed: !!closed };
  }
  function bg(top, bottom, shapes) {
    return { top: top, bottom: bottom, grid: true, shapes: shapes || [] };
  }

  const DEFS = [
    {
      id: 'platform', name: '简洁对战平台', desc: '标准长平台 · 无陷阱 · 可击飞出界',
      platforms: [{ x: 90, y: 588, w: 1100, h: 132, color: '#e7ecf3' }],
      walls: [], hazards: [],
      spawns: [{ x: 400, y: 588 }, { x: 880, y: 588 }],
      bounds: bounds(-70, 1350, -320, 830),
      background: bg('#fbfcfe', '#eef2f7')
    },
    {
      id: 'tiers', name: '双层擂台', desc: '三层高低台 · 抢占高地压制',
      platforms: [
        { x: 60, y: 600, w: 1160, h: 120, color: '#e7ecf3' },
        { x: 390, y: 442, w: 500, h: 24, color: '#dfe7f1' },
        { x: 130, y: 510, w: 190, h: 20, color: '#e7ecf3' },
        { x: 960, y: 510, w: 190, h: 20, color: '#e7ecf3' }
      ],
      walls: [], hazards: [],
      spawns: [{ x: 300, y: 600 }, { x: 980, y: 600 }],
      bounds: bounds(-70, 1350, -320, 830),
      background: bg('#f9fbfe', '#e9eff7', [
        { type: 'circle', x: 640, y: 240, r: 150, color: 'rgba(90,130,190,.045)' }
      ])
    },
    {
      id: 'bridge', name: '断桥深渊', desc: '中央断层 · 坠落即出界',
      platforms: [
        { x: 0, y: 600, w: 500, h: 120, color: '#e7ecf3' },
        { x: 780, y: 600, w: 500, h: 120, color: '#e7ecf3' },
        { x: 566, y: 486, w: 148, h: 20, color: '#d9e3ef' }
      ],
      walls: [],
      hazards: [{ x: 500, y: 690, w: 280, h: 24, type: 'lava', power: 1.3, push: 20 }],
      spawns: [{ x: 210, y: 600 }, { x: 1070, y: 600 }],
      bounds: bounds(-70, 1350, -320, 800),
      background: bg('#fdf9f5', '#f2e9e2', [
        { type: 'rect', x: 500, y: 620, w: 280, h: 100, color: 'rgba(226,120,60,.06)' }
      ])
    },
    {
      id: 'spikes', name: '尖刺擂台', desc: '中央地刺 · 连击带位移',
      platforms: [
        { x: 60, y: 600, w: 1160, h: 120, color: '#e7ecf3' },
        { x: 170, y: 486, w: 200, h: 20, color: '#dfe7f1' },
        { x: 910, y: 486, w: 200, h: 20, color: '#dfe7f1' }
      ],
      walls: [],
      hazards: [{ x: 520, y: 582, w: 240, h: 18, type: 'spike', power: 1.15, push: 36 }],
      spawns: [{ x: 280, y: 600 }, { x: 1000, y: 600 }],
      bounds: bounds(-70, 1350, -320, 830),
      background: bg('#fbfcfe', '#eef0f6')
    },
    {
      id: 'floats', name: '浮空三台', desc: '三块浮台 · 空中对抗 · 极易出界',
      platforms: [
        { x: 40, y: 620, w: 320, h: 100, color: '#e7ecf3' },
        { x: 480, y: 470, w: 320, h: 22, color: '#d9e3ef' },
        { x: 920, y: 620, w: 320, h: 100, color: '#e7ecf3' }
      ],
      walls: [], hazards: [],
      spawns: [{ x: 200, y: 620 }, { x: 1080, y: 620 }],
      bounds: bounds(-70, 1350, -320, 800),
      background: bg('#f7fbff', '#e6f0f9', [
        { type: 'circle', x: 640, y: 180, r: 120, color: 'rgba(80,150,210,.05)' },
        { type: 'circle', x: 220, y: 380, r: 80, color: 'rgba(80,150,210,.04)' }
      ])
    },
    {
      id: 'arena', name: '全封闭竞技场', desc: '四面围墙 · 无出界 · 只能打空血量',
      closed: true,
      platforms: [
        { x: 64, y: 600, w: 1152, h: 120, color: '#e5ebf4' },
        { x: 300, y: 462, w: 220, h: 18, color: '#dbe4f0' },
        { x: 760, y: 462, w: 220, h: 18, color: '#dbe4f0' }
      ],
      walls: [
        { x: 40, y: 40, w: 24, h: 560, color: '#cfd9e8' },
        { x: 1216, y: 40, w: 24, h: 560, color: '#cfd9e8' },
        { x: 40, y: 40, w: 1200, h: 24, color: '#cfd9e8' }
      ],
      hazards: [],
      spawns: [{ x: 360, y: 600 }, { x: 920, y: 600 }],
      bounds: bounds(64, 1216, 64, 600, true),
      background: bg('#f8fafd', '#e9eef7', [
        { type: 'rect', x: 600, y: 120, w: 80, h: 80, color: 'rgba(90,120,170,.04)' }
      ])
    },
    {
      /* 第二张全封闭图：没有高台、没有陷阱，四面硬墙把两人关在纯平擂台里，
         胜负完全由血量决定，适合练习连招与贴身缠斗。 */
      id: 'cage', name: '铁笼死斗', desc: '纯平铁笼 · 四面硬墙 · 无出界 · 只能打空血量',
      closed: true,
      platforms: [{ x: 64, y: 600, w: 1152, h: 120, color: '#dfe7f1' }],
      walls: [
        { x: 40, y: 40, w: 24, h: 560, color: '#c3cedd' },
        { x: 1216, y: 40, w: 24, h: 560, color: '#c3cedd' },
        { x: 40, y: 40, w: 1200, h: 24, color: '#c3cedd' }
      ],
      hazards: [],
      spawns: [{ x: 430, y: 600 }, { x: 850, y: 600 }],
      bounds: bounds(64, 1216, 64, 600, true),
      background: bg('#f5f8fc', '#e5ebf4', [
        { type: 'rect', x: 300, y: 120, w: 60, h: 60, color: 'rgba(70,100,150,.035)' },
        { type: 'rect', x: 920, y: 120, w: 60, h: 60, color: 'rgba(70,100,150,.035)' }
      ])
    },
    {
      id: 'foundry', name: '熔岩工厂', desc: '三层作业台 · 两处熔岩 · 可击飞出界',
      platforms: [
        { x: 40, y: 620, w: 1200, h: 100, color: '#e9e4dc' },
        { x: 150, y: 500, w: 260, h: 20, color: '#ded7cc' },
        { x: 870, y: 500, w: 260, h: 20, color: '#ded7cc' },
        { x: 520, y: 400, w: 240, h: 18, color: '#d5cdc1' }
      ],
      walls: [],
      hazards: [
        { x: 430, y: 602, w: 160, h: 18, type: 'lava', power: 1.2, push: 30 },
        { x: 690, y: 602, w: 160, h: 18, type: 'lava', power: 1.2, push: -30 }
      ],
      spawns: [{ x: 220, y: 620 }, { x: 1060, y: 620 }],
      bounds: bounds(-70, 1350, -320, 830),
      background: bg('#fffaf5', '#f2e5d9', [
        { type: 'circle', x: 640, y: 210, r: 170, color: 'rgba(226,120,60,.045)' }
      ])
    },
    {
      id: 'skyway', name: '天空栈道', desc: '五段浮空窄台 · 空中拉扯 · 极易出界',
      platforms: [
        { x: 20, y: 630, w: 230, h: 90, color: '#e4edf7' },
        { x: 290, y: 540, w: 190, h: 20, color: '#d9e5f2' },
        { x: 545, y: 455, w: 190, h: 20, color: '#d3e1f0' },
        { x: 800, y: 540, w: 190, h: 20, color: '#d9e5f2' },
        { x: 1030, y: 630, w: 230, h: 90, color: '#e4edf7' }
      ],
      walls: [], hazards: [],
      spawns: [{ x: 130, y: 630 }, { x: 1140, y: 630 }],
      bounds: bounds(-70, 1350, -320, 820),
      background: bg('#f6fbff', '#e3effb', [
        { type: 'circle', x: 640, y: 150, r: 130, color: 'rgba(70,150,215,.05)' },
        { type: 'circle', x: 200, y: 340, r: 80, color: 'rgba(70,150,215,.04)' },
        { type: 'circle', x: 1080, y: 340, r: 80, color: 'rgba(70,150,215,.04)' }
      ])
    }
  ];

  const registry = Object.create(null);
  DEFS.forEach(m => { registry[m.id] = m; });

  function clone(m) {
    return JSON.parse(JSON.stringify(m));
  }

  const Maps = {
    LIST: DEFS.slice(),
    get(id) { const m = registry[id]; return m ? clone(m) : null; },
    /** 追加自定义地图：{ id, name, desc, platforms, walls, hazards, spawns, bounds, background } */
    register(def) {
      if (!def || !def.id || !Array.isArray(def.platforms)) throw new Error('地图需要 id 与 platforms 数组');
      const m = Object.assign({ walls: [], hazards: [], closed: false }, def);
      registry[m.id] = m;
      if (!this.LIST.some(x => x.id === m.id)) this.LIST.push(m);
      return m;
    }
  };

  global.Maps = Maps;
})(typeof window !== 'undefined' ? window : globalThis);
