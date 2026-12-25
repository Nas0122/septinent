/*
 * セプティネント 横画面の2D（12-24 21:39 本人「やっぱり上から見た図」＝上から見た街を歩く。横からの版は build/ に残してある）
 * - 世界（街・人・地図）は Canvas で描く。中の画面は今の app.js のものを、右の「窓」に入れて使う。計算とサーバーの命令は変えない。
 * - 行き先は、今のタブの一覧（行動・戦い・家族・その他・ホーム）の行をそのまま場所に振り分ける。押すと今の行を押すだけ。
 *   知らない行（あとから増えた機能）は手帳の「ほか」に必ず出るので、抜けない。
 * - 場所を足すときは PLACES に1行（絵は同じ角度のもの）、行の行き先は ROWS に1行。
 * - まだできない行（class に off、または disabled）は、灰色で条件つきのまま下に並べる（12-24 21:43 本人「灰色でも出す」）。
 * - app.js とのつなぎは after(c) だけ。c は app.js の w2dCtx()。切り替えは prefs の septinent.view2d（'0' で今までの縦画面）。
 */
(function (root) {
  'use strict';
  // id, 名前, 絵（どれも斜め上から見た同じ角度）, 街の中の場所 [横, 縦]（絵の足元の真ん中）, 絵の幅。flat は上を歩ける広場
  var WW = 2000, WH = 960, PLACES = [
    { id: 'port', name: '港', pic: 'b_port', at: [262, 640], w: 236 },
    { id: 'market', name: '市場通り', pic: 'b_market', at: [500, 440], w: 226 },
    { id: 'board', name: '依頼の広場', pic: 'b_board', at: [770, 740], w: 230, flat: true },
    { id: 'job', name: '職業案内所', pic: 'b_job', at: [712, 292], w: 180 },
    { id: 'guild', name: 'ギルド会館', pic: 'b_guild', at: [948, 500], w: 218 },
    { id: 'library', name: '年代記の書庫', pic: 'b_library', at: [1120, 262], w: 196 },
    { id: 'home', name: 'わが家', pic: 'b_home', at: [1070, 850], w: 176 },
    { id: 'field', name: '修練場', pic: 'b_field', at: [1300, 620], w: 204 },
    { id: 'dojo', name: '武と魔の道場', pic: 'b_dojo', at: [1560, 470], w: 206 },
    { id: 'arena', name: '闘技場', pic: 'b_arena', at: [1528, 860], w: 232 },
    { id: 'road', name: '領地への街道', pic: 'b_road', at: [1838, 350], w: 206 },
    { id: 'forest', name: '狩りの森', pic: 'b_forest', at: [1826, 750], w: 240 },
    { id: 'tower', name: '塔', pic: 'b_tower', at: [1372, 330], w: 150 }];
  var ROADS = [['port', 'market'], ['market', 'board'], ['market', 'job'], ['job', 'guild'], ['board', 'guild'], ['board', 'home'], ['guild', 'library'], ['guild', 'field'], ['home', 'field'], ['field', 'dojo'], ['field', 'arena'], ['library', 'tower'], ['tower', 'dojo'], ['dojo', 'road'], ['home', 'arena'], ['arena', 'forest'], ['road', 'forest'], ['port', 'board']];
  // 大陸ごとの建物がある大陸（art/w2d/<大陸>/）と、歩く絵がある人（art/w2d/walk_<種族>_<性別>.webp、3列×4段）。足したらここに書く
  var SETS = { aldia: 1, silvan: 1, grant: 1, valka: 1, zarga: 1, necroa: 1, celest: 1 }, WALKS = {};
  ['human', 'beast', 'winged', 'demon', 'dwarf', 'elf', 'dragon'].forEach(function (r) { WALKS[r + '_m'] = WALKS[r + '_f'] = 1; });
  // 町の家なみ（飾り。入れない）
  var HOUSES = [[372, 262], [312, 416], [612, 585], [880, 300], [560, 830], [420, 880], [1130, 470], [1200, 700], [910, 905], [1262, 905], [1700, 590], [1480, 660], [1660, 300]];
  // 今の一覧の行の名前 → [場所, 目印の絵, ここでの呼び名]
  var ROWS = {
    '旅と通行証': ['port', 'profile'], '世界情勢の地図': ['port', 'strategy'], '護衛': ['port', 'records'],
    '市場': ['market', 'trade', '人の出品・自分の店'], 'トレード': ['market', 'trade'], '作る': ['market', 'records', '作る（工房）'], '競り': ['market', 'auction'],
    '依頼': ['board', 'request'], '始めたばかりの依頼': ['board', 'request'], '懸賞金と手配書': ['board', 'raid'], '相手募集中の掲示板': ['board', 'spouse'],
    '職業': ['job', 'profs'], '税と物価': ['job', 'policy'],
    'ギルド': ['guild', 'guild'], 'ギルドの治め方': ['guild', 'policy'], '勢力': ['guild', 'factions'], '戦争の様子': ['guild', 'war'], '戦争': ['guild', 'war'],
    '年代記': ['library', 'chronicle'], '世界の年代記': ['library', 'chronicle'], 'ランキング': ['library', 'ranking'], '称号': ['library', 'album'],
    '配偶者': ['home', 'spouse'], '子ども': ['home', 'kids'], 'アルバム': ['home', 'album'], '方針': ['home', 'policy', '留守の方針'], '家族の設定': ['home', 'settings'], '死後の設定': ['home', 'afterlife'],
    '修行': ['field', 'train'], '騎士団の腕試し': ['field', 'records'], '作戦': ['field', 'strategy'],
    '流派と技': ['dojo', 'schools'], '師匠と弟子': ['dojo', 'masters'], '進化': ['dojo', 'boss'],
    '決闘': ['arena', 'duel'], '闘技大会': ['arena', 'tournament'], '決闘の記録': ['arena', 'album'],
    '首都と領地': ['road', 'factions'], '襲撃などの記録': ['road', 'raid'],
    '狩り': ['forest', 'hunt'], '大陸の主': ['forest', 'boss'], '塔の争い': ['tower', 'factions'],
    '仕掛ける': ['board', 'npcs', 'ほかのプレイヤーへ・申し込み'], '志（得意）': ['home', 'strategy', '志を変える'], '団': ['guild', 'masters'],
    '志ごとの修行・依頼': ['field', 'train'], '別の大陸へ行く': ['port', 'profile'], '物を作る': ['market', 'records'], '装備を作る': ['market', 'records', '物を作る'], '市場に店を出す': ['market', 'market'],
    '襲撃': ['road', 'raid'], '護衛を引き受ける': ['road', 'records'], '弟子をとる': ['dojo', 'masters'], '結婚': ['home', 'spouse'], '子孫に移る': ['home', 'kids'],
    '団の財布とチャット': ['guild', 'trade'], '団の名前と旗を変える・人を誘う': ['guild', 'settings'],
    '能力と技能': ['note', 'schools'], 'できごとの記録': ['note', 'records'], '保留中の選択': ['note', 'request'], '留守のあいだ': ['note', 'policy'], '装備と持ち物': ['bag', 'profs']
  };
  function placeOf(label) { // DOM なし・テストあり
    if (Object.prototype.hasOwnProperty.call(ROWS, label)) return { place: ROWS[label][0], icon: ROWS[label][1], name: ROWS[label][2] || label };
    if (/の塔$/.test(label)) return { place: 'tower', icon: 'tower', name: label + 'に登る' };
    if (/の人々に?$/.test(label)) return { place: 'board', icon: 'npcs', name: label.replace(/に$/, '') };
    return { place: 'note', icon: 'settings', name: label, other: true };
  }
  // 年代記は2つの一覧にあるので1つにする
  var SAME = { '世界の年代記': '年代記', '戦争': '戦争の様子', '装備を作る': '物を作る' };
  function sortRows(rows) {
    var by = { note: [], bag: [] }, seen = {}; PLACES.forEach(function (p) { by[p.id] = []; });
    rows.forEach(function (r) { var k = SAME[r.label] || r.label.replace(/の人々に$/, 'の人々'); if (seen[k]) { if (r.pill && !seen[k].pill) seen[k].pill = r.pill; return; } var p = placeOf(r.label), x = { label: r.label, name: p.name, icon: p.icon, value: r.value, pill: r.pill, click: r.click, other: !!p.other, danger: r.danger, off: !!r.off, why: r.why || '' }; seen[k] = x; by[p.place].push(x); });
    return by;
  }
  // 仕掛ける場所（サーバーの6つ）→ 街のどこで出すか（★仮）。それぞれの仕掛けの目印の絵も、今ある絵を使う（★仮）
  var DEAL_AT = { board: 'town', market: 'market', job: 'shop', guild: 'manor', road: 'road', dojo: 'dojo' };
  var DEAL_IC = { gift: 'trade', spend: 'npcs', ask: 'request', hire: 'profs', learn: 'masters', trick: 'strategy', steal: 'raid', duel: 'records', recruit: 'factions', amends: 'spouse', rumor: 'notify', busk: 'market', sneak: 'raid', ambush: 'hunt', dojo: 'schools', festival: 'board' };
  // 画面の大きさ：いつも横長。縦に持っているときは90度回す
  function fitOf(iw, ih) {
    var rot = ih > iw, lw = rot ? ih : iw, lh = rot ? iw : ih, r = Math.max(1.55, Math.min(2.3, lw / lh)), S = Math.min(lh / 390, lw / (390 * r)), W = Math.round(390 * r);
    return { rot: rot, S: S, W: W, ox: rot ? (iw + 390 * S) / 2 : (iw - W * S) / 2, oy: rot ? (ih - W * S) / 2 : (ih - 390 * S) / 2 };
  }
  function localOf(f, x, y) { return f.rot ? { x: (y - f.oy) / f.S, y: (f.ox - x) / f.S } : { x: (x - f.ox) / f.S, y: (y - f.oy) / f.S }; }
  // 持ち物の並べ方・しぼり方（DOM なし）
  var SORTS = [['q', '品質が高い順'], ['v', '安い順'], ['k', '種類ごと']], KINDS = [['all', '装備'], ['weapon', '武器'], ['armor', '防具'], ['accessory', '装飾品'], ['catalyst', '触媒'], ['mat', '素材']];
  function sortItems(list, how) {
    var v = function (x) { return x.price !== null && x.price !== undefined ? x.price : x.sellValue || 0; }, o = ['weapon', 'armor', 'accessory', 'catalyst'];
    return list.slice().sort(function (a, b) { return (b.worn ? 1 : 0) - (a.worn ? 1 : 0) || (how === 'v' ? v(a) - v(b) : how === 'k' ? o.indexOf(a.slot) - o.indexOf(b.slot) || (b.quality || 0) - (a.quality || 0) : (b.quality || 0) - (a.quality || 0) || v(b) - v(a)); });
  }
  // 歩く絵のどのこまか：段は 手前・左・右・奥、列は 左足・そろえ・右足・そろえ のくり返し
  function walkRow(vx, vy, now) { var ax = Math.abs(vx), ay = Math.abs(vy); return ax + ay < 1 ? now : ax >= ay * .9 ? (vx < 0 ? 1 : 2) : vy < 0 ? 3 : 0; }
  function walkCol(d) { return [0, 1, 2, 1][Math.floor(d) % 4]; }
  // できることが上、まだできないことが下（順番はそのまま）
  function offLast(L) { return L.filter(function (x) { return !x.off; }).concat(L.filter(function (x) { return x.off; })); }
  function lowPicks(list, max, locks) { return list.filter(function (x) { return !x.worn && !locks[x.uid] && (x.quality || 0) <= max; }).map(function (x) { return x.uid; }); }
  var FULL = { gear: 1, shop: 1, worldMap: 1, domains: 1, domain: 1, album: 1, craft: 1, abilities: 1 }; // 窓を広く使う画面
  var API = { DEAL_AT: DEAL_AT, DEAL_IC: DEAL_IC, PLACES: PLACES, HOUSES: HOUSES, SETS: SETS, WALKS: WALKS, walkRow: walkRow, walkCol: walkCol, WW: WW, WH: WH, offLast: offLast, ROWS: ROWS, ROADS: ROADS, placeOf: placeOf, sortRows: sortRows, fitOf: fitOf, localOf: localOf, sortItems: sortItems, lowPicks: lowPicks, FULL: FULL };
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; return; }

  var doc = root.document, P = root.SeptinentPrefs, KEY = 'septinent.view2d', H = 390;
  function $(id) { return doc.getElementById(id); }
  function el(t, c, x) { var e = doc.createElement(t); if (c) e.className = c; if (x !== undefined && x !== null) e.textContent = x; return e; }
  function btn(c, x, f) { var b = el('button', c, x); b.type = 'button'; if (f) b.addEventListener('click', f); return b; }
  function load(k, d) { try { var v = JSON.parse(root.localStorage.getItem(k)); return v && typeof v === 'object' ? v : d; } catch (e) { return d; } }
  function save(k, v) { try { root.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 残せなくても、開いているあいだは覚えている */ } }
  var RM = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function on() { return !(P && P.get(KEY) === '0'); }
  API.on = on;
  API.set = function (v) { if (P) P.set(KEY, v ? '1' : '0'); root.location.reload(); };
  if (!on()) { root.SeptinentW2D = API; return; }

  var R = $('root'), box = null, cv = null, ctx = null, F = { S: 1, W: 844 }, W = 844, K = 2, IL = 12, IR = 12, C = null; // C は app.js のつなぎ
  var IM = {}, baked = {}, street = null, streetFor = null, cont = 'aldia', rows = null, panel = null, list = false, near = null, now = 0;
  var A = { x: 0, y: 0, face: 1, t: 0, go: null, v: 0, d: 0, row: 0 }, dir = { x: 0, y: 0 }, raf = 0, rest = 0, last = 0, idle = 0, people = [], npcAsked = {}, saidAt = 0;
  R.classList.add('w2d');

  /* ---- 土台 ---- */
  box = el('div', 'w2d-world'); box.id = 'w2d'; box.hidden = true; cv = el('canvas', 'w2d-cv'); cv.id = 'w2d-cv'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', '街'); box.appendChild(cv);
  var probe = el('i', 'w2d-probe'); R.appendChild(probe);
  R.insertBefore(box, R.firstChild); ctx = cv.getContext('2d');
  function fit() {
    F = fitOf(root.innerWidth, root.innerHeight); W = F.W;
    R.style.width = W + 'px'; R.style.transform = 'translate(' + F.ox + 'px,' + F.oy + 'px)' + (F.rot ? ' rotate(90deg)' : '') + ' scale(' + F.S + ')'; R.classList.toggle('w2d-rot', F.rot);
    var q = root.getComputedStyle(probe); IL = parseFloat(q.paddingLeft) || 12; IR = parseFloat(q.paddingRight) || 12;
    var fr = W - IL - IR; R.classList.toggle('w2d-nar', fr < 814); R.classList.toggle('w2d-nar2', fr < 640);
    K = Math.min(3, F.S * Math.min(root.devicePixelRatio || 1, 3)); cv.width = Math.round(W * K); cv.height = Math.round(H * K); cv.style.width = W + 'px'; baked = {}; tiles = {}; flat = {}; SP = {}; A.cam = undefined; wake();
  }
  root.addEventListener('resize', fit);
  function im(n) { if (!n) return null; var i = IM[n]; if (!i) { i = IM[n] = new Image(); i.onload = function () { i.ok = true; wake(); }; i.src = n.indexOf('/') < 0 ? 'art/w2d/' + n + '.webp' : n; } return i.ok ? i : null; }
  function nameOf(p) { return p.id === 'tower' && C && C.towerName ? C.towerName : p.name; }

  /* ---- 街（上から見た地図）。建物・家・木・人を、足元の線（y）の順に重ねて描く ---- */
  var RO = {}, SP = {}, tiles = {}, tileKey = '', flat = {}, CW = 422;
  function rndOf(s) { return function () { return (s = (s * 16807) % 2147483647) / 2147483647; }; }
  function picName(o) { return SETS[cont] ? 'art/w2d/' + cont + '/' + (o.two || o.pic.slice(2)) + '.webp' : o.pic; }
  function picOf(o) { return im(picName(o)); }
  function sizeOf(o) { var i = picOf(o); return i ? { w: o.w, h: o.w * i.height / i.width } : null; }
  function body(o) { return { x: o.x, y: o.y - o.w * .2, rx: o.w * (o.thin || .4), ry: o.w * (o.thin ? .06 : .16) }; } // ぶつかる足元（広場は看板だけ）
  function door(o) { return { x: o.x - o.w * .16, y: o.y + 12 }; }
  function layout() {
    if (street) return street; var L = PLACES.map(function (p) { return { p: p, pic: p.pic, x: p.at[0], y: p.at[1], w: p.w, thin: p.flat ? .17 : 0 }; });
    HOUSES.forEach(function (h, k) { L.push({ pic: 'b_houses', two: k % 2 ? 'houses2' : null, x: h[0], y: h[1], w: 172, flip: k % 4 > 1 }); });
    var r = rndOf(23), T = [], k = 0, far = function (x, y) { return L.every(function (o) { return Math.hypot(o.x - x, (o.y - o.w * .2 - y) * 1.3) > o.w * .5 + 62 && !(o.p && Math.abs(door(o).x - x) < 105 && y > o.y && y < o.y + 150); }) && roadDist(x, y) > 62; };
    while (T.length < 74 && k++ < 1600) { var edge = r() < .5, x = edge && r() < .5 ? 220 + r() * 1960 : 230 + r() * 1900, y = edge ? (r() < .5 ? r() * 90 : WH + 20 + r() * 90) : 80 + r() * (WH - 60); if (k > 700) x = WW + 30 + r() * 520; if (far(x, y) && T.every(function (t) { return Math.hypot(t.x - x, (t.y - y) * 1.5) > 88; })) T.push({ pic: 'b_trees', x: x, y: y, w: 96 + r() * 34, flip: r() < .5, tree: true }); }
    street = { list: L, trees: T, all: L.concat(T).sort(function (a, b) { return a.y - b.y; }) }; if (!A.x) { var h = door(at('home')); A.x = h.x; A.y = h.y; } return street;
  }
  function at(id) { return layout().list.filter(function (s) { return s.p && s.p.id === id; })[0]; }
  function curve(e) { var p = door(at(e[0])), q = door(at(e[1])); return { p: p, q: q, c: { x: (p.x + q.x) / 2 + (q.y - p.y) * .16, y: (p.y + q.y) / 2 - (q.x - p.x) * .07 } }; }
  function roadPts() { if (!RO.pts) { RO.pts = []; ROADS.forEach(function (e) { var p = pl(e[0]).at, q = pl(e[1]).at, dx = -pl(e[0]).w * .16, ex = -pl(e[1]).w * .16, a = [p[0] + dx, p[1] + 12], b = [q[0] + ex, q[1] + 12], c = [(a[0] + b[0]) / 2 + (b[1] - a[1]) * .16, (a[1] + b[1]) / 2 - (b[0] - a[0]) * .07]; for (var t = 0; t <= 1; t += .05) RO.pts.push([(1 - t) * (1 - t) * a[0] + 2 * t * (1 - t) * c[0] + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * t * (1 - t) * c[1] + t * t * b[1]]); }); } return RO.pts; }
  function roadDist(x, y) { return roadPts().reduce(function (m, p) { return Math.min(m, Math.hypot(p[0] - x, p[1] - y)); }, 1e9); }
  // 街の人：今いる大陸の名のある人（サーバーの一覧）。建物の前に立つ [場所, 横, 縦]
  var SPOT = [['market', 96, 34], ['board', 70, 26], ['guild', -150, 18], ['guild', 92, 44], ['library', 70, 42], ['field', -138, 26], ['dojo', 60, 44], ['arena', -150, 10], ['road', -118, 36], ['port', 96, 30]];
  function personP(i) { var s = SPOT[i], p = pl(s[0]).at; return { x: p[0] + s[1], y: p[1] + s[2] }; }
  function paper(c, x0, y0, x1, y1) { var p = im('paper'), x, y; c.fillStyle = '#e9dcc4'; c.fillRect(x0, y0, x1 - x0, y1 - y0); if (!p) return; c.globalAlpha = .75; for (y = Math.floor(y0 / 512); y * 512 < y1; y++) for (x = Math.floor(x0 / 512); x * 512 < x1; x++) { var fx = x & 1, fy = y & 1; c.save(); c.translate((x + fx) * 512, (y + fy) * 512); c.scale(fx ? -1 : 1, fy ? -1 : 1); c.drawImage(p, 0, 0, 512, 512); c.restore(); } c.globalAlpha = 1; }
  function ribbon(c, x, y, t, s) { var r = im('ui_tag'); c.font = '800 ' + s + 'px "Hiragino Mincho ProN","Yu Mincho",serif'; var w = Math.max(c.measureText(t).width + s * 4.2, s * 6), h = s * 2.5; if (r) c.drawImage(r, x - w / 2, y - h * .5, w, h); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 3; c.strokeStyle = 'rgba(70,14,26,.75)'; c.strokeText(t, x, y); c.fillStyle = '#fff4e2'; c.fillText(t, x, y); }
  function seal(c, x, y, t) { c.fillStyle = '#c43a54'; c.strokeStyle = '#fff4e2'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, 10, 0, 7); c.fill(); c.stroke(); c.fillStyle = '#fff'; c.font = '700 12px "Hiragino Sans",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, x, y + .5); }
  function canvasOf(w, h) { var o = doc.createElement('canvas'); o.width = Math.max(1, Math.round(w * K)); o.height = Math.max(1, Math.round(h * K)); return o; }
  // 大きい絵を毎回縮めると粗く重いので、使う大きさに一度だけ縮めて持っておく
  function shrink(key, i, sx, sy, sw, sh, w, h) {
    if (SP[key]) return SP[key]; var a = i, x = sx, y = sy, cw = sw, ch = sh, tw = w * K, o, c;
    while (cw > tw * 2) { o = doc.createElement('canvas'); o.width = Math.round(cw / 2); o.height = Math.round(ch / 2); c = o.getContext('2d'); c.drawImage(a, x, y, cw, ch, 0, 0, o.width, o.height); a = o; x = 0; y = 0; cw = o.width; ch = o.height; }
    o = canvasOf(w, h); c = o.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(a, x, y, cw, ch, 0, 0, o.width, o.height); return SP[key] = o;
  }
  function build1(c, o, x, y) { var i = picOf(o), z = i && sizeOf(o); if (!i) return; var s = shrink(picName(o) + '/' + Math.round(o.w / 8), i, 0, 0, i.width, i.height, Math.round(o.w / 8) * 8, Math.round(o.w / 8) * 8 * i.height / i.width); if (o.flip) { c.save(); c.translate(x, y); c.scale(-1, 1); c.drawImage(s, -z.w / 2, -z.h, z.w, z.h); c.restore(); } else c.drawImage(s, x - z.w / 2, y - z.h, z.w, z.h); }
  function doll(c, d, x, y, h, face, t, walk) { // 歩く絵がないので、立ち絵の揺れと傾きで歩かせる
    if (!d || !d.i) return; var w = h * d.w / d.h, b = walk && !RM ? Math.abs(Math.sin(t * 9)) * h * .05 : 0, a = walk && !RM ? Math.sin(t * 9) * .06 : 0, br = !walk && !RM ? 1 + Math.sin(now * 1.7 + x * .01) * .006 : 1, s = shrink(d.k + '/' + h, d.i, d.x, d.y, d.w, d.h, w, h);
    c.save(); c.translate(x, y); c.fillStyle = 'rgba(40,26,20,.34)'; c.beginPath(); c.ellipse(0, -1, h * .2, h * .06, 0, 0, 7); c.fill(); c.translate(0, -b); c.rotate(a); c.scale(face, br); c.drawImage(s, -w / 2, -h, w, h); c.restore();
  }
  var TALL = { dwarf: 68, elf: 84, winged: 86, dragon: 86 }; // 歩く絵の背の高さ（種族ごと。翼と角のぶんも入る）
  function walkPic() { return C && C.heroWalk && WALKS[C.heroWalk] && !(C.heroArt && C.heroArt()) ? im('art/w2d/walk_' + C.heroWalk + '.webp') : null; }
  function walker(c, i, x, y, h) { // 歩く絵：進んだ道のりでこまを替える
    var w = i.width / 3, ch = i.height / 4, col = A.v ? walkCol(A.d) : 1, bob = A.v && col !== 1 && !RM ? 1.5 : 0, hh = h * ch / (ch - 12), ww = hh * w / ch, s = shrink('walk' + C.heroWalk + A.row + '_' + col, i, col * w, A.row * ch, w, ch, ww, hh);
    c.fillStyle = 'rgba(40,26,20,.34)'; c.beginPath(); c.ellipse(x, y - 1, h * .2, h * .06, 0, 0, 7); c.fill(); c.drawImage(s, x - ww / 2, y - hh * (ch - 6) / ch + bob, ww, hh);
  }
  function heroPic() { // 進化・希少種族の絵が読めたらそれ、なければ年齢ごとの大きい絵
    var k = C && C.heroArt ? C.heroArt() : null; if (k) { var p = im(k.file); if (p) return { k: k.file + k.x + '_' + k.y, i: p, x: k.x, y: k.y, w: k.w, h: k.h }; }
    var b = C && C.heroBig ? im(C.heroBig) : null; return b ? { k: C.heroBig, i: b, x: 0, y: 0, w: b.width, h: b.height } : null;
  }
  function npcPic(slot) { var i = im('npc_' + cont), n = +String(slot).split('_')[1]; return i && n >= 0 && n < 10 ? { k: 'npc' + cont + n, i: i, x: n * 240, y: 0, w: 240, h: 360 } : null; }
  function bubble(c, x, y, t) { c.font = '700 13px "Hiragino Sans","Yu Gothic UI",sans-serif'; var w = c.measureText(t).width + 20; c.fillStyle = '#8f2138'; c.beginPath(); if (c.roundRect) c.roundRect(x - w / 2, y - 24, w, 24, 4); else c.rect(x - w / 2, y - 24, w, 24); c.fill(); c.beginPath(); c.moveTo(x - 5, y - 1); c.lineTo(x + 5, y - 1); c.lineTo(x, y + 6); c.fill(); c.fillStyle = '#fff4e2'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, x, y - 12); }
  var PET = []; for (var pi = 0; pi < 12; pi++) PET.push({ x: pi * 77 % 844, y: pi * 131 % 390, s: 3 + pi % 3, v: 9 + pi % 5 * 4 });
  // 地面（紙・草・海・道・石だたみ）。大陸ごとに草の色を変える
  var TINT = { aldia: ['#c8d3a4', '#dccf9e', '#b8c99a', '#e2cf9f'], silvan: ['#a9c7ae', '#bcd0a6', '#9cc0b0', '#cbd3a6'], grant: ['#cdbf97', '#d8c39a', '#b9b58f', '#c9ab83'], zarga: ['#d9d3a0', '#c9d6ae', '#e4d59c', '#bfcfae'], valka: ['#d9ad90', '#cfb591', '#c99a84', '#dcc29a'], necroa: ['#b5abbb', '#a8adae', '#bfb0a8', '#9ea39d'], celest: ['#bcc3cf', '#c9cbb8', '#adbac8', '#d2caae'] };
  function wash(c, x, y, rx, ry, col, al) { c.save(); c.translate(x, y); c.scale(1, ry / rx); var g = c.createRadialGradient(0, 0, 0, 0, 0, rx); g.addColorStop(0, col); g.addColorStop(.35, col); g.addColorStop(1, 'rgba(255,255,255,0)'); c.globalAlpha = al; c.fillStyle = g; c.beginPath(); c.arc(0, 0, rx, 0, 7); c.fill(); c.restore(); }
  function coast(y) { return 172 + Math.sin(y / 88) * 20 + Math.sin(y / 37 + 1) * 7; }
  function deco() { // 草むら・小石・花の置き場（毎回同じ）
    if (RO.deco) return RO.deco; var r = rndOf(7), w = [], g = [], i, x, y; for (i = 0; i < 250; i++) w.push([r() * (WW + 900) - 100, r() * (WH + 300) - 150, 70 + r() * 150, .5 + r() * .25, Math.floor(r() * 4)]);
    for (i = 0; i < 620; i++) { x = 210 + r() * (WW + 420); y = r() * (WH + 220) - 100; if (roadDist(x, y) > 34) g.push([x, y, Math.floor(r() * 5), r()]); } return RO.deco = { w: w, g: g };
  }
  // 地面の絵（草と石畳）を、すきまなく敷く。大陸ごとの色は上から重ねる
  // 大陸の地面の色 [全体に掛ける色, 濃さ, 草の上だけに重ねる色, 濃さ]。火は灰と土、風は砂、闇はくすんだ紫
  var TONE = { silvan: ['#9fd0c2', .45], grant: ['#d9b98c', .6], zarga: ['#f6e6c4', .5, '#d9bd98', .78], valka: ['#cf9c86', .5, '#4d3a33', .5], necroa: ['#aaa2be', .6, '#524662', .55], celest: ['#a9bbd8', .5, '#6d8098', .25] };
  function grassOk() { return im('ground_grass') && im('ground_road') && im('ground_sea') && im('ground_sand'); }
  function texture(c, n, size, draw, flat) { // draw(c,倍率) の形で塗る。模様は世界の (0,0) から並べる
    var i = im(n), t = shrink('tex/' + n + size + '/' + K.toFixed(3), i, 0, 0, i.width, i.height, size, size * (flat || 1)); c.save(); draw(1); c.scale(1 / K, 1 / K); c.fillStyle = c.strokeStyle = c.createPattern(t, 'repeat'); draw(0); c.restore();
  }
  function roadMask(x0, y0, x1, y1) { // 道の形。ふちはでこぼこで、だんだん薄くなる
    var o = canvasOf(x1 - x0, y1 - y0), c = o.getContext('2d'), r = rndOf(41); c.scale(K, K); c.translate(-x0, -y0); c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = c.fillStyle = '#000';
    [[46, .16], [42, .3], [38, .5], [34, 1]].forEach(function (w) { c.globalAlpha = w[1]; c.lineWidth = w[0]; ROADS.forEach(function (e) { var q = curve(e); c.beginPath(); c.moveTo(q.p.x, q.p.y); c.quadraticCurveTo(q.c.x, q.c.y, q.q.x, q.q.y); c.stroke(); }); });
    ROADS.forEach(function (e) { var q = curve(e), n = Math.round(Math.hypot(q.q.x - q.p.x, q.q.y - q.p.y) / 11), k; for (k = 0; k <= n; k++) { var t = k / n, u = 1 - t, x = u * u * q.p.x + 2 * u * t * q.c.x + t * t * q.q.x, y = u * u * q.p.y + 2 * u * t * q.c.y + t * t * q.q.y, dx = 2 * u * (q.c.x - q.p.x) + 2 * t * (q.q.x - q.c.x), dy = 2 * u * (q.c.y - q.p.y) + 2 * t * (q.q.y - q.c.y), l = Math.hypot(dx, dy) || 1, sd = r() < .5 ? 1 : -1, d = 15 + r() * 8, a = r(), b = r(), z = 5 + r() * 6; x += -dy / l * d * sd; y += dx / l * d * sd; if (x < x0 - 20 || x > x1 + 20 || y < y0 - 20 || y > y1 + 20) continue; c.globalAlpha = .55 + a * .4; c.beginPath(); c.ellipse(x, y, z * 1.25, z * .8, b * 3, 0, 7); c.fill(); } });
    layout().list.forEach(function (o) { if (!o.p || o.p.id === 'port' || o.p.id === 'forest') return; var b = body(o), k; for (k = 0; k < 4; k++) { c.globalAlpha = [.2, .35, .6, 1][k]; c.beginPath(); c.ellipse(o.x - o.w * .06, b.y + o.w * .04, o.w * (.56 - k * .03), o.w * (.27 - k * .02), 0, 0, 7); c.fill(); } });
    return o;
  }
  function shades(c, x0, y0, x1, y1) { // 建物と木の影（光は左上から）
    layout().all.forEach(function (o) { var w = o.w * (o.tree ? .62 : .66), x = o.x + o.w * .13, y = o.y - o.w * (o.tree ? .08 : .13); if (o.thin) return; if (x + w < x0 || x - w > x1 || y + w < y0 || y - w > y1) return; wash(c, x, y, w, w * .4, 'rgba(28,34,44,.95)', o.tree ? .34 : .42); });
  }
  function richGround(c, x0, y0, x1, y1) {
    var tn = TONE[cont], D = deco(), w = x1 - x0, h = y1 - y0; c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    texture(c, 'ground_grass', 420, function (pre) { if (!pre) c.fillRect(x0 * K, y0 * K, w * K, h * K); });
    c.fillStyle = 'rgba(150,164,104,.38)'; c.fillRect(x0, y0, w, h); // 細かい草がうるさくならないよう、平らな緑を重ねる
    c.globalCompositeOperation = 'multiply'; D.w.forEach(function (q, k) { if (k % 2 || q[0] + q[2] < x0 || q[0] - q[2] > x1 || q[1] + q[2] < y0 || q[1] - q[2] > y1) return; wash(c, q[0], q[1], q[2] * 1.3, q[2] * q[3] * 1.3, q[4] % 2 ? '#b9c48a' : '#8fa888', .32); }); // 広い所が同じ色に見えないよう、ゆるい濃淡
    c.globalCompositeOperation = 'source-over'; D.w.forEach(function (q, k) { if (k % 5 || q[0] + q[2] < x0 || q[0] - q[2] > x1 || q[1] + q[2] < y0 || q[1] - q[2] > y1) return; wash(c, q[0], q[1], q[2], q[2] * q[3], '#f3e6a8', .16); });
    if (tn && tn[2]) { c.fillStyle = tn[2]; c.globalAlpha = tn[3]; c.fillRect(x0, y0, w, h); c.globalAlpha = 1; }
    var m = roadMask(x0, y0, x1, y1), sh = canvasOf(w, h), st = canvasOf(w, h), a = sh.getContext('2d'), b = st.getContext('2d');
    a.drawImage(m, 0, 0); a.globalCompositeOperation = 'source-in'; a.fillStyle = 'rgba(52,44,30,.5)'; a.fillRect(0, 0, sh.width, sh.height); c.drawImage(sh, x0 + 1.5, y0 + 2.5, w, h); // 道のふちの影
    b.drawImage(m, 0, 0); b.globalCompositeOperation = 'source-in'; b.scale(K, K); b.translate(-x0, -y0); texture(b, 'ground_road', 116, function (pre) { if (!pre) b.fillRect(x0 * K, y0 * K, w * K, h * K); }, .72); b.globalCompositeOperation = 'source-atop'; b.fillStyle = 'rgba(214,190,142,.26)'; b.fillRect(x0, y0, w, h); c.drawImage(st, x0, y0, w, h); // 建物の足元の石に色をそろえる
    if (tn) { c.globalCompositeOperation = 'multiply'; c.fillStyle = tn[0]; c.globalAlpha = tn[1]; c.fillRect(x0, y0, w, h); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; }
  }
  function ground(c, x0, y0, x1, y1) { // 世界の (x0,y0)-(x1,y1) を描く。c はもう世界の座標にそろえてある
    var D = deco(), tn = TINT[cont] || TINT.aldia, y, i, rich = grassOk(); if (rich) richGround(c, x0, y0, x1, y1); else {
    c.globalCompositeOperation = 'multiply'; c.fillStyle = tn[0]; c.globalAlpha = .55; c.fillRect(x0, y0, x1 - x0, y1 - y0); c.globalAlpha = 1;
    D.w.forEach(function (w) { if (w[0] + w[2] > x0 && w[0] - w[2] < x1 && w[1] + w[2] > y0 && w[1] - w[2] < y1) wash(c, w[0], w[1], w[2], w[2] * w[3], tn[w[4]], .5); });
    }
    if (rich && x0 < 260) { // 海と砂浜（絵）
      var lineAt = function (d) { for (y = y0 - 20; y <= y1 + 20; y += 8) c.lineTo(coast(y) + d + Math.sin(y / 23 + d) * 3, y); }, area = function (d) { c.beginPath(); c.moveTo(-700, y0 - 20); lineAt(d); c.lineTo(-700, y1 + 20); c.closePath(); };
      var fillTex = function (d, n, size) { c.save(); area(d); c.clip(); texture(c, n, size, function (pre) { if (!pre) c.fillRect((x0 - 5) * K, (y0 - 5) * K, (x1 - x0 + 10) * K, (y1 - y0 + 10) * K); }); c.restore(); };
      [[44, .2], [40, .35], [36, .6]].forEach(function (v) { area(v[0]); c.fillStyle = 'rgba(214,190,140,' + v[1] + ')'; c.fill(); }); fillTex(33, 'ground_sand', 300);
      area(12); c.fillStyle = 'rgba(120,92,58,.28)'; c.fill(); area(7); c.fillStyle = 'rgba(96,74,50,.22)'; c.fill(); fillTex(0, 'ground_sea', 340);
      [[0, .5], [-14, .3], [-30, .16]].forEach(function (v, k) { area(v[0]); c.fillStyle = k ? 'rgba(20,60,84,.13)' : 'rgba(150,214,208,.30)'; c.fill(); }); area(-70); c.fillStyle = 'rgba(12,40,66,.22)'; c.fill();
      [[0, 4, .9], [-9, 2.2, .6], [-22, 1.4, .4]].forEach(function (v) { c.strokeStyle = 'rgba(250,252,246,' + v[2] + ')'; c.lineWidth = v[1]; c.beginPath(); lineAt(v[0]); c.stroke(); });
    } else if (x0 < 260) { // 海
      var path = function (d) { c.beginPath(); c.moveTo(-600, y0 - 20); for (y = y0 - 20; y <= y1 + 20; y += 8) c.lineTo(coast(y) + d, y); c.lineTo(-600, y1 + 20); c.closePath(); };
      c.globalCompositeOperation = 'source-over'; path(26); c.fillStyle = '#e6d6ae'; c.fill(); path(0); c.fillStyle = '#a7c3c8'; c.fill(); path(-46); c.fillStyle = 'rgba(94,136,156,.45)'; c.fill(); path(-96); c.fillStyle = 'rgba(62,104,130,.4)'; c.fill();
      c.strokeStyle = 'rgba(255,250,238,.85)'; c.lineWidth = 2; [-6, -20].forEach(function (d) { c.beginPath(); for (y = y0 - 20; y <= y1 + 20; y += 8) c.lineTo(coast(y + d) + d, y); c.stroke(); }); c.strokeStyle = 'rgba(70,52,42,.55)'; c.lineWidth = 1.2; c.beginPath(); for (y = y0 - 20; y <= y1 + 20; y += 8) c.lineTo(coast(y), y); c.stroke();
      c.strokeStyle = 'rgba(240,246,244,.5)'; c.lineWidth = 1.4; for (i = 0; i < 40; i++) { var wx = (i * 97) % 150 - 80, wy = i * 41 - 120; c.beginPath(); c.moveTo(wx, wy); c.quadraticCurveTo(wx + 8, wy - 5, wx + 16, wy); c.quadraticCurveTo(wx + 24, wy + 5, wx + 32, wy); c.stroke(); }
    }
    c.globalCompositeOperation = 'source-over'; c.lineCap = 'round'; if (rich) { shades(c, x0, y0, x1, y1); return; }
    var road = function (w, col) { c.strokeStyle = col; c.lineWidth = w; ROADS.forEach(function (e) { var q = curve(e); c.beginPath(); c.moveTo(q.p.x, q.p.y); c.quadraticCurveTo(q.c.x, q.c.y, q.q.x, q.q.y); c.stroke(); }); };
    road(50, 'rgba(112,82,56,.35)'); road(46, '#d9c39a'); road(36, '#e6d5ae'); c.save(); [-7, 7].forEach(function (d) { c.translate(d * .3, d); road(3, 'rgba(150,112,74,.16)'); c.translate(-d * .3, -d); }); c.restore();
    layout().list.forEach(function (o) { if (!o.p) return; var b = body(o), rx = o.w * .6, ry = o.w * .3; if (o.x + rx < x0 || o.x - rx > x1 || o.y + 40 < y0 || o.y - o.w > y1) return; wash(c, o.x, b.y + 6, rx, ry, '#d9c39a', .95); });
    D.g.forEach(function (g) { var x = g[0], y = g[1], k; if (x < x0 - 10 || x > x1 + 10 || y < y0 - 10 || y > y1 + 14 || x < coast(y) + 32) return;
      if (g[2] < 3) { c.strokeStyle = ['rgba(86,102,62,.7)', 'rgba(104,112,66,.65)', 'rgba(74,92,64,.65)'][g[2]]; c.lineWidth = 1.3; c.beginPath(); for (k = -2; k < 3; k++) { c.moveTo(x + k * 2, y); c.quadraticCurveTo(x + k * 2.6, y - 5, x + k * 4, y - 8 - (k ? 0 : 3)); } c.stroke(); }
      else if (g[2] === 3) { for (k = 0; k < 3; k++) { c.fillStyle = ['rgba(146,134,116,.7)', 'rgba(172,160,138,.75)', 'rgba(118,106,92,.6)'][k]; c.beginPath(); c.ellipse(x + k * 5 - 5 + g[3] * 3, y + (k % 2) * 3, 2.6 + g[3], 1.8 + g[3] * .6, 0, 0, 7); c.fill(); } }
      else { for (k = 0; k < 4; k++) { c.fillStyle = k % 2 ? 'rgba(168,48,68,.8)' : 'rgba(240,226,190,.9)'; c.beginPath(); c.arc(x + (k * 7) % 11 - 4, y - (k * 5) % 7, 2, 0, 7); c.fill(); } } });
  }
  function sheetOf(n, f) { if (!flat[n]) { var o = canvasOf(W, H), c = o.getContext('2d'); c.scale(K, K); f(c); flat[n] = o; } return flat[n]; }
  function tileOf(a, b) { var k = a + '_' + b; if (tiles[k]) return tiles[k]; var o = canvasOf(CW, H), c = o.getContext('2d'); c.scale(K, K); c.translate(-a * CW, -b * H); paper(c, a * CW, b * H, (a + 1) * CW, (b + 1) * H); ground(c, a * CW, b * H, (a + 1) * CW, (b + 1) * H); tiles[k] = o; return o; }
  function camWant() { // 窓が開いているときは、左の空いた所の真ん中に立つ
    var vw = panel ? W - IR - 432 : winOpen() && !R.classList.contains('w2d-full') ? W - IR - 492 : W, m = W - vw;
    return { x: Math.max(-20, Math.min(WW + 20 - W + m, A.x - vw / 2)), y: Math.max(-46, Math.min(WH + 60 - H, A.y - H * .56)) };
  }
  var aheadT = 0;
  function ahead(a0, a1, b0, b1) { // まわりの地面を、1枚ずつ先に描いておく（歩いたときに止まらないように）
    if (aheadT || !grassOk()) return; var i, j, n = null; for (i = a0 - 1; i <= a1 + 1 && !n; i++) for (j = b0 - 1; j <= b1 + 1 && !n; j++) if (i >= 0 && j >= 0 && i * CW < WW + 300 && j * H < WH + 200 && !tiles[i + '_' + j]) n = [i, j];
    if (n) aheadT = setTimeout(function () { aheadT = 0; tileOf(n[0], n[1]); wake(); }, 90);
  }
  function drawTown(c) {
    if (!(W > 0 && H > 0)) return; // 画面の大きさがまだ決まっていないとき
    if (!im('paper') || !im('ui_tag')) { c.fillStyle = '#e9dcc4'; c.fillRect(0, 0, W, H); return; }
    var st = layout(), key = cont + '/' + K + (grassOk() ? '/g' : ''); if (key !== tileKey) { tiles = {}; tileKey = key; }
    if (A.cam === undefined) { var q0 = camWant(); A.cam = q0.x; A.cy = q0.y; } var cx = Math.round(A.cam * K) / K, cy = Math.round(A.cy * K) / K, i, j, a0 = Math.floor(cx / CW), a1 = Math.floor((cx + W) / CW), b0 = Math.floor(cy / H), b1 = Math.floor((cy + H) / H);
    Object.keys(tiles).forEach(function (k) { var v = k.split('_'); if (v[0] < a0 - 1 || v[0] > a1 + 1 || v[1] < b0 - 1 || v[1] > b1 + 1) delete tiles[k]; }); // 遠い所は捨てる
    for (i = a0; i <= a1; i++) for (j = b0; j <= b1; j++) c.drawImage(tileOf(i, j), i * CW - cx, j * H - cy, CW, H);
    ahead(a0, a1, b0, b1);
    var S = []; st.all.forEach(function (o) { var z = sizeOf(o); if (!z || o.x + z.w / 2 < cx || o.x - z.w / 2 > cx + W || o.y < cy || o.y - z.h > cy + H) return; S.push({ y: o.thin ? o.y - o.w * .2 : o.y - o.w * .04, f: function () { build1(c, o, o.x - cx, o.y - cy); } }); });
    people.forEach(function (n, k) { if (k >= SPOT.length) return; var p = personP(k); if (p.x < cx - 50 || p.x > cx + W + 50 || p.y < cy - 10 || p.y > cy + H + 110) return; S.push({ y: p.y, f: function () { doll(c, npcPic(n.slot), p.x - cx, p.y - cy, 74, SPOT[k][1] > 0 ? -1 : 1, 0, false); } }); });
    S.push({ y: A.y, f: function () { var w = walkPic(); if (w) walker(c, w, A.x - cx, A.y - cy, TALL[C.heroWalk.split('_')[0]] || 80); else doll(c, heroPic(), A.x - cx, A.y - cy, 82, A.face, A.t, !!A.v); } });
    if (A.go && !A.go.f) { c.strokeStyle = 'rgba(143,33,56,.8)'; c.lineWidth = 2; c.beginPath(); c.ellipse(A.go.x - cx, A.go.y - cy, 12, 5, 0, 0, 7); c.stroke(); }
    S.sort(function (a, b) { return a.y - b.y; }).forEach(function (s) { s.f(); });
    st.list.forEach(function (o) { if (!o.p) return; var z = sizeOf(o), q = o.x - cx, y; if (!z || q < -90 || q > W + 90) return; y = o.y - z.h - cy - 10; if (y < -60 || y > H + 30) return; if (o.y - cy > 70) y = Math.max(y, 74); ribbon(c, q, y, nameOf(o.p), 14); if (hot(o.p.id)) seal(c, q + 62, y - 10, '!'); });
    if (near && near.who) { var pp = personP(people.indexOf(near.who)); bubble(c, pp.x - cx, pp.y - cy - 80, near.who.name); }
    c.drawImage(sheetOf('edge', edge), 0, 0, W, H);
    if (!RM) PET.forEach(function (p, k) { var y = (p.y + now * p.v) % (H + 20) - 10, px = (p.x + Math.sin(now * .6 + k) * 26 + now * 5) % (W + 20) - 10; c.save(); c.translate(px, y); c.rotate(now * .8 + k); c.fillStyle = 'rgba(150,32,54,.62)'; c.beginPath(); c.ellipse(0, 0, p.s, p.s * .55, 0, 0, 7); c.fill(); c.restore(); });
  }
  function edge(c) { var v = c.createRadialGradient(W / 2, H / 2, H * .6, W / 2, H / 2, W * .64); v.addColorStop(0, 'rgba(30,16,14,0)'); v.addColorStop(1, 'rgba(30,14,14,.45)'); c.fillStyle = v; c.fillRect(0, 0, W, H); }

  /* ---- 早道の地図：同じ街を、画面に収まる大きさに縮めたもの ---- */
  function mapS() { return Math.min((W - 8) / WW, H / WH); }
  function posC(p) { var s = mapS(); return { x: (W - WW * s) / 2 + p.at[0] * s, y: (H - WH * s) / 2 + p.at[1] * s }; }
  function bake() {
    if (baked.map) return baked.map; var st = layout(); if (!im('paper') || !im('ui_tag') || st.list.some(function (o) { return !picOf(o); }) || !picOf({ pic: 'b_trees' })) return null;
    var o = canvasOf(W, H), c = o.getContext('2d'), s = mapS(), ox = (W - WW * s) / 2, oy = (H - WH * s) / 2; c.scale(K, K); paper(c, 0, 0, W, H); c.save(); c.translate(ox, oy); c.scale(s, s); var k0 = K; K *= s; ground(c, -ox / s, -oy / s, (W - ox) / s, (H - oy) / s); K = k0; c.imageSmoothingQuality = 'high';
    st.all.forEach(function (b) { var i = picOf(b), w = b.w * (b.p ? 1.12 : 1), h = w * i.height / i.width; c.drawImage(i, b.x - w / 2, b.y - h, w, h); }); c.restore(); c.globalCompositeOperation = 'source-over';
    PLACES.forEach(function (p) { var q = posC(p); ribbon(c, q.x, q.y + 9, nameOf(p), 12); }); edge(c); return baked.map = o;
  }
  function pl(id) { return PLACES.filter(function (p) { return p.id === id; })[0]; }
  function openMap() {
    closeMap(); var x = el('section', 'w2d-map'); x.id = 'w2d-map'; x.setAttribute('aria-label', '街の地図'); var c = el('canvas', 'w2d-cv'); c.width = cv.width; c.height = cv.height; x.appendChild(c);
    var paint = function () { if (!x.isConnected) return; var b = bake(); if (b) c.getContext('2d').drawImage(b, 0, 0); else setTimeout(paint, 120); };
    PLACES.forEach(function (p) { var q = posC(p), b = btn('w2d-pin', null, function () { closeMap(); jump(p.id); }); b.setAttribute('aria-label', nameOf(p)); b.style.left = q.x - 40 + 'px'; b.style.top = q.y - 66 + 'px'; if (hot(p.id)) b.appendChild(el('span', 'w2d-dot', '!')); x.appendChild(b); });
    x.appendChild(el('p', 'w2d-mt', '行きたい場所を押すと、すぐ移ります')); x.appendChild(btn('w2d-x w2d-mx', '閉じる', closeMap)); R.appendChild(x); paint();
  }
  function closeMap() { var m = $('w2d-map'); if (m) m.parentNode.removeChild(m); wake(); }
  function jump(id) { var d = door(at(id)); A.x = d.x; A.y = d.y; A.go = null; A.cam = undefined; openPlace(id); }

  /* ---- 行の振り分け ---- */
  function text(e) { return e ? e.textContent : ''; }
  function labelOf(li) { var m = li.querySelector('.li-main'), s = m ? m.querySelector('span:not(.when):not(.mut)') : null, i; if (m) return text(s); for (i = 0; i < li.children.length; i++) if (li.children[i].tagName === 'SPAN') return li.children[i].textContent; return ''; }
  function offOf(x) { return x.disabled || x.classList.contains('off') || x.getAttribute('aria-disabled') === 'true'; }
  function whyOf(x) { var m = x.querySelector('.why') || x.querySelector('.li-main .mut') || x.querySelector('.mut, .v'); return text(m) || x.title || ''; }
  function collect() {
    if (!C) return null; if (rows) return rows;
    var L = [], steps = [];
    C.roots().forEach(function (b) {
      Array.prototype.forEach.call(b.querySelectorAll('.step > button.li'), function (x) { steps.push({ title: labelOf(x), why: text(x.querySelector('.mut')), click: function () { x.click(); } }); });
      Array.prototype.forEach.call(b.querySelectorAll('button.li, .li.locked-li'), function (x) {
        if (x.parentNode.classList.contains('step')) return; var pill = x.querySelector('.pill'), v = x.querySelector('.v');
        L.push({ label: labelOf(x), value: v && !pill ? v.textContent : '', pill: text(pill), danger: x.classList.contains('danger'), off: offOf(x), why: offOf(x) ? whyOf(x) : '', click: function () { x.click(); } });
      });
    });
    rows = sortRows(L); rows.steps = steps; return rows;
  }
  function hot(id) { return !!rows && (rows[id] || []).some(function (x) { return x.pill; }); }

  /* ---- 場所の窓 ---- */
  function tile(x) {
    var b = btn('w2d-tile' + (x.danger ? ' risk' : '') + (x.off ? ' off' : ''), null, x.off ? function () { C.toast(x.why || 'まだできません'); } : x.click), i = el('i', 'w2d-ic'); i.setAttribute('aria-hidden', 'true'); i.style.backgroundImage = 'url("art/w2d/s_' + (x.icon === 'duel' ? 'records' : x.icon) + '.webp")'; b.appendChild(i);
    var t = el('span', 'w2d-t'); t.appendChild(el('b', null, x.name)); if (x.off) { b.setAttribute('aria-disabled', 'true'); t.appendChild(el('small', 'why', x.why || 'まだできません')); } else if (x.value) t.appendChild(el('small', null, x.value)); b.appendChild(t); if (x.pill) b.appendChild(el('span', 'w2d-pill', x.pill)); return b;
  }
  // 場所の窓から、そのまま押せるもの：今の画面を裏で作り、決めるボタンだけ借りる（決まり・計算は今の画面のまま）
  var DIRECT = { field: 'train', board: 'request', forest: 'hunt', tower: 'tower' };
  function direct(id) {
    if (!DIRECT[id] || !C.canDirect(DIRECT[id])) return null; var b = C.pageBox(DIRECT[id]), o = { seg: [], path: [], acts: [], note: '' };
    Array.prototype.forEach.call(b.querySelectorAll('.batch-seg button'), function (x) { o.seg.push({ t: x.textContent, on: x.classList.contains('on'), click: function () { x.click(); } }); });
    Array.prototype.forEach.call(b.querySelectorAll('.free-seg button'), function (x) { o.path.push({ t: x.textContent, on: x.classList.contains('on'), click: function () { x.click(); } }); });
    if (id === 'field' || id === 'board') Array.prototype.forEach.call(b.querySelectorAll('.li'), function (x) { var q = x.querySelector('.btn'), m = x.querySelector('.mut'); if (q) o.acts.push({ name: labelOf(x), verb: q.textContent, value: text(m), off: q.disabled, click: function () { LAST[DIRECT[id]] = labelOf(x); save('septinent.lastdo', LAST); q.click(); } }); });
    else { var q = b.querySelector('.btn.pri'); if (q) o.acts.push({ name: q.textContent, verb: '', value: '', wide: true, off: q.disabled, click: function () { q.click(); } }); }
    o.acts = offLast(o.acts); if (o.acts.length > (o.path.length ? 4 : 6)) { // 数が増えても長く送らせない：前にしたもの＋上から（志のボタンがあるときは4つまで）。全部は「ほか」の「修行」「依頼」の札から
      var lastA = o.acts.filter(function (q) { return q.name === LAST[DIRECT[id]]; }); o.acts = lastA.concat(o.acts.filter(function (q) { return lastA.indexOf(q) < 0; })).slice(0, o.path.length ? 4 : 6);
    }
    var n = b.querySelector('.note.warn'); if (n) o.note = n.textContent; return o.acts.length ? o : null;
  }
  /* ---- 仕掛ける（人・場所） ---- */
  var DL = { key: null, busy: false, items: null, npc: null, err: null }, tab = 'do';
  function whoOf() { var s = String(panel).slice(4); return people.filter(function (n) { return n.slot === s; })[0] || null; }
  function isWho() { return /^who:/.test(panel || ''); }
  function panelName() { if (panel === 'note') return '手帳'; if (isWho()) { var n = whoOf(); return n ? n.name : '人'; } return nameOf(pl(panel)); }
  function askDeals(key, target) {
    DL = { key: key, busy: true, items: DL.key === key ? DL.items : null, npc: DL.key === key ? DL.npc : null, err: null, target: target };
    C.deals(target, function (r) { if (DL.key !== key) return; DL.busy = false; DL.items = r.items || []; DL.npc = r.npc || null; if (panel) drawPanel(); }, function (e) { if (DL.key !== key) return; DL.busy = false; DL.err = e; if (panel) drawPanel(); });
  }
  function dealTile(x) {
    var no = !x.ok, b = btn('w2d-tile deal' + (no ? ' off' : ''), null, function () { if (no) { C.toast(x.why || 'まだできません'); return; } if (!C.acting()) C.deal(x, DL.target, function () { if (DL.key) askDeals(DL.key, DL.target); }); }), i = el('i', 'w2d-ic'), t = el('span', 'w2d-t');
    i.setAttribute('aria-hidden', 'true'); i.style.backgroundImage = 'url("art/w2d/s_' + (DEAL_IC[x.id] || 'settings') + '.webp")'; b.appendChild(i); t.appendChild(el('b', null, x.name)); t.appendChild(el('small', no ? 'why' : 'sub', no ? String(x.why || 'まだできません').replace(/。$/, '') : C.dealSub(x))); b.appendChild(t);
    if (no) b.setAttribute('aria-disabled', 'true'); else if (typeof x.percent === 'number') { var p = el('em', x.percent < 50 ? 'low' : null, x.percent + '%'); p.setAttribute('aria-label', 'うまくいく見込み ' + x.percent + '%'); b.appendChild(p); } return b;
  }
  function dealList(x) {
    var t = el('div', 'w2d-tiles deals'); if (DL.err) { t.appendChild(el('p', 'w2d-none', DL.err)); t.appendChild(btn('w2d-seg', 'もう一度読む', function () { askDeals(DL.key, DL.target); drawPanel(); })); }
    else if (!DL.items) t.appendChild(el('p', 'w2d-none', 'できることを読んでいます')); else DL.items.filter(function (q) { return q.ok; }).concat(DL.items.filter(function (q) { return !q.ok; })).forEach(function (q) { t.appendChild(dealTile(q)); });
    x.appendChild(t);
  }
  function openWho(n) { if (!C.free) { C.goTab('fam', 'npc', n.slot); return; } panel = 'who:' + n.slot; list = false; askDeals(panel, { npc: n.slot }); drawPanel(); wake(); }
  function drawWho(x) {
    var n = whoOf(), h = el('div', 'w2d-hd w2d-whoh'), f = el('i', 'w2d-face'), t = el('div', 'w2d-t'), k = n ? +String(n.slot).split('_')[1] : 0; f.setAttribute('aria-hidden', 'true'); f.style.backgroundImage = 'url("art/w2d/npc_' + cont + '.webp")'; f.style.backgroundPosition = k / 9 * 100 + '% 0'; h.appendChild(f);
    t.appendChild(el('h2', null, n ? n.name : '人')); t.appendChild(el('small', null, DL.npc ? C.mood(DL.npc) : ' ')); h.appendChild(t); h.appendChild(btn('w2d-x', '閉じる', closePanel)); x.appendChild(h); if (!n) return;
    dealList(x); var g = x.querySelector('.deals'); g.classList.add('three'); g.appendChild(tile({ name: 'くわしく・結婚', icon: 'profile', click: function () { C.goTab('fam', 'npc', n.slot); } })); if (C.bandAsk) g.appendChild(tile({ name: '団に誘う', icon: 'masters', click: function () { C.bandAsk(n); } }));
  }
  function openPlace(id) { panel = id; list = false; tab = 'do'; drawPanel(); wake(); }
  function closePanel() { panel = null; drawPanel(); wake(); }
  function drawPanel() {
    var x = $('w2d-panel'); if (!panel || !C) { if (x) x.parentNode.removeChild(x); shell(); return; }
    var keep = x ? x.scrollTop : 0, fresh = !x; if (!x) { x = el('section', 'w2d-panel'); x.id = 'w2d-panel'; R.insertBefore(x, box.nextSibling); } x.textContent = ''; if (!fresh) x.classList.add('still');
    if (isWho()) { drawWho(x); x.scrollTop = keep; shell(); return; }
    var r = collect(), h = el('div', 'w2d-hd'), t = el('div', 'w2d-tiles'), note = panel === 'note', it = (r[panel] || []).slice(); h.appendChild(el('h2', null, note ? '手帳' : nameOf(pl(panel))));
    // 窓の中の切り替え（長く送らせない）：修練場と依頼の広場は「すぐする・ほか・仕掛ける」、仕掛けられる場所は「すること・仕掛ける」
    var two = panel === 'field' || panel === 'board', deal = C.free && DEAL_AT[panel], sw = el('div', 'w2d-sw'), pill = it.some(function (y) { return y.pill; });
    (two ? [['do', 'すぐする'], ['all', 'ほか']] : deal ? [['do', 'すること']] : []).concat(deal ? [['deal', '仕掛ける']] : []).forEach(function (q) { var b = btn('w2d-seg' + (tab === q[0] ? ' on' : ''), q[1], function () { tab = q[0]; if (tab === 'deal') askDeals('at:' + panel, { place: DEAL_AT[panel] }); drawPanel(); }); b.setAttribute('aria-pressed', tab === q[0] ? 'true' : 'false'); if (q[0] === 'all' && pill) b.appendChild(el('span', 'w2d-dot', '!')); sw.appendChild(b); });
    if (!two) h.appendChild(sw); h.appendChild(btn('w2d-x', '閉じる', closePanel)); x.appendChild(h); var row2 = null; if (two) { row2 = el('div', 'w2d-nh'); row2.appendChild(sw); x.appendChild(row2); }
    if (deal && tab === 'deal') { dealList(x); x.scrollTop = keep; shell(); return; }
    if (panel === 'market') { it.unshift({ name: '店で買う', icon: 'market', value: '装備を売り買いする', click: function () { C.goTab('battle', 'shop'); } }); }
    if (panel === 'road' && C.domains && !it.some(function (y) { return y.label === '首都と領地'; })) it.unshift({ name: '首都と領地', icon: 'factions', value: C.domains.alert ? '戦いが起きている' : '', pill: C.domains.alert ? '！' : '', click: C.domains.go });
    if (note) { var main = it.filter(function (y) { return !y.other; }), oth = it.filter(function (y) { return y.other; }); it = main; it.push({ name: '今までの一覧から探す', icon: 'request', value: '5つの一覧', click: function () { panel = null; list = true; C.tab('home'); } }); it = it.concat(oth); }
    if (note) it.push({ name: '画面の形', icon: 'settings', value: '縦の今までの画面に戻す', click: function () { C.confirm('縦の画面に戻す', '画面を開き直します。手帳ではなく「その他」から、いつでも横の2Dに戻せます。', '戻す', function () { API.set(false); }); } });
    var dr = two && tab !== 'do' ? null : direct(panel); if (dr) {
      t.classList.add('small'); var z = el('div', 'w2d-now'), zh = row2 || el('div', 'w2d-nh'); if (!row2) zh.appendChild(el('h3', null, 'ここですぐする')); dr.seg.forEach(function (q) { var b = btn('w2d-seg' + (q.on ? ' on' : ''), q.t, q.click); b.setAttribute('aria-pressed', q.on ? 'true' : 'false'); zh.appendChild(b); }); if (!row2) z.appendChild(zh); if (dr.path.length) { var zp = el('div', 'w2d-path'); dr.path.forEach(function (q) { var b = btn('w2d-seg' + (q.on ? ' on' : ''), q.t, q.click); b.setAttribute('aria-pressed', q.on ? 'true' : 'false'); zp.appendChild(b); }); z.appendChild(zp); }
      dr.acts.forEach(function (q) { var b = btn('w2d-do' + (q.wide ? ' wide' : ''), null, q.click), s = el('span', 'w2d-t'); s.appendChild(el('b', null, q.name)); if (q.value) s.appendChild(el('small', null, q.value)); b.appendChild(s); if (q.verb) b.appendChild(el('span', 'w2d-vb', q.verb)); b.disabled = q.off || C.acting(); z.appendChild(b); });
      if (dr.note) z.appendChild(el('p', 'w2d-none', dr.note)); x.appendChild(z);
    }
    if (two && dr) { x.scrollTop = keep; shell(); return; }
    if (!dr && it.length > 6) t.classList.add('three'); offLast(it).forEach(function (y) { t.appendChild(tile(y)); }); if (!it.length) t.appendChild(el('p', 'w2d-none', 'いまここでできることはありません')); x.appendChild(t); x.scrollTop = keep; shell();
  }

  /* ---- 操作のボタン ---- */
  var FAV = load('septinent.fav', ['train', 'hunt', 'request']), FN = { train: ['修行', 'train'], request: ['依頼', 'request'], hunt: ['狩り', 'hunt'], tower: ['塔', 'tower'], boss: ['主', 'boss'], shop: ['店', 'market'], duel: ['決闘', 'records'], domains: ['領地', 'factions'] };
  if (!Array.isArray(FAV) || FAV.length !== 3 || FAV.some(function (k) { return !FN[k]; })) FAV = ['train', 'hunt', 'request'];
  var LAST = load('septinent.lastdo', {});
  // 早道：今の画面を裏で作り、その決めるボタンを押す（できるかどうかの決まりは今の画面のまま）
  function quick(k) {
    if (!C || C.acting()) return;
    if (k === 'shop' || k === 'duel') { C.goTab('battle', k); return; } if (k === 'domains') { if (C.domains) C.domains.go(); else C.toast('領地はまだ使えません'); return; }
    var b = C.pageBox(k), t = null, m; if (k === 'train' || k === 'request') { var L = Array.prototype.slice.call(b.querySelectorAll('.li')).filter(function (x) { return x.querySelector('.btn'); }); m = L.filter(function (x) { return labelOf(x) === LAST[k]; })[0]; if (!m && LAST[k]) C.paths().some(function (p) { return (m = Array.prototype.filter.call(C.pageBox(k, p).querySelectorAll('.li'), function (x) { return x.querySelector('.btn') && labelOf(x) === LAST[k]; })[0]); }); m = m || L[L.length - 1]; // ほかの志の一覧にあるものも、前にしたものなら同じことをする
      t = m && m.querySelector('.btn'); } else t = b.querySelector('.btn.pri');
    if (t && !t.disabled) t.click(); else { m = b.querySelector('.mut.center, .note.warn'); C.toast(m ? m.textContent : '今はできません'); }
  }
  API.quick = quick;
  function pickFav(i) { var x = el('section', 'w2d-pick'), h = el('div', 'w2d-hd'), t = el('div', 'w2d-tiles'), close = function () { x.parentNode.removeChild(x); }; h.appendChild(el('h2', null, '早道に入れるもの')); h.appendChild(btn('w2d-x', 'やめる', close)); x.appendChild(h); Object.keys(FN).forEach(function (k) { t.appendChild(tile({ name: FN[k][0], icon: FN[k][1], click: function () { FAV[i] = k; save('septinent.fav', FAV); favs(); close(); } })); }); x.appendChild(t); R.appendChild(x); }
  var ui = {};
  function build() {
    ui.where = el('div', 'w2d-where'); box.appendChild(ui.where);
    ui.top = el('div', 'w2d-top'); [['map', '地図', 'strategy', openMap], ['bag', '持ち物', 'profs', function () { C.goTab('battle', 'gear'); }], ['note', '手帳', 'album', function () { openPlace('note'); }], ['chat', 'チャット', 'notify', function () { $('btn-chat').click(); }]].forEach(function (q) { var b = btn('w2d-sq', null, q[3]), i = el('i', 'w2d-ic'); i.style.backgroundImage = 'url("art/w2d/s_' + q[2] + '.webp")'; b.appendChild(i); b.appendChild(el('span', null, q[1])); ui[q[0]] = b; ui.top.appendChild(b); }); box.appendChild(ui.top);
    ui.pad = el('div', 'w2d-pad'); ui.pad.setAttribute('role', 'group'); ui.pad.setAttribute('aria-label', '歩く向き。指で押さえた方へ歩く'); ['up', 'right', 'down', 'left'].forEach(function (k) { ui.pad.appendChild(el('i', k)); }); ui.knob = el('b'); ui.pad.appendChild(ui.knob);
    var pid = null, mv = function (e) { var r = ui.pad.getBoundingClientRect(), x = (e.clientX - r.left - r.width / 2) / F.S, y = (e.clientY - r.top - r.height / 2) / F.S, q, d; if (F.rot) { q = x; x = y; y = -q; } d = Math.hypot(x, y); q = Math.min(d, 34); ui.knob.style.transform = d ? 'translate(' + x / d * q + 'px,' + y / d * q + 'px)' : ''; dir = d < 9 ? { x: 0, y: 0 } : { x: x / d * Math.min(1, d / 26), y: y / d * Math.min(1, d / 26) }; A.go = null; wake(); }, end = function () { pid = null; dir = { x: 0, y: 0 }; ui.knob.style.transform = ''; };
    ui.pad.addEventListener('pointerdown', function (e) { pid = e.pointerId; if (ui.pad.setPointerCapture && pid !== undefined) try { ui.pad.setPointerCapture(pid); } catch (x) { /* 押さえたままにできないだけ */ } mv(e); }); ui.pad.addEventListener('pointermove', function (e) { if (pid === e.pointerId && pid !== null) mv(e); }); ['pointerup', 'pointercancel'].forEach(function (k) { ui.pad.addEventListener(k, end); }); box.appendChild(ui.pad);
    ui.step = btn('w2d-step', null, function () { var s = rows && rows.steps[0]; if (s) s.click(); }); box.appendChild(ui.step);
    ui.favs = el('div', 'w2d-favs'); box.appendChild(ui.favs); favs();
    ui.act = btn('w2d-act', null, function () { if (near && near.who) openWho(near.who); else if (near) openPlace(near.p.id); }); box.appendChild(ui.act);
  }
  function favs() { ui.favs.textContent = ''; FAV.forEach(function (k, i) { var tm = 0, long = false, b = btn('w2d-sq', null, function () { if (!long) quick(k); }), c = el('i', 'w2d-ic'); c.style.backgroundImage = 'url("art/w2d/s_' + FN[k][1] + '.webp")'; b.appendChild(c); b.appendChild(el('span', null, FN[k][0])); b.setAttribute('aria-label', FN[k][0] + 'をする。長押しで入れ替え'); b.addEventListener('pointerdown', function () { long = false; tm = setTimeout(function () { long = true; pickFav(i); }, 550); }); ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (e) { b.addEventListener(e, function () { clearTimeout(tm); }); }); ui.favs.appendChild(b); }); }
  var actK = null;
  function actBtn() { var k = !near ? '' : near.who ? 'w' + near.who.slot : near.p.id; if (k === actK) return; actK = k; ui.act.disabled = !k; ui.act.textContent = ''; ui.act.appendChild(el('b', null, !k ? '歩く' : near.who ? '会う' : '入る')); if (k) ui.act.appendChild(el('small', null, near.who ? near.who.name : nameOf(near.p))); }

  /* ---- 動き ---- */
  function winOpen() { return R.classList.contains('w2d-win'); }
  function visible() { return !box.hidden && !$('w2d-map') && !R.classList.contains('w2d-full') && !(C && C.chatOpen()); }
  function wake() { idle = 0; clearTimeout(rest); rest = 0; if (!raf) raf = root.requestAnimationFrame(frame); }
  function step(dt) {
    layout(); var vx = dir.x * 230, vy = dir.y * 230, d, f, g = A.go, dx, dy, sp = 0, w;
    if (g) { dx = g.x - A.x; dy = g.y - A.y; d = Math.hypot(dx, dy); if (d < (g.best || 1e9) - 1) { g.best = d; g.late = 0; } else g.late = (g.late || 0) + dt; if (d < 9 || g.late > 2.2) { f = g.f; A.go = g = null; if (f) f(); } else { sp = Math.max(250, Math.min(1000, d * 1.5)); vx = dx / d * sp; vy = dy / d * sp; } }
    A.v = Math.hypot(vx, vy); if (A.v) {
      var nx = A.x + vx * dt, ny = A.y + vy * dt; street.list.forEach(function (o) { // 建物の足元はよけて回りこむ
        var b = body(o), ux = (nx - b.x) / b.rx, uy = (ny - b.y) / b.ry, r = Math.hypot(ux, uy); if (r >= 1) return; var a = Math.atan2(uy, ux);
        if (g) { var t = Math.atan2((g.y - b.y) / b.ry, (g.x - b.x) / b.rx) - a; t = Math.atan2(Math.sin(t), Math.cos(t)); a += (t < 0 ? -1 : 1) * Math.min(Math.abs(t), A.v * dt / b.rx); }
        nx = b.x + Math.cos(a) * b.rx * 1.01; ny = b.y + Math.sin(a) * b.ry * 1.01; });
      A.y = Math.max(64, Math.min(WH + 26, ny)); A.x = Math.max(coast(A.y) + 30, Math.min(WW + 30, nx)); if (Math.abs(vx) > 12) A.face = vx < 0 ? -1 : 1; A.t += dt; A.row = walkRow(vx, vy, A.row); A.d += dt * Math.max(6, Math.min(13, A.v / 26)); }
    near = null; var best = 1; street.list.forEach(function (o) { if (!o.p) return; var b = body(o), e = Math.hypot((A.x - b.x) / (o.w * .4 + 62), (A.y - b.y) / (o.w * .16 + 56)); if (e < best) { best = e; near = { p: o.p }; } }); best = 46; people.forEach(function (n, i) { if (i >= SPOT.length) return; var q = personP(i), e = Math.hypot(q.x - A.x, (q.y - A.y) * 1.3); if (e < best) { best = e; near = { who: n }; } }); actBtn();
    w = camWant(); if (A.cam === undefined || RM) { A.cam = w.x; A.cy = w.y; } var k = Math.min(1, dt * 8), cx = w.x - A.cam, cy = w.y - A.cy; if (Math.abs(cx) + Math.abs(cy) < .6) { A.cam = w.x; A.cy = w.y; } else { A.cam += cx * k; A.cy += cy * k; f = true; } return !!A.v || f === true;
  }
  function frame(t) {
    raf = 0; now = t / 1000; var dt = Math.min(.05, (t - last) / 1000 || .016); last = t; if (!visible()) return; var mv = step(dt); paint();
    if (mv || idle++ < 3) raf = root.requestAnimationFrame(frame); else if (!RM && !doc.hidden) rest = setTimeout(function () { rest = 0; if (!raf) raf = root.requestAnimationFrame(frame); }, 70); // 立っている間は1秒12回くらい（電池のため）
  }
  function paint() { ctx.setTransform(K, 0, 0, K, 0, 0); ctx.clearRect(0, 0, W, H); drawTown(ctx); }
  function hit(p) { // 押した所：人 → 場所（手前の建物から）→ 地面
    var x = p.x + A.cam, y = p.y + A.cy, i, q, L; for (i = Math.min(people.length, SPOT.length) - 1; i >= 0; i--) { q = personP(i); if (Math.abs(q.x - x) < 26 && y > q.y - 84 && y < q.y + 10) return { who: people[i], x: q.x + (A.x < q.x ? -40 : 40), y: q.y + 6 }; }
    L = layout().list.filter(function (o) { var z = o.p && sizeOf(o); return z && Math.abs(x - o.x) < o.w * .45 && y > o.y - z.h - 26 && y < o.y - o.w * .04; }).sort(function (a, b) { return b.y - a.y; }); if (L[0]) { q = door(L[0]); return { p: L[0].p, x: q.x, y: q.y }; }
    street.list.forEach(function (o) { var b = body(o), ux = (x - b.x) / b.rx, uy = (y - b.y) / b.ry, r = Math.hypot(ux, uy); if (r < 1.12) { var k = 1.14 / (r || 1); x = b.x + (r ? ux : 0) * k * b.rx; y = b.y + (r ? uy : 1) * k * b.ry; } }); // 建物の足元を押したら、そのすぐ外
    return { x: Math.max(coast(y) + 30, Math.min(WW + 30, x)), y: Math.max(64, Math.min(WH + 26, y)) };
  }
  cv.addEventListener('click', function (e) { var h = hit(localOf(F, e.clientX, e.clientY)); if (panel) closePanel(); A.go = { x: h.x, y: h.y, f: h.who ? function () { openWho(h.who); } : h.p ? function () { openPlace(h.p.id); } : null }; wake(); });
  doc.addEventListener('visibilitychange', function () { if (!doc.hidden) wake(); });
  var KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }, held = {}; function keyDir() { var x = 0, y = 0; Object.keys(held).forEach(function (k) { x += KEYS[k][0]; y += KEYS[k][1]; }); var d = Math.hypot(x, y) || 1; dir = { x: x / d, y: y / d }; }
  doc.addEventListener('keydown', function (e) { if (/INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '') || box.hidden || winOpen()) return; var k = KEYS[e.key]; if (!k) return; e.preventDefault(); held[e.key] = 1; keyDir(); A.go = null; wake(); });
  doc.addEventListener('keyup', function (e) { if (KEYS[e.key]) { delete held[e.key]; keyDir(); } });
  // どの修行・依頼をしたかを覚え、早道で同じものをする
  doc.addEventListener('click', function (e) { var b = e.target && e.target.closest ? e.target.closest('#scroll .li .btn') : null, k = C && C.page(); if (b && (k === 'train' || k === 'request')) { LAST[k] = labelOf(b.closest('.li')); save('septinent.lastdo', LAST); } }, true);

  /* ---- 縦持ちのまま回しているとき、文字は縦向きの入力欄で打つ（キーボードが縦に出るため） ---- */
  doc.addEventListener('focusin', function (e) {
    var t = e.target; if (!F.rot || !t || !R.contains(t) || !/^(INPUT|TEXTAREA)$/.test(t.tagName) || /checkbox|radio|range|password|email/.test(t.type) || t._w2d) return;
    var x = el('form', 'w2d-type'), i = el('input', 'in'), ok = el('button', 'btn pri', '決める'); i.type = 'text'; i.value = t.value; i.maxLength = t.maxLength > 0 ? t.maxLength : 200; if (t.inputMode) i.inputMode = t.inputMode; i.setAttribute('aria-label', t.getAttribute('aria-label') || '入力'); ok.type = 'submit'; t.blur();
    var done = function () { if (!x.parentNode) return; x.parentNode.removeChild(x); t.value = i.value; t.dispatchEvent(new root.Event('input', { bubbles: true })); t.dispatchEvent(new root.Event('change', { bubbles: true })); };
    x.addEventListener('submit', function (ev) { ev.preventDefault(); done(); }); x.appendChild(i); x.appendChild(ok); doc.body.appendChild(x); i.focus();
  });

  /* ---- 持ち物・店：升目。1画面に30個、種類で切り替え、まとめて売る ---- */
  var LOCK = load('septinent.lock', {}), G = { kind: 'all', sort: 0, sel: null, many: false, pick: {}, page: 0, busy: null };
  function qn(x) { return Math.max(0, Math.min(5, Math.ceil((x.quality || 1) / 2))); }
  var SL = { weapon: 0, armor: 1, accessory: 2, catalyst: 3 };
  function pic(x, big) { var i = el('i', 'w2d-gi' + (big ? ' big' : '')), n = x.mat ? x.icon : SL[x.slot] || 0; i.setAttribute('aria-hidden', 'true'); i.style.backgroundPosition = n % 8 / 7 * 100 + '% ' + Math.floor(n / 8) / 2 * 100 + '%'; return i; }
  function matIcon(id) { return /^boss_/.test(id) ? 22 : /^rare_/.test(id) ? 6 : /beast/.test(id) ? 12 : /plant/.test(id) ? 14 : /construct/.test(id) ? 13 : /dragon/.test(id) ? 8 : /undead|aberrant/.test(id) ? 9 : /spirit/.test(id) ? 7 : 16; }
  function grid(sc) {
    var shop = C.page() === 'shop', gv = C.gear(), all, L, i; sc.textContent = ''; sc.classList.add('w2d-bag');
    if (!gv) { sc.appendChild(el('p', 'note', '装備の情報がサーバーの返事にありません。')); return; }
    if (shop) { all = C.shop(); if (!all) { sc.appendChild(el('p', 'note feel-load', C.acting() ? '品物をならべています' : '品物を読めませんでした')); if (!C.acting()) sc.appendChild(btn('btn', 'もう一度', C.loadShop)); return; } if (G.kind === 'mat') G.kind = 'all'; }
    else { all = gv.slots.filter(function (s) { return s.item; }).map(function (s) { var x = Object.assign({}, s.item); x.worn = true; x.slot = s.id; return x; }).concat(gv.bag); }
    var mats = shop ? [] : gv.materials.map(function (m) { return { mat: true, uid: m.id, name: m.name, part: m.part, count: m.count, icon: matIcon(m.id) }; });
    var rail = el('div', 'w2d-rail'); KINDS.forEach(function (k) { if (shop && k[0] === 'mat') return; var n = k[0] === 'mat' ? mats.length : k[0] === 'all' ? all.length : all.filter(function (x) { return x.slot === k[0]; }).length, b = btn(G.kind === k[0] ? 'on' : '', k[1], function () { G.kind = k[0]; G.page = 0; G.sel = null; grid(sc); }); b.appendChild(el('small', null, String(n))); rail.appendChild(b); });
    L = G.kind === 'mat' ? mats : sortItems(G.kind === 'all' ? all : all.filter(function (x) { return x.slot === G.kind; }), SORTS[G.sort][0]);
    var id = function (x) { return x.offerId || x.uid; }, per = 32, pg = Math.max(1, Math.ceil(L.length / per)); G.page = Math.min(G.page, pg - 1); var sel = L.filter(function (x) { return id(x) === G.sel; })[0] || L[G.page * per] || L[0];
    var mid = el('div', 'w2d-mid'), hd = el('div', 'w2d-tools'); hd.appendChild(el('span', 'w2d-cnt', shop ? L.length + '品' : '持ち物 ' + gv.bagText)); if (G.kind !== 'mat') hd.appendChild(btn('w2d-srt', SORTS[G.sort][1], function () { G.sort = (G.sort + 1) % 3; grid(sc); })); if (!shop && G.kind !== 'mat') hd.appendChild(btn('w2d-srt' + (G.many ? ' on' : ''), G.many ? 'やめる' : 'まとめて売る', function () { G.many = !G.many; G.pick = {}; grid(sc); })); hd.appendChild(btn('w2d-srt', shop ? '持ち物へ' : '店へ', function () { G.many = false; G.sel = null; C.swap(shop ? 'gear' : 'shop'); })); mid.appendChild(hd);
    var gr = el('div', 'w2d-gr'); L.slice(G.page * per, G.page * per + per).forEach(function (x) { var k = id(x), no = G.many && (x.worn || LOCK[k]), b = btn('w2d-ce q' + (x.mat ? 0 : qn(x)) + (G.many ? (G.pick[k] ? ' pk' : '') : sel && id(sel) === k ? ' on' : '') + (no ? ' no' : ''), null, function () { if (G.many) { if (no) return; if (G.pick[k]) delete G.pick[k]; else G.pick[k] = 1; } G.sel = k; grid(sc); }); b.setAttribute('aria-label', x.name); b.appendChild(pic(x)); if (x.count) b.appendChild(el('small', null, '×' + x.count)); if (x.worn) b.appendChild(el('em', null, '着')); else if (!shop && LOCK[k]) b.appendChild(el('em', 'lk', '鍵')); if (x.weak) b.appendChild(el('u', null, '！')); gr.appendChild(b); }); if (!L.length) gr.appendChild(el('p', 'w2d-none', 'まだありません')); mid.appendChild(gr);
    if (pg > 1) { var pn = el('div', 'w2d-pn'); [['‹', pg - 1, '前のページ'], ['›', 1, '次のページ']].forEach(function (q, n) { var b = btn('', q[0], function () { G.page = (G.page + q[1]) % pg; G.sel = null; grid(sc); }); b.setAttribute('aria-label', q[2]); if (n) pn.appendChild(el('span', null, G.page + 1 + ' / ' + pg)); pn.appendChild(b); }); mid.appendChild(pn); }
    var d = el('div', 'w2d-dt'), ac = C.acting() || G.busy, a = el('div', 'w2d-ab');
    if (G.many) {
      var ks = L.filter(function (x) { return G.pick[id(x)]; }), sum = ks.reduce(function (t, x) { return t + (x.sellValue || 0); }, 0); d.appendChild(el('h3', null, G.busy ? '売っています ' + G.busy : ks.length + '個を選択中')); d.appendChild(el('p', 'pr', '銀貨 +' + C.fmt(sum))); d.appendChild(el('p', 'mut', '着けている品と鍵の品は選べません。売ると取り消せません。'));
      [[3, '品質3まで選ぶ'], [5, '品質5まで選ぶ']].forEach(function (q) { a.appendChild(btn('btn', q[1], function () { G.pick = {}; lowPicks(L, q[0], LOCK).forEach(function (k) { G.pick[k] = 1; }); grid(sc); })); }); var go = btn('btn pri', '選んだ品を売る', function () { sellMany(ks.map(id), sum); }); go.disabled = !ks.length || !!ac; a.appendChild(go);
    } else if (sel) {
      d.appendChild(pic(sel, true)); d.appendChild(el('h3', null, sel.name)); if (sel.mat) d.appendChild(el('p', 'mut', (sel.part ? sel.part + '・' : '') + '×' + C.fmt(sel.count)));
      else {
        d.appendChild(el('p', null, sel.slotName + '・品質' + (sel.quality || '—') + (sel.elementName ? '・' + sel.elementName + '属性' : ''))); if (sel.bonusText) d.appendChild(el('p', 'up', sel.bonusText)); if (!sel.worn) { var w = gv.slots.filter(function (s) { return s.id === sel.slot; })[0]; d.appendChild(el('p', 'mut', '今：' + (w && w.item ? w.item.name + '（' + (w.item.effBonusText || w.item.bonusText || '—') + '）' : 'なし'))); }
        if (sel.weak) d.appendChild(el('p', 'dn', '条件 ' + sel.reqText + '。効き目 ' + sel.effPercent + '%')); d.appendChild(el('p', 'pr', shop ? '値段 銀貨' + C.fmt(sel.price) : '売値 銀貨' + (sel.sellValue === null ? '—' : C.fmt(sel.sellValue))));
        if (shop) { var poor = sel.price !== null && sel.price > C.money(), b1 = btn('btn pri', '買って着ける', function () { C.buy(sel, true); }), b2 = btn('btn', '買う', function () { C.buy(sel, false); }); b1.disabled = !!ac || poor; b2.disabled = !!ac || poor || gv.bagFull; if (poor) d.appendChild(el('p', 'dn', '銀貨が足りません')); else if (gv.bagFull) d.appendChild(el('p', 'dn', '持ち物がいっぱいです')); a.appendChild(b1); a.appendChild(b2); }
        else if (sel.worn) { var of = btn('btn', '外す', function () { C.unequip(sel); }); of.disabled = !!ac; a.appendChild(of); }
        else { var o1 = btn('btn pri', '着ける', function () { C.equip(sel); }), two = el('div', 'two'), lk = btn('btn', LOCK[sel.uid] ? '鍵を外す' : '鍵', function () { if (LOCK[sel.uid]) delete LOCK[sel.uid]; else LOCK[sel.uid] = 1; save('septinent.lock', LOCK); grid(sc); }), sl = btn('btn', '売る', function () { C.sell(sel); }); o1.disabled = !!ac; sl.disabled = !!ac || !!LOCK[sel.uid]; a.appendChild(o1); two.appendChild(lk); two.appendChild(sl); a.appendChild(two); }
      }
    }
    d.appendChild(a); sc.appendChild(rail); sc.appendChild(mid); sc.appendChild(d);
  }
  // サーバーの「売る」は1つずつなので、順に送る。途中で失敗したらそこで止めて、何個売れたかを出す
  function sellMany(ids, sum) {
    C.confirm(ids.length + '個を売る', '銀貨 約' + C.fmt(sum) + 'で店に売ります。取り消せません。', '売る', async function () {
      var n = 0, got = 0; for (var i = 0; i < ids.length; i++) { G.busy = i + 1 + ' / ' + ids.length; var r = await C.sellRaw(ids[i]); if (!r) break; n++; got += r.value || 0; } G.busy = null; G.pick = {}; G.many = false; G.sel = null; C.toast(n + '個を売りました（銀貨 +' + C.fmt(got) + '）' + (n < ids.length ? '。残りは売れませんでした' : '')); C.render();
    });
  }

  /* ---- app.js の描き直しのあと ---- */
  function shell() { // 何が開いているかで、出すものを決める
    var pg = C && C.page(), w = !!pg || list; R.classList.toggle('w2d-win', w); R.classList.toggle('w2d-list', list && !pg); R.classList.toggle('w2d-full', !!FULL[pg]); R.classList.toggle('w2d-pan', !!panel && !w); wake();
  }
  function view(v) { box.hidden = v !== 'home'; R.classList.toggle('w2d-flow', v !== 'home'); if (v !== 'home') { panel = null; list = false; var x = $('w2d-panel'); if (x) x.parentNode.removeChild(x); closeMap(); R.classList.remove('w2d-win', 'w2d-full', 'w2d-list', 'w2d-pan'); } }
  function after(c) {
    C = c; if (!ui.act) build(); if (c.cont && c.cont !== cont) { cont = c.cont; street = null; A.x = 0; A.cam = undefined; baked = {}; people = []; }
    if (!npcAsked[cont] && !c.acting()) { npcAsked[cont] = 1; c.quietNpcs(); } people = c.npcs() || [];
    rows = null; collect(); var pg = c.page(), sc = $('scroll'), back = $('btn-back');
    if (pg === 'gear' || pg === 'shop') grid(sc); else { sc.classList.remove('w2d-bag'); if (pg) foot(sc); }
    if (pg || list) { back.hidden = false; if (!c.depth()) { back.textContent = '‹ 街へ'; } else if (c.depth() === 1) back.textContent = '‹ ' + (list ? '一覧' : panel ? panelName() : '街へ'); }
    ui.where.textContent = ''; var rv = c.region(); if (rv) { ui.where.appendChild(el('b', null, rv.name)); ui.where.appendChild(el('span', 'st', rv.state || '')); ui.where.appendChild(el('span', null, c.season())); if (rv.event) ui.where.appendChild(el('span', 'ev', rv.eventText)); }
    var s = rows.steps[0]; ui.step.hidden = !s || !!s && !s.why && /調べて/.test(s.title); if (s) { ui.step.textContent = ''; ui.step.appendChild(el('span', null, '次の一手')); ui.step.appendChild(el('b', null, s.title)); ui.step.title = s.why; }
    var bd = $('chat-badge'), old = ui.chat.querySelector('.w2d-dot'); if (old) ui.chat.removeChild(old); if (bd && !bd.hidden && bd.textContent) ui.chat.appendChild(el('span', 'w2d-dot', bd.textContent));
    old = ui.note.querySelector('.w2d-dot'); if (old) ui.note.removeChild(old); if (hot('note')) ui.note.appendChild(el('span', 'w2d-dot', '!'));
    ui.favs.classList.toggle('busy', c.acting()); if (panel) drawPanel(); else shell();
  }
  // 決めるボタンを、いつも窓の下に出す（スクロールしないと押せない形をなくす）
  var FOOT = { hunt: 1, boss: 1, tower: 1, strategy: 1, policy: 1, techniques: 1, afterDeath: 1, famSettings: 1 };
  function foot(sc) { if (!FOOT[C.page()]) return; var b = Array.prototype.slice.call(sc.children).filter(function (x) { return x.classList.contains('pad') && x.querySelector('.btn.pri'); }), f = b[b.length - 1]; if (f) f.classList.add('w2d-foot'); }
  // 戻る：一覧の一番上からは街へ
  $('btn-back').addEventListener('click', function () { if (C && !C.page() && list && !backing) { list = false; shell(); } }, false);
  var backing = false; $('btn-back').addEventListener('click', function () { backing = !!(C && C.page()); }, true);
  // 閉じる（窓の右上）
  var close = btn('w2d-x w2d-close', '閉じる', function () { list = false; panel = null; G.many = false; C.home(); }); $('bar-title').parentNode.appendChild(close);

  function scroll() { if (!C) return; var pg = C.page(), sc = $('scroll'); if (pg === 'gear' || pg === 'shop') grid(sc); else { sc.classList.remove('w2d-bag'); if (pg) foot(sc); else if (panel) drawPanel(); } } // 窓の中だけの描き直し（回数の切り替えなど）
  API.view = view; API.after = after; API.scroll = scroll; API.jump = jump; API.openPlace = openPlace; API.openMap = openMap; API._t = { A: A, step: step, paint: paint, hit: hit, get street() { return layout(); }, get near() { return near; }, get F() { return F; }, get rows() { return rows; }, get people() { return people; }, personP: personP, door: door, body: body, at: at, G: G, LOCK: LOCK, posC: posC };
  root.SeptinentW2D = API; fit();
})(typeof window !== 'undefined' ? window : globalThis);
