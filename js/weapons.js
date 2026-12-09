/* =========================================================
 * 武器注册表（数据驱动，可直接 registerWeapon 追加新武器）
 * 坐标系：握把在 (0,0)，武器朝 +X 方向。
 * ======================================================= */
(function (global) {
  'use strict';

  const C = {
    steel: '#73849a', dark: '#3a4757', edge: '#b9c6d5', wood: '#a4713f',
    wood2: '#7d5330', gold: '#d8a441', gold2: '#f0cf76', red: '#e2513f',
    blue: '#2f6fd0', energy: '#59bdff', energy2: '#b9e8ff', violet: '#8b6ce0',
    green: '#5db87c', black: '#2c3542', glow: '#7fd4ff'
  };

  // 形状构造器（统一 DSL）
  const S = {
    line: (x1, y1, x2, y2, w, c) => ({ t: 'line', x1, y1, x2, y2, w, c }),
    poly: (pts, c, fill = true, stroke) => ({ t: 'poly', pts, c, fill, stroke }),
    circle: (x, y, r, c, fill = true, sw) => ({ t: 'circle', x, y, r, c, fill, sw }),
    rect: (x, y, w, h, c, r = 0) => ({ t: 'rect', x, y, w, h, c, r }),
    arc: (x, y, r, a1, a2, w, c) => ({ t: 'arc', x, y, r, a1, a2, w, c }),
    glow: (x, y, r, c) => ({ t: 'glow', x, y, r, c }),
    chain: (x1, y1, x2, y2, c, n = 8) => ({ t: 'chain', x1, y1, x2, y2, c, n })
  };
  const blade = (len, col) => [
    S.poly([[6, -6], [len - 8, -7], [len, 0], [len - 8, 5], [6, 6]], col),
    S.line(10, 0, len - 12, 0, 1.4, C.edge)
  ];
  const shaft = (len, col) => [S.line(-16, 0, len, 0, 7, col), S.line(-16, -2, len, -2, 1.5, '#dfe7f0')];
  const grip = (col) => [S.rect(-19, -6, 25, 12, col, 3), S.line(-15, -5, -15, 5, 2, C.gold)];

  const DEFS = [
    /* ---------------- 传统十八般兵器 ---------------- */
    {
      id: 'dao', name: '刀', group: 'classic', tag: '均衡型 · 单刃劈砍', anim: 'slash', kind: 'melee',
      desc: '刀身微弧，挥速中等、击退一般，攻守节奏舒服，是最容易上手的兵器。',
      weight: 4, range: 5, knock: 5, speed: 7, damage: 11, reach: 112, color: C.steel,
      shapes: [...grip(C.wood2), ...blade(112, C.steel), S.arc(30, 0, 26, -0.9, 0.9, 3, C.gold)]
    },
    {
      id: 'qiang', name: '枪', group: 'classic', tag: '长柄 · 前刺判定强', anim: 'thrust', kind: 'thrust',
      desc: '长柄突刺距离最远，正面冲刺压制力强，但横向挥击偏弱，需要拉开距离。',
      weight: 5, range: 9, knock: 6, speed: 6, damage: 12, reach: 178, color: C.wood,
      shapes: [...shaft(158, C.wood), S.poly([[158, -8], [178, 0], [158, 8]], C.edge), S.line(150, -10, 150, 10, 3, C.red), S.line(150, -8, 138, -20, 2, C.red), S.line(150, 8, 138, 20, 2, C.red)]
    },
    {
      id: 'jian', name: '剑', group: 'classic', tag: '轻快 · 连续拉扯', anim: 'slash', kind: 'melee',
      desc: '轻薄直刃，挥动极快，适合贴身连续压制与拉扯，单次击退不高但胜在频率。',
      weight: 3, range: 5, knock: 4, speed: 9, damage: 9, reach: 108, color: C.edge,
      shapes: [...grip(C.dark), S.line(6, -10, 6, 10, 4, C.gold), ...blade(108, C.edge)]
    },
    {
      id: 'ji', name: '戟', group: 'classic', tag: '长柄 · 劈砍+刺击', anim: 'slash', kind: 'thrust',
      desc: '长柄兼顾劈砍与刺击，全能型长兵器，攻击覆盖面大，前摇略长。',
      weight: 6, range: 8, knock: 7, speed: 5, damage: 13, reach: 168, color: C.steel,
      shapes: [...shaft(150, C.wood2), S.poly([[150, -8], [172, 0], [150, 8]], C.edge), S.poly([[142, -4], [142, -34], [158, -26], [156, -4]], C.steel), S.line(142, -30, 158, -22, 1.5, C.edge)]
    },
    {
      id: 'fu', name: '斧', group: 'classic', tag: '重型 · 一击击飞', anim: 'smash', kind: 'melee',
      desc: '重型斧，挥速很慢，但一旦命中就会把对手高高击飞，适合抓对手收招空档。',
      weight: 8, range: 5, knock: 10, speed: 3, damage: 17, reach: 108, color: C.steel,
      shapes: [...shaft(96, C.wood2), S.poly([[76, -4], [108, -30], [118, -8], [118, 8], [108, 30], [76, 4]], C.steel), S.arc(100, 0, 26, -1.1, 1.1, 2, C.edge)]
    },
    {
      id: 'yue', name: '钺', group: 'classic', tag: '大斧 · 范围更大', anim: 'smash', kind: 'melee',
      desc: '比斧更宽更大的刃面，攻击范围更夸张，前摇也最久，打空惩罚很高。',
      weight: 9, range: 7, knock: 10, speed: 2, damage: 19, reach: 126, color: C.steel,
      shapes: [...shaft(88, C.wood2), S.poly([[66, -6], [126, -38], [138, 0], [126, 38], [66, 6]], C.steel), S.arc(112, 0, 32, -1.25, 1.25, 2, C.edge), S.circle(84, 0, 5, C.gold)]
    },
    {
      id: 'gou', name: '钩', group: 'classic', tag: '勾拉 · 拽向自己', anim: 'slash', kind: 'grab',
      desc: '弯钩可以勾住对手并把他拽向自己，打断对方节奏，接一记近身重击最舒服。',
      weight: 3, range: 6, knock: 3, speed: 8, damage: 8, reach: 116, color: C.steel,
      shapes: [...grip(C.wood2), S.line(6, 0, 96, 0, 5, C.steel), S.arc(96, 0, 24, -1.9, 0.55, 6, C.steel), S.poly([[112, -16], [122, -8], [110, -4]], C.edge)]
    },
    {
      id: 'cha', name: '叉', group: 'classic', tag: '多刺 · 判定宽', anim: 'thrust', kind: 'thrust',
      desc: '三股尖刺，横向判定宽，对手很难靠走位躲开，前刺距离也很可观。',
      weight: 5, range: 7, knock: 6, speed: 6, damage: 12, reach: 148, color: C.steel,
      shapes: [...shaft(112, C.dark), S.line(112, -24, 148, -24, 5, C.edge), S.line(112, 0, 152, 0, 5, C.edge), S.line(112, 24, 148, 24, 5, C.edge), S.line(108, -26, 108, 26, 5, C.steel)]
    },
    {
      id: 'bian', name: '鞭', group: 'classic', tag: '软兵器 · 轨迹灵活', anim: 'spin', kind: 'chain',
      desc: '软鞭挥动轨迹灵活，不容易卡地形，转圈半径越大抽得越远，适合绕开防守。',
      weight: 2, range: 8, knock: 4, speed: 9, damage: 8, reach: 156, color: C.dark,
      shapes: [...grip(C.wood2), S.chain(8, 0, 150, 0, C.dark, 11), S.circle(152, 0, 5, C.gold)]
    },
    {
      id: 'jianmace', name: '锏', group: 'classic', tag: '钝器 · 眩晕稳定', anim: 'smash', kind: 'melee', stun: 0.5,
      desc: '四棱钝器，打出去眩晕感强、击飞稳定，命中后对手会短暂失去身体控制。',
      weight: 7, range: 5, knock: 8, speed: 4, damage: 15, reach: 106, color: C.dark,
      shapes: [...grip(C.dark), S.rect(6, -8, 100, 16, C.steel, 3), S.line(14, -8, 14, 8, 2, C.edge), S.line(52, -8, 52, 8, 2, C.edge), S.line(90, -8, 90, 8, 2, C.edge)]
    },
    {
      id: 'chui', name: '锤', group: 'classic', tag: '重钝器 · 大幅击飞', anim: 'smash', kind: 'melee',
      desc: '重钝器，重击可以大幅度击飞敌人，命中的瞬间有明显的顿挫感。',
      weight: 9, range: 5, knock: 10, speed: 3, damage: 18, reach: 106, color: C.dark,
      shapes: [...shaft(76, C.wood2), S.rect(70, -24, 40, 48, C.steel, 6), S.line(74, -20, 106, 20, 2, C.edge), S.circle(90, 0, 5, C.gold)]
    },
    {
      id: 'zhua', name: '抓', group: 'classic', tag: '近身 · 抓取拉扯', anim: 'jab', kind: 'grab',
      desc: '近距离抓握，把对手拽到自己面前或顺势扭倒，贴身缠斗的利器。',
      weight: 2, range: 3, knock: 3, speed: 9, damage: 7, reach: 76, color: C.dark,
      shapes: [S.circle(0, 0, 15, C.dark), S.arc(18, 0, 26, -0.9, 0.9, 4, C.steel), S.arc(34, 0, 32, -0.75, 0.75, 3, C.edge), S.line(6, -12, 50, -22, 3, C.steel), S.line(6, 12, 50, 22, 3, C.steel)]
    },
    {
      id: 'tang', name: '镋', group: 'classic', tag: '长柄 · 格挡反击', anim: 'slash', kind: 'thrust', block: 0.35,
      desc: '长柄带横刃，格挡面积大，挡下攻击后立刻反打会有额外冲击加成。',
      weight: 6, range: 8, knock: 7, speed: 5, damage: 13, reach: 160, color: C.steel,
      shapes: [...shaft(148, C.wood2), S.poly([[148, -8], [166, 0], [148, 8]], C.edge), S.arc(132, 0, 30, -1.5, 1.5, 5, C.steel), S.line(132, -30, 132, 30, 3, C.gold)]
    },
    {
      id: 'gun', name: '棍', group: 'classic', tag: '均衡长棍 · 节奏舒服', anim: 'spin', kind: 'melee',
      desc: '均衡长棍，攻守节奏舒服，距离与速度都不偏科，适合稳扎稳打。',
      weight: 4, range: 8, knock: 5, speed: 8, damage: 10, reach: 162, color: C.wood,
      shapes: [S.line(-20, 0, 162, 0, 8, C.wood), S.line(-18, -2, 160, -2, 1.5, '#d8b183'), S.rect(-22, -5, 20, 10, C.dark, 2), S.rect(146, -5, 18, 10, C.gold, 2)]
    },
    {
      id: 'shuo', name: '槊', group: 'classic', tag: '重型长矛 · 冲击极强', anim: 'thrust', kind: 'thrust',
      desc: '重型长矛，冲击力极强，一次正面冲刺捅中几乎能把对手推出半个地图。',
      weight: 8, range: 9, knock: 9, speed: 3, damage: 17, reach: 186, color: C.dark,
      shapes: [...shaft(160, C.wood2), S.poly([[158, -10], [186, 0], [158, 10]], C.steel), S.line(150, -12, 150, 12, 4, C.gold), S.line(150, -10, 140, -22, 2, C.red)]
    },
    {
      id: 'bang', name: '棒', group: 'classic', tag: '粗短钝器 · 稳定', anim: 'smash', kind: 'melee',
      desc: '粗短钝器，挥动稳定、不挑角度，近身拼刀时容错率很高。',
      weight: 6, range: 4, knock: 7, speed: 6, damage: 13, reach: 96, color: C.wood,
      shapes: [...grip(C.dark), S.rect(6, -12, 90, 24, C.wood, 6), S.line(14, -10, 88, -10, 2, '#d8b183'), S.rect(84, -13, 12, 26, C.steel, 3)]
    },
    {
      id: 'guai', name: '拐', group: 'classic', tag: '短兵器 · 贴身缠斗', anim: 'jab', kind: 'melee',
      desc: '短兵器，灵活贴身缠斗，出招极快，但必须贴到对手脸上才有伤害。',
      weight: 3, range: 3, knock: 4, speed: 9, damage: 9, reach: 80, color: C.dark,
      shapes: [...grip(C.wood2), S.line(6, 0, 74, 0, 7, C.dark), S.line(46, 0, 46, -34, 6, C.steel), S.circle(74, 0, 5, C.gold)]
    },
    {
      id: 'liuxing', name: '流星锤', group: 'classic', tag: '铁链 · 转圈半径决定威力', anim: 'spin', kind: 'chain', radiusPower: true,
      desc: '铁链连接锤头，摇杆转圈半径越大甩出去的威力越大，蓄满一击非常恐怖。',
      weight: 6, range: 9, knock: 9, speed: 6, damage: 15, reach: 176, color: C.steel,
      shapes: [...grip(C.wood2), S.chain(6, 0, 146, 0, C.dark, 10), S.circle(160, 0, 17, C.steel), S.circle(160, 0, 8, C.dark), S.line(160, -17, 174, -24, 3, C.edge)]
    },

    /* ---------------- 复仇者联盟主题武器 ---------------- */
    {
      id: 'mjolnir', name: '雷神之锤', group: 'hero', tag: '重锤 · 蓄力飞出自动飞回', anim: 'smash', kind: 'throw',
      desc: '重武器，挥击强力击飞；长按蓄力可以短距离飞出去，随后自动飞回手上。',
      weight: 9, range: 5, knock: 10, speed: 3, damage: 18, reach: 104, charge: true, returns: true, color: C.steel,
      shapes: [...shaft(70, C.dark), S.rect(64, -26, 42, 52, C.steel, 5), S.line(68, -22, 102, 22, 2, C.edge), S.rect(60, -30, 8, 60, C.gold, 2), S.glow(85, 0, 48, 'rgba(110,190,255,.30)')]
    },
    {
      id: 'stormbreaker', name: '暴风战斧', group: 'hero', tag: '超重 · 范围与击飞拉满', anim: 'smash', kind: 'throw',
      desc: '比雷神之锤更重，范围更大，击飞拉满；同样支持蓄力投掷与飞回。',
      weight: 10, range: 7, knock: 10, speed: 2, damage: 21, reach: 140, charge: true, returns: true, color: C.steel,
      shapes: [...shaft(96, C.wood2), S.poly([[74, -8], [140, -40], [148, 0], [140, 34], [74, 8]], C.steel), S.poly([[92, -6], [120, -6], [116, 8], [92, 8]], C.dark), S.glow(120, 0, 60, 'rgba(120,200,255,.28)')]
    },
    {
      id: 'shield', name: '美队振金盾牌', group: 'hero', tag: '挥击 / 格挡 / 投掷反弹', anim: 'jab', kind: 'shield',
      desc: '既能挥击打人，也能格挡迎面攻击；投掷出去后还会在墙面与对手之间反弹。',
      weight: 5, range: 4, knock: 7, speed: 7, damage: 10, reach: 84, block: 0.8, throwable: true, bounce: 2, color: C.blue,
      shapes: [S.circle(42, 0, 42, C.blue), S.circle(42, 0, 31, '#f2f5fa'), S.circle(42, 0, 20, C.red), S.circle(42, 0, 9, '#f2f5fa'), S.poly([[32, -7], [52, -7], [52, 7], [32, 7]], '#f2f5fa')]
    },
    {
      id: 'repulsor', name: '钢铁侠掌心脉冲炮', group: 'hero', tag: '远程 · 持续能量光球', anim: 'shoot', kind: 'ranged',
      desc: '远程持续发射能量光球，贴身时也能直接用拳套砸人，攻速很快。',
      weight: 2, range: 10, knock: 5, speed: 9, damage: 7, reach: 70, projectile: 'pulse', fireRate: 0.16, color: C.energy,
      shapes: [S.circle(4, 0, 17, C.red), S.circle(4, 0, 11, C.gold), S.glow(16, 0, 26, 'rgba(120,205,255,.65)'), S.circle(16, 0, 8, C.energy2), S.line(20, -12, 46, -16, 4, C.steel)]
    },
    {
      id: 'scepter', name: '洛基权杖', group: 'hero', tag: '短法杖 · 命中附带僵直', anim: 'jab', kind: 'melee', stun: 0.85,
      desc: '短法杖，击中附带小幅僵直效果，让对手短时间无法重整身体姿态。',
      weight: 4, range: 6, knock: 5, speed: 7, damage: 10, reach: 118, color: C.gold,
      shapes: [S.line(-14, 0, 96, 0, 6, C.gold), S.poly([[92, -12], [118, 0], [92, 12]], C.energy), S.glow(108, 0, 32, 'rgba(110,200,255,.45)'), S.circle(100, 0, 7, C.energy2)]
    },
    {
      id: 'widow', name: '黑寡妇短棍', group: 'hero', tag: '双持 · 攻速极快', anim: 'jab', kind: 'melee', dual: true,
      desc: '双持短棍，攻速极快，适合贴身快打，连续命中会不断叠加击退。',
      weight: 2, range: 3, knock: 4, speed: 10, damage: 7, reach: 82, color: C.dark,
      shapes: [...grip(C.dark), S.line(6, 0, 80, 0, 6, C.black), S.rect(66, -5, 16, 10, C.gold, 2), S.glow(78, 0, 16, 'rgba(255,190,90,.35)')]
    },
    {
      id: 'hawkeye', name: '鹰眼弓箭', group: 'hero', tag: '远程 · 转圈蓄力箭矢', anim: 'shoot', kind: 'ranged', bow: true,
      desc: '远程弓箭，拉满摇杆转圈蓄力，箭矢伤害与击退随蓄力显著提升。',
      weight: 3, range: 10, knock: 6, speed: 6, damage: 12, reach: 120, projectile: 'arrow', charge: true, color: C.violet,
      shapes: [S.arc(20, 0, 56, -1.35, 1.35, 5, C.violet), S.line(52, -52, 52, 52, 1.6, '#dfe7f0'), S.line(52, 0, 116, 0, 2, C.edge), S.poly([[112, -6], [124, 0], [112, 6]], C.gold)]
    },
    {
      id: 'hulk', name: '绿巨人拳套', group: 'hero', tag: '拳头放大 · 高额击退', anim: 'jab', kind: 'fist',
      desc: '拳头直接放大，自带高额击退，不需要额外武器模型，出拳就是一发重炮。',
      weight: 6, range: 3, knock: 10, speed: 6, damage: 16, reach: 62, color: C.green,
      shapes: [S.circle(24, 0, 26, C.green), S.rect(2, -18, 26, 36, C.green, 8), S.line(16, -14, 40, -14, 2, '#a9e2b8'), S.glow(28, 0, 44, 'rgba(100,200,120,.25)')]
    },
    {
      id: 'cloak', name: '奇异博士法环', group: 'hero', tag: '魔法远程 · 弧形能量斩', anim: 'cast', kind: 'magic',
      desc: '悬浮斗篷法环，放出弧形能量斩，穿透性强，适合在中距离压制对手走位。',
      weight: 2, range: 9, knock: 6, speed: 7, damage: 11, reach: 100, projectile: 'arc', color: C.gold,
      shapes: [S.arc(0, 0, 42, -1.1, 1.1, 4, C.gold), S.arc(0, 0, 56, -0.75, 0.75, 2, '#f0cf76'), S.glow(48, 0, 44, 'rgba(255,170,70,.42)'), S.circle(0, 0, 8, C.gold)]
    },
    {
      id: 'vision', name: '幻世振金长矛', group: 'hero', tag: '能量长刺 · 穿刺距离远', anim: 'thrust', kind: 'thrust',
      desc: '振金能量长刺，穿刺距离远、判定细长，正面突进几乎无法格挡。',
      weight: 5, range: 9, knock: 8, speed: 7, damage: 14, reach: 182, color: C.gold,
      shapes: [S.line(-16, 0, 152, 0, 6, C.gold), S.poly([[150, -8], [184, 0], [150, 8]], C.energy), S.glow(164, 0, 34, 'rgba(120,205,255,.45)'), S.circle(140, 0, 7, C.energy2)]
    }
  ];

  const REGISTRY = {};
  const LIST = [];
  function registerWeapon(def) {
    if (!def || !def.id || REGISTRY[def.id]) return null;
    const w = Object.assign({
      group: 'classic', tag: '', desc: '', anim: 'slash', kind: 'melee',
      weight: 5, range: 5, knock: 5, speed: 6, damage: 10, reach: 100,
      color: C.steel, shapes: [], stun: 0, block: 0, dual: false
    }, def);
    REGISTRY[w.id] = w;
    LIST.push(w);
    return w;
  }
  DEFS.forEach(registerWeapon);

  const GROUPS = {
    classic: { label: '传统十八般兵器', note: '十八般兵器 · 冷兵器物理手感' },
    hero: { label: '复仇者联盟主题武器', note: '超级英雄主题 · 特效物理武器' }
  };
  const byGroup = (g) => LIST.filter(w => w.group === g);
  const get = (id) => REGISTRY[id] || REGISTRY.dao;
  const effReach = (w) => w.reach * 0.78;
  // 重量 → 挥动阻尼；轻兵器转圈更快
  const swingFactor = (w) => 1.42 - w.weight * 0.085;
  const knockFactor = (w) => 0.68 + w.knock * 0.085;

  /* ---------------- 通用外观渲染 ---------------- */
  function shape(ctx, s) {
    switch (s.t) {
      case 'line':
        ctx.strokeStyle = s.c; ctx.lineWidth = s.w; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke(); break;
      case 'poly':
        ctx.beginPath(); s.pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
        if (s.fill !== false) { ctx.fillStyle = s.c; ctx.fill(); }
        if (s.stroke) { ctx.strokeStyle = s.stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
        break;
      case 'circle':
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        if (s.fill !== false) { ctx.fillStyle = s.c; ctx.fill(); }
        else { ctx.strokeStyle = s.c; ctx.lineWidth = s.sw || 2; ctx.stroke(); }
        break;
      case 'rect': {
        const r = s.r || 0, x = s.x, y = s.y, w = s.w, h = s.h;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
        else ctx.rect(x, y, w, h);
        ctx.fillStyle = s.c; ctx.fill(); break;
      }
      case 'arc':
        ctx.strokeStyle = s.c; ctx.lineWidth = s.w; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, s.a1, s.a2); ctx.stroke(); break;
      case 'glow': {
        const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
        g.addColorStop(0, s.c); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill(); break;
      }
      case 'chain': {
        ctx.strokeStyle = s.c; ctx.lineWidth = 3; ctx.lineCap = 'round';
        const n = s.n || 8;
        for (let i = 0; i < n; i++) {
          const t0 = i / n, t1 = (i + 0.62) / n;
          ctx.beginPath();
          ctx.moveTo(s.x1 + (s.x2 - s.x1) * t0, s.y1 + (s.y2 - s.y1) * t0);
          ctx.lineTo(s.x1 + (s.x2 - s.x1) * t1, s.y1 + (s.y2 - s.y1) * t1);
          ctx.stroke();
        }
        break;
      }
    }
  }

  /** 绘制武器外观。opts: {x,y,scale,angle,alpha,glow} */
  function drawWeaponArt(ctx, w, opts) {
    const o = opts || {};
    const x = o.x || 0, y = o.y || 0, sc = o.scale == null ? 1 : o.scale;
    const ang = o.angle || 0, alpha = o.alpha == null ? 1 : o.alpha;
    if (!w.shapes || !w.shapes.length) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.scale(sc, sc);
    // 先画武器自带光晕（径向圆），再画实体；预览保持画面纯净不被矩形色块污染
    w.shapes.filter(s => s.t === 'glow').forEach(s => shape(ctx, s));
    w.shapes.filter(s => s.t !== 'glow').forEach(s => shape(ctx, s));
    ctx.restore();
  }

  /** 弹道渲染 */
  function drawProjectile(ctx, p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    const ang = Math.atan2(p.vy, p.vx);
    ctx.rotate(ang);
    switch (p.type) {
      case 'arrow':
        ctx.strokeStyle = '#6a4bb0'; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(14, 0); ctx.stroke();
        ctx.fillStyle = '#e9c76a'; ctx.beginPath();
        ctx.moveTo(20, 0); ctx.lineTo(10, -5); ctx.lineTo(10, 5); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#8b6ce0'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(-24, -6); ctx.moveTo(-18, 0); ctx.lineTo(-24, 6); ctx.stroke();
        break;
      case 'arc':
        ctx.rotate(-ang);
        ctx.strokeStyle = 'rgba(255,174,64,.85)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(0, 0, 22, -1.2, 1.2); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,224,150,.9)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, 30, -1.0, 1.0); ctx.stroke();
        break;
      case 'shield':
        ctx.rotate(-ang);
        ctx.fillStyle = '#2f6fd0'; ctx.beginPath(); ctx.arc(0, 0, 20, 0, 6.2832); ctx.fill();
        ctx.fillStyle = '#f2f5fa'; ctx.beginPath(); ctx.arc(0, 0, 14, 0, 6.2832); ctx.fill();
        ctx.fillStyle = '#e2513f'; ctx.beginPath(); ctx.arc(0, 0, 9, 0, 6.2832); ctx.fill();
        break;
      case 'hammer':
        ctx.rotate(-ang);
        ctx.fillStyle = '#73849a'; ctx.fillRect(-13, -16, 26, 32);
        ctx.strokeStyle = '#3a4757'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-24, 0); ctx.lineTo(-13, 0); ctx.stroke();
        break;
      default: { // pulse
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
        g.addColorStop(0, '#ffffff'); g.addColorStop(.35, '#8fd8ff'); g.addColorStop(1, 'rgba(80,180,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 16, 0, 6.2832); ctx.fill();
      }
    }
    ctx.restore();
  }

  global.Weapons = {
    C, S, LIST, REGISTRY, GROUPS, get, byGroup, registerWeapon,
    effReach, swingFactor, knockFactor, drawWeaponArt, drawProjectile
  };
})(window);
