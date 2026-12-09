/* =========================================================
 * V1.1 新增：本地战绩统计
 * 对局结束后自动记录胜负、模式、武器、地图、用时；数据只存在本机
 * localStorage，不上传、不依赖网络。最多保留最近 50 局。
 * ======================================================= */
(function (global) {
  'use strict';
  const KEY = 'huochairen-duizhan-stats-v1';
  const MAX = 50;

  function load() {
    try {
      const v = JSON.parse(global.localStorage.getItem(KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function save(list) {
    try { global.localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); }
    catch (e) { /* 隐私模式 / 容量不足时静默降级 */ }
  }
  const MODE_NAME = { single: '单人', local: '本地双人', online: '在线联机' };

  const Stats = {
    all() { return load(); },
    /** 记一局。win 为 true 表示玩家 1（本地玩家）获胜 */
    record(entry) {
      const list = load();
      list.unshift(Object.assign({ t: Date.now() }, entry || {}));
      save(list);
      return list;
    },
    clear() { try { global.localStorage.removeItem(KEY); } catch (e) { /* 忽略 */ } },
    summary() {
      const list = load(), total = list.length;
      const wins = list.filter(x => x && x.win === true).length;
      const weaponCount = Object.create(null);
      const mapCount = Object.create(null);
      list.forEach(x => {
        if (!x) return;
        if (x.weaponName) weaponCount[x.weaponName] = (weaponCount[x.weaponName] || 0) + 1;
        if (x.mapName) mapCount[x.mapName] = (mapCount[x.mapName] || 0) + 1;
      });
      const top = obj => Object.keys(obj)
        .sort((a, b) => obj[b] - obj[a]).slice(0, 3)
        .map(k => ({ name: k, n: obj[k] }));
      return {
        total, wins, losses: total - wins,
        rate: total ? Math.round(wins / total * 100) : 0,
        weapons: top(weaponCount), maps: top(mapCount),
        recent: list.slice(0, 5)
      };
    },
    modeName(k) { return MODE_NAME[k] || k || '未知'; }
  };
  global.Stats = Stats;
})(typeof window !== 'undefined' ? window : globalThis);
