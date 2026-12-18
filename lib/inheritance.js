/*
 * セプティネント 継承モジュール（子孫に移るときだけ使う。差し替えできるように engine.js から分けている）
 * - 画面にもサーバーの仕組みにも依存しない純粋な計算だけ。Node では module.exports、
 *   それ以外（ブラウザ・Deno）では globalThis.SeptinentInheritance。
 * - 決定済み（2026-12-17 本人）：
 *     子は「両親の能力ごとに高いほう」の 15% を受け継ぐ。
 *     先に亡くなった親は死亡時のステータス、もう一方の親は子に移る時点の今のステータス（その親も亡くなっていれば死亡時）。
 *     そのあと子の種族の「継承ボーナス」をかける。
 *     上限は世代ごとに上がる（+5%／世代、最大で種族の出生時上限の2倍）。
 * - ⚠ 仮の値・未確定の解釈は CONFIG に集めている（本人の確認待ち）。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root && typeof root === 'object') root.SeptinentInheritance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CONFIG = {
    rate: 0.15,                 // 親の能力の 15%（決定）
    // ⚠ 受け継いだ分を足す先（未確定）。'potential' = 素質（cap）に足す（既定）、'start' = 生まれたときの現在値に足す
    target: 'potential',
    // ⚠ 世代上限（仮）：種族の出生時上限 ×(1 + perGeneration×(世代−1))、最大 maxMult 倍
    ceilingPerGeneration: 0.05,
    ceilingMode: 'additive',    // ⚠ 'additive'（+5%ずつ足す）か 'compound'（1.05倍ずつ掛ける）。未確定なので足し算を既定にしている
    ceilingMaxMult: 2.0,
    parentStat: 'cur'           // 親の「ステータス」として使う値（死亡時・その時点の現在値）
  };

  function mergeConfig(over) {
    var c = {};
    for (var k in CONFIG) c[k] = CONFIG[k];
    if (over) for (var j in over) c[j] = over[j];
    return c;
  }

  // 世代ごとの上限の倍率。generation は子の世代（継承なしの最初の一生 = 1、その子 = 2 ...）
  function ceilingMult(generation, config) {
    var c = mergeConfig(config);
    var g = Math.max(1, generation | 0);
    var m = c.ceilingMode === 'compound'
      ? Math.pow(1 + c.ceilingPerGeneration, g - 1)
      : 1 + c.ceilingPerGeneration * (g - 1);
    return Math.min(c.ceilingMaxMult, m);
  }

  // 親の能力の値を { id: 数値 } に直す。state.abilities 形式 { id: {cur, cap, ...} } でも { id: 数値 } でもよい。
  function statValues(parent, abilityIds, config) {
    var c = mergeConfig(config), out = {};
    var src = parent && parent.abilities ? parent.abilities : parent;
    for (var i = 0; i < abilityIds.length; i++) {
      var id = abilityIds[i], v = src ? src[id] : 0;
      if (v && typeof v === 'object') v = v[c.parentStat];
      out[id] = typeof v === 'number' && isFinite(v) ? Math.max(0, v) : 0;
    }
    return out;
  }

  /*
   * 継承する量を計算する。
   * input = {
   *   abilityIds: [...],
   *   deadParent: 先に亡くなった親（死亡時の state、または {abilities}）,
   *   otherParent: もう一方の親（子に移る時点のステータス。亡くなっていれば死亡時のもの。いなければ null）,
   *   raceBonus: 子の種族の継承ボーナス（倍率）,
   *   generation: 子の世代,
   *   birthMax: { id: 子の種族の出生時の最大素質 }
   * }
   * 戻り値 { amounts: {id}, ceiling: {id}, parentMax: {id}, generation }
   */
  function computeInheritance(input, config) {
    var c = mergeConfig(config);
    var ids = input.abilityIds;
    var a = statValues(input.deadParent, ids, c);
    var b = input.otherParent ? statValues(input.otherParent, ids, c) : null;
    var bonus = typeof input.raceBonus === 'number' ? input.raceBonus : 1;
    var cm = ceilingMult(input.generation, c);
    var amounts = {}, ceiling = {}, parentMax = {};
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var hi = b ? Math.max(a[id], b[id]) : a[id];
      parentMax[id] = hi;
      amounts[id] = hi * c.rate * bonus;
      ceiling[id] = (input.birthMax && input.birthMax[id] !== undefined ? input.birthMax[id] : Infinity) * cm;
    }
    return { amounts: amounts, ceiling: ceiling, parentMax: parentMax, generation: input.generation, ceilingMult: cm, target: c.target };
  }

  /*
   * 子の state に継承を当てはめる（子の state を直接書き換える）。
   * 'potential'：素質 = max(元の素質, min(元の素質 + 継承量, 世代上限))（もともと上限を超える素質は削らない）
   * 'start'    ：生まれたときの現在値 += 継承量（素質を超えない）
   * 戻り値 { added: 実際に増えた合計, ceilingHits: 上限で止まった能力の数 }
   */
  function applyInheritance(childState, inh, config) {
    var c = mergeConfig(config);
    var target = (config && config.target) || inh.target || c.target;
    var added = 0, hits = 0;
    for (var id in inh.amounts) {
      var ab = childState.abilities[id];
      if (!ab) continue;
      var amt = inh.amounts[id];
      if (target === 'start') {
        var nc = Math.min(ab.cap, ab.cur + amt);
        added += nc - ab.cur;
        if (ab.cur + amt > ab.cap) hits++;
        ab.cur = nc;
        if (ab.cur > ab.peak) ab.peak = ab.cur;
      } else {
        var want = ab.cap + amt, lim = inh.ceiling[id];
        var ncap = Math.max(ab.cap, Math.min(want, lim));
        if (want > lim) hits++;
        ncap = Math.round(ncap * 10) / 10;
        added += ncap - ab.cap;
        ab.cap = ncap;
      }
    }
    return { added: added, ceilingHits: hits, target: target };
  }

  return {
    CONFIG: CONFIG,
    ceilingMult: ceilingMult,
    statValues: statValues,
    computeInheritance: computeInheritance,
    applyInheritance: applyInheritance
  };
});
