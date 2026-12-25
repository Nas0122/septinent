/*
 * セプティネント 画面の見た目の設定だけを端末に残す（12-24 結果の帯を出す・出さない。名前は前の「結果の窓」のまま septinent.resultWindow）。
 * 残してよい名前は下の KEYS だけ（パスワード・ログインの情報・サーバーの値は残さない）。値は '0' か '1' の文字だけ。
 * 端末が保存を断ったとき（プライベートブラウズなど）は、開いているあいだだけ覚える。
 */
(function (root) {
  'use strict';
  var KEYS = ['septinent.resultWindow', 'septinent.sound', 'septinent.view2d'];
  var mem = {};
  function store() { try { return root.localStorage || null; } catch (e) { return null; } }
  function ok(k) { return KEYS.indexOf(k) >= 0; }
  function get(k) {
    if (!ok(k)) return null;
    var s = store(), v = null;
    try { v = s ? s.getItem(k) : null; } catch (e) { v = null; }
    if (v === null && Object.prototype.hasOwnProperty.call(mem, k)) v = mem[k];
    return v === '0' || v === '1' ? v : null;
  }
  function set(k, v) {
    if (!ok(k) || (v !== '0' && v !== '1')) return false;
    mem[k] = v;
    var s = store();
    try { if (s) s.setItem(k, v); } catch (e) { /* 保存できなくても開いているあいだは覚えている */ }
    return true;
  }
  root.SeptinentPrefs = { get: get, set: set, KEYS: KEYS.slice() };
})(typeof window !== 'undefined' ? window : globalThis);
