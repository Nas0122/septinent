/*
 * セプティネント アプリのゲームらしく（12-24 本人「案3 ホームも一枚絵」）
 * - 始まりの画面・めくれる切り替え・押したときの音・場所の絵の札・一枚の舞台のホーム。
 * - app.js が描いたあとに after() で重ねる。操作は増やさない（丸いボタンと札は、今ある行を押すだけ）。
 * - 音は端末の中で作る（外の素材なし）。iPhone が消音のときは鳴らない。設定は prefs.js の septinent.sound（★仮：初めは「あり」）。
 * - 動かすのは位置と透明度だけ。「視差効果を減らす」では動かさない（CSS は feel.css の @media の中、幕はここで止める）。
 * - 札の絵は art/packs/tiles.webp（432×298 を横6列。並びは下の TILE_KEYS。作り方 proposals/app-feel/mktiles.py）
 */
(function (root) {
  'use strict';
  var TILE_KEYS = ['bg:training_field', 'bg:board', 'evc:work', 'bg:profession', 'bg:port', 'bg:market', 'evc:social', 'ev:guild_shift', 'ev:raid', 'evc:daily', 'bg:hunt_forest', 'ev:monster_horde',
    'fig:knight', 'bg:war', 'ev:tournament', 'bg:duel', 'bg:map_room', 'evc:growth', 'bg:hunt_road', 'bg:dojo_martial', 'ev:master', 'ev:after_battle', 'bg:family_home', 'ev:calm', 'bg:family_tree',
    'bg:guildhall', 'bg:auction', 'ev:rank_up', 'bg:chronicle', 'bg:coming_of_age', 'bg:summary', 'ev:evolution', 'bg:tax', 'bg:travel', 'bg:tower_aldia', 'bg:tower_silvan', 'bg:tower_grant', 'bg:tower_zarga',
    'bg:tower_valka', 'bg:tower_necroa', 'bg:tower_celest', 'bg:chat'];
  var COLS = 6, ROWS = Math.ceil(TILE_KEYS.length / COLS), CELL = 432 / 298;
  // 一覧の行の名前 → 札の絵。ここにない行は、今までの行のまま
  var PIC = {
    '修行': 'bg:training_field', '依頼': 'bg:board', '始めたばかりの依頼': 'evc:work', '職業': 'bg:profession', '旅と通行証': 'bg:port', '市場': 'bg:market', 'トレード': 'evc:social',
    '勢力': 'ev:guild_shift', '懸賞金と手配書': 'ev:raid', '方針': 'evc:daily',
    '狩り': 'bg:hunt_forest', '大陸の主': 'ev:monster_horde', '騎士団の腕試し': 'fig:knight', '塔の争い': 'ev:guild_shift', '首都と領地': 'bg:travel', '戦争の様子': 'bg:war', '闘技大会': 'ev:tournament', '決闘': 'bg:duel',
    '作戦': 'bg:map_room', '装備と持ち物': 'evc:growth', '護衛': 'bg:hunt_road', '流派と技': 'bg:dojo_martial', '師匠と弟子': 'ev:master', '決闘の記録': 'ev:after_battle', '襲撃などの記録': 'ev:raid',
    '配偶者': 'bg:family_home', '子ども': 'ev:calm', 'アルバム': 'bg:family_tree', '相手募集中の掲示板': 'bg:board', '家族の設定': 'evc:daily',
    '保留中の選択': 'bg:coming_of_age', '留守のあいだ': 'bg:summary', '能力と技能': 'evc:growth', 'できごとの記録': 'bg:chronicle', '進化': 'ev:evolution', '称号': 'ev:rank_up',
    '世界情勢の地図': 'bg:map_room', '首都と領地の地図': 'bg:travel', '年代記': 'bg:chronicle', '税と物価': 'bg:tax', '戦争': 'bg:war'
  };
  function picKey(label, cont) { // DOM なし・テストあり
    if (Object.prototype.hasOwnProperty.call(PIC, label)) return PIC[label];
    if (/の塔$/.test(label)) return TILE_KEYS.indexOf('bg:tower_' + cont) >= 0 ? 'bg:tower_' + cont : 'bg:tower_necroa';
    if (/の人々$/.test(label)) return 'evc:social';
    return null;
  }
  // 札の絵の位置（%。箱の縦横の割合 aspect が分かっていれば、箱の大きさを測らなくてよい）
  function tileCss(key, aspect) {
    var n = TILE_KEYS.indexOf(key); if (n < 0) return null;
    var cw = 1, ch = CELL / aspect; if (ch > 1) { ch = 1; cw = aspect / CELL; }
    var x = n % COLS + (1 - cw) / 2, y = Math.floor(n / COLS) + (1 - ch) / 2, r = function (v) { return Math.round(v * 1000) / 1000; };
    return { size: r(COLS / cw * 100) + '% ' + r(ROWS / ch * 100) + '%', pos: r(x / (COLS - cw) * 100) + '% ' + r(y / (ROWS - ch) * 100) + '%' };
  }
  // ホームの舞台の丸いボタン：[見せる名前, 今の行の名前, 左右]
  var MENU = [['選択', '保留中の選択', 'l'], ['留守の間', '留守のあいだ', 'l'], ['進化', '進化', 'l'], ['称号', '称号', 'l'],
    ['能力', '能力と技能', 'r'], ['記録', 'できごとの記録', 'r'], ['世界地図', '世界情勢の地図', 'r'], ['領地', '首都と領地の地図', 'r'], ['戦争', '戦争', 'r']];
  var API = { TILE_KEYS: TILE_KEYS, PIC: PIC, MENU: MENU, picKey: picKey, tileCss: tileCss, COLS: COLS, ROWS: ROWS };
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; return; }

  var doc = root.document, P = root.SeptinentPrefs, KEY = 'septinent.sound';
  var RM = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function $(id) { return doc.getElementById(id); }
  function el(t, c, x) { var e = doc.createElement(t); if (c) e.className = c; if (x !== undefined && x !== null) e.textContent = x; return e; }
  function soundOn() { return !(P && P.get(KEY) === '0'); }

  /* ---- 音 ---- */
  var AC = root.AudioContext || root.webkitAudioContext, ac = null, nb = null;
  function audio() { if (!AC || !soundOn()) return null; try { if (!ac) ac = new AC(); if (ac.state !== 'running') ac.resume(); } catch (e) { return null; } return ac; }
  function env(g, at, peak, len) { g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(peak, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + len); }
  function paper(from, to, len, vol) { // 紙をこする・めくる音
    var a = audio(); if (!a) return;
    if (!nb) { nb = a.createBuffer(1, Math.ceil(a.sampleRate * 0.4), a.sampleRate); var d = nb.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    var t = a.currentTime, s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = nb; f.type = 'bandpass'; f.Q.value = 0.8; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len);
    env(g, t, vol, len); s.connect(f); f.connect(g); g.connect(a.destination); s.start(t); s.stop(t + len + 0.02);
  }
  function tone(f0, f1, at, len, vol) {
    var a = audio(); if (!a) return; var t = a.currentTime + at, o = a.createOscillator(), g = a.createGain();
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len); env(g, t, vol, len); o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + len + 0.02);
  }
  var SND = {
    tap: function () { paper(1800, 900, 0.05, 0.12); }, page: function () { paper(900, 3600, 0.22, 0.16); }, back: function () { paper(3200, 800, 0.18, 0.13); },
    ok: function () { tone(150, 55, 0, 0.18, 0.35); paper(700, 300, 0.1, 0.12); }, open: function () { [392, 587, 784].forEach(function (f, i) { tone(f, f, i * 0.15, 1.6, 0.13 - i * 0.025); }); }
  };
  function play(n) { try { SND[n](); } catch (e) { /* 音が出せない端末 */ } }
  doc.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!b || b.disabled || b.id === 'feel-title' || ev.detail === 0 && !ev.isTrusted) return; // 舞台のボタンが代わりに押した行では二度鳴らさない
    if (b.id === 'btn-back') play('back'); else if (b.classList.contains('pri') || b.classList.contains('feel-go')) play('ok');
    else if (b.classList.contains('tab') || b.classList.contains('feel-page') || b.querySelector('.chev')) play('page'); else play('tap');
  }, true);
  doc.addEventListener('contextmenu', function (ev) { if (!(ev.target.closest && ev.target.closest('input, textarea'))) ev.preventDefault(); });

  /* ---- 始まりの画面 ---- */
  var title = $('feel-title');
  if (title) title.addEventListener('click', function () {
    if (!title.classList.contains('ready')) return;
    play('open'); title.classList.add('out');
    setTimeout(function () { title.hidden = true; }, RM ? 0 : 620);
  });
  function view(v) { // app.js の render から。読み込みが終わったら「押してはじめる」に
    if (!title || title.hidden || v === 'loading') return;
    title.classList.add('ready');
    title.disabled = false;
    $('feel-start').textContent = '画面を押してはじめる';
  }

  /* ---- 切り替わりの幕 ---- */
  var wipe = null, lastKey = null;
  function curtain() {
    if (RM) return;
    if (!wipe) { wipe = el('div', 'feel-wipe'); wipe.setAttribute('aria-hidden', 'true'); $('root').appendChild(wipe); }
    wipe.classList.remove('go'); void wipe.offsetWidth; wipe.classList.add('go');
  }

  /* ---- 場所の絵の札 ---- */
  function labelOf(li) {
    var m = li.querySelector('.li-main'), s = m ? m.querySelector('span:not(.when):not(.mut)') : null;
    if (m) return s ? s.textContent : '';
    for (var i = 0; i < li.children.length; i++) if (li.children[i].tagName === 'SPAN') return li.children[i].textContent;
    return '';
  }
  function paint(box, key, aspect) {
    var c = tileCss(key, aspect); if (!c) return;
    box.classList.add('feel-art'); box.style.backgroundSize = c.size; box.style.backgroundPosition = c.pos;
  }
  function tiles(sc, cont) {
    var nth = 0;
    Array.prototype.forEach.call(sc.querySelectorAll('.grp:not(.steps)'), function (g) {
      var all = Array.prototype.slice.call(g.children), btns = all.filter(function (r) { return r.tagName === 'BUTTON' && r.classList.contains('li') && picKey(labelOf(r), cont); });
      if (!btns.length) return;
      var box = el('div', 'feel-grid'), small = nth > 0 && btns.length >= 3; nth++;
      if (small) box.classList.add('feel-small');
      btns.forEach(function (r, i) {
        var lb = labelOf(r), wide = !small && btns.length % 2 === 1 && i === 0, p = el('i', 'feel-pic');
        r.classList.add('feel-tile'); if (wide) r.classList.add('feel-wide'); else if (lb.length > (small ? 6 : 7)) r.classList.add('feel-long');
        p.setAttribute('aria-hidden', 'true'); paint(p, picKey(lb, cont), wide ? 2.5 : small ? 1 : 1.45);
        r.insertBefore(p, r.firstChild); r.style.setProperty('--fi', Math.min(i, 8)); box.appendChild(r);
      });
      g.parentNode.insertBefore(box, g.nextSibling); // 札にしない行（暦・金庫など）は、元の枠に残す
      if (btns.length === all.length) g.parentNode.removeChild(g);
    });
  }

  /* ---- 一枚の舞台のホーム ---- */
  var drawer = false;
  function clone(sel, cls) { var x = doc.querySelector('#view-home .stage ' + sel); return x && x.textContent && !x.hidden ? el('span', cls + (/warn|bad/.test(x.className) ? ' bad' : ''), x.textContent) : null; }
  function stageHome(sc, c) {
    var home = $('view-home'), old = $('feel-home'), on = c.ui.tab === 'home' && !c.ui.stack.length;
    if (old) old.parentNode.removeChild(old);
    var oldBar = $('feel-close'); if (oldBar) oldBar.parentNode.removeChild(oldBar);
    if (c.ui.tab !== 'home') drawer = false;
    home.classList.toggle('feel-stagehome', on);
    home.classList.toggle('feel-drawer', on && drawer);
    if (!on) return;
    if (drawer) {
      var cb = el('button', 'feel-close feel-page', '▼ 主人公の画面へ戻る'); cb.type = 'button'; cb.id = 'feel-close';
      cb.addEventListener('click', function () { drawer = false; stageHome(sc, c); }); home.insertBefore(cb, sc);
      return;
    }
    var rows = Array.prototype.slice.call(sc.querySelectorAll('button.li')), h = el('div', 'feel-home'); h.id = 'feel-home';
    function rowOf(lb) { return rows.filter(function (x) { return labelOf(x) === lb; })[0]; }
    h.appendChild(el('div', 'feel-bg'));
    // 主人公（年齢で3段階。進化したら進化の絵）
    var fig = el('div', 'feel-fig'); fig.setAttribute('aria-hidden', 'true'); h.appendChild(fig);
    if (c.sprite) { fig.style.backgroundImage = c.sprite.bg; fig.style.backgroundSize = '300% 200%'; fig.style.backgroundPosition = c.sprite.col * 50 + '% ' + c.sprite.row * 100 + '%'; }
    if (c.sprite && c.sprite.big && !(c.keys && c.keys.length)) { // 大きい絵（760×1140）が読めたら入れ替える。読めなければ小さい絵のまま
      var im = new Image();
      im.onload = function () { if (!fig.isConnected) return; fig.style.backgroundImage = 'url("' + c.sprite.big + '")'; fig.style.backgroundSize = '100% 100%'; fig.style.backgroundPosition = '0 0'; };
      im.src = c.sprite.big;
    }
    // 今いる大陸と情勢（12-20 の決まりを残す）
    var pl = el('button', 'feel-place feel-page'), wm = rowOf('世界情勢の地図'), l1 = el('span', 'feel-pl1'), l2 = el('span', 'feel-pl2'); pl.type = 'button';
    [clone('.region-name', 'feel-pn'), clone('.region-state', 'feel-ps')].forEach(function (x) { if (x) l1.appendChild(x); });
    [clone('#stage-when', ''), clone('.region-price', ''), clone('.region-event.on', 'feel-ev')].forEach(function (x) { if (x) l2.appendChild(x); });
    pl.appendChild(l1); pl.appendChild(l2); if (wm) pl.addEventListener('click', function () { wm.click(); }); else pl.disabled = true;
    h.appendChild(pl);
    var cols = { l: el('div', 'feel-col feel-l'), r: el('div', 'feel-col feel-r') };
    MENU.forEach(function (m) {
      var r = rowOf(m[1]), dm = m[1] === '首都と領地の地図' ? c.domains : null; if (!r && !dm) return; // 領地だけは行がなく、app.js の行き先を使う
      var b = el('button', 'feel-ring feel-page'), p = el('i', 'feel-ringpic'), pill = r ? r.querySelector('.pill') : null; b.type = 'button';
      paint(p, picKey(m[1], c.cont), 1); b.appendChild(p); b.appendChild(el('span', 'feel-ringt', m[0]));
      if (pill) { b.appendChild(el('span', 'feel-dot', /^\d+$/.test(pill.textContent) ? pill.textContent : '!')); b.setAttribute('aria-label', m[1] + '（' + pill.textContent + '）'); } else b.setAttribute('aria-label', m[1]);
      if (dm && dm.alert) b.appendChild(el('span', 'feel-dot', '!'));
      b.addEventListener('click', function () { if (r) r.click(); else dm.go(); }); cols[m[2]].appendChild(b);
    });
    h.appendChild(cols.l); h.appendChild(cols.r);
    var bot = el('div', 'feel-bottom'), st = sc.querySelector('.step > button.li');
    if (st) { // 次の一手のいちばん上の1つ。残りは引き出しに
      var sb = el('button', 'feel-step feel-page'), ms = st.querySelector('.mut'); sb.type = 'button';
      sb.appendChild(el('span', 'feel-stt', '次の一手')); sb.appendChild(el('b', null, labelOf(st))); if (ms) sb.appendChild(el('span', 'feel-str', ms.textContent));
      sb.addEventListener('click', function () { st.click(); }); bot.appendChild(sb); h.classList.add('has-step');
    }
    var go = el('button', 'feel-go', '修行する'); go.type = 'button'; go.addEventListener('click', function () { var x = doc.querySelector('.cta-main'); if (x) x.click(); }); bot.appendChild(go);
    var more = el('button', 'feel-more feel-page', '▲ 家族・金庫・税と物価'); more.type = 'button';
    more.addEventListener('click', function () { drawer = true; stageHome(sc, c); sc.scrollTop = 0; }); bot.appendChild(more);
    h.appendChild(bot);
    home.insertBefore(h, sc);
    if (c.keys && c.keys.length && c.art) c.art(fig, c.keys, { fy: 0 }); // 進化・希少種族の絵が読めたら入れ替える
  }

  // app.js の renderApp のあと。c = { ui, cont, sprite, keys, art }
  function after(c) {
    var sc = $('scroll'), isRoot = !c.ui.stack.length, key = c.ui.tab + '/' + c.ui.stack.map(function (x) { return x.page + ':' + x.arg; }).join('/');
    if (isRoot) tiles(sc, c.cont);
    stageHome(sc, c);
    Array.prototype.forEach.call(sc.querySelectorAll('.note'), function (n) { if (/^読み込み中/.test(n.textContent)) n.classList.add('feel-load'); });
    if (lastKey !== null && key !== lastKey) curtain();
    lastKey = key;
  }
  API.after = after; API.view = view; API.play = play; API.soundOn = soundOn;
  API.setSound = function (on) { if (P) P.set(KEY, on ? '1' : '0'); if (on) play('ok'); };
  root.SeptinentFeel = API;
})(typeof window !== 'undefined' ? window : globalThis);
