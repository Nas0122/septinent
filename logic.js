/*
 * セプティネント 画面の「決まりごと」だけ（DOM にもネットにも触れない）。
 * ブラウザでは window.SeptinentWeb、Node（テスト）では module.exports。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SeptinentWeb = api;
  else if (root && typeof root === 'object') root.SeptinentWeb = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var NAME_MAX = 10;                       // 名前は10文字以下（サーバーと同じ）
  var OPEN_INTERVAL_MS = 5 * 60 * 1000;    // 開いている間は5分ごとに open

  /* ---------- 名前（サーバーでも同じ確認をする。使えない言葉の確認はサーバーだけ） ---------- */
  function checkName(raw) {
    var errors = [];
    if (typeof raw !== 'string') return { ok: false, name: '', errors: ['名前を入れてください'] };
    var name = raw.trim();
    var len = Array.from(name).length;
    if (len < 1) errors.push('名前を入れてください');
    if (len > NAME_MAX) errors.push('名前は' + NAME_MAX + '文字以下にしてください（今は' + len + '文字）');
    if (/[#＃]/.test(name)) errors.push('# は使えません');
    if (/[\u0000-\u001f\u007f]/.test(name)) errors.push('使えない文字があります');
    return { ok: errors.length === 0, name: name, errors: errors };
  }

  /* ---------- メール・パスワード（送る前の簡単な確認） ---------- */
  function checkEmail(raw) {
    var v = typeof raw === 'string' ? raw.trim() : '';
    if (!v) return { ok: false, email: v, error: 'メールアドレスを入れてください' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, email: v, error: 'メールアドレスの形が正しくありません' };
    return { ok: true, email: v, error: null };
  }
  function checkPassword(raw) {
    if (typeof raw !== 'string' || raw.length === 0) return { ok: false, error: 'パスワードを入れてください' };
    if (raw.length < 6) return { ok: false, error: 'パスワードは6文字以上にしてください' };
    return { ok: true, error: null };
  }

  /* ---------- Supabase（ログイン）のエラーを日本語に ---------- */
  var AUTH_CODE_MESSAGES = {
    invalid_credentials: 'メールアドレスかパスワードが違います',
    email_not_confirmed: 'メールアドレスの確認がまだです。届いたメールのリンクを開いてください',
    user_already_exists: 'このメールアドレスはすでに登録されています。ログインしてください',
    email_exists: 'このメールアドレスはすでに登録されています。ログインしてください',
    weak_password: 'パスワードが弱すぎます。もっと長く、推測されにくいものにしてください',
    email_address_invalid: 'このメールアドレスは使えません',
    validation_failed: '入力の形が正しくありません',
    signup_disabled: '今は新規登録を受け付けていません',
    email_provider_disabled: '今はメールでのログインを受け付けていません',
    otp_disabled: '今はマジックリンクを受け付けていません',
    otp_expired: 'リンクの期限が切れたか、すでに使われています。もう一度送ってください',
    over_email_send_rate_limit: 'メールの送りすぎです。しばらく待ってからもう一度試してください',
    over_request_rate_limit: '回数が多すぎます。しばらく待ってからもう一度試してください',
    session_expired: 'ログインの期限が切れました。もう一度ログインしてください',
    session_not_found: 'ログインの期限が切れました。もう一度ログインしてください',
    refresh_token_not_found: 'ログインの期限が切れました。もう一度ログインしてください',
    user_not_found: 'このメールアドレスは登録されていません',
    access_denied: 'ログインできませんでした。もう一度試してください'
  };
  var AUTH_TEXT_MESSAGES = [
    [/invalid login credentials/i, 'invalid_credentials'],
    [/email not confirmed/i, 'email_not_confirmed'],
    [/already (been )?registered|already exists/i, 'user_already_exists'],
    [/password should be|weak password/i, 'weak_password'],
    [/rate limit|too many requests|security purposes/i, 'over_request_rate_limit'],
    [/signups? not allowed|signup is disabled/i, 'signup_disabled'],
    [/expired|invalid.*(link|token)/i, 'otp_expired'],
    [/invalid.*email|email.*invalid/i, 'email_address_invalid']
  ];
  function authErrorMessage(err) {
    if (!err) return null;
    var code = err.code || err.error_code || null;
    if (code && AUTH_CODE_MESSAGES[code]) return AUTH_CODE_MESSAGES[code];
    var msg = String(err.message || err.error_description || '');
    for (var i = 0; i < AUTH_TEXT_MESSAGES.length; i++) {
      if (AUTH_TEXT_MESSAGES[i][0].test(msg)) return AUTH_CODE_MESSAGES[AUTH_TEXT_MESSAGES[i][1]];
    }
    if (err.name === 'AuthRetryableFetchError' || err.status === 0 || /fetch|network/i.test(msg)) return 'つながりませんでした。通信の状態を確かめて、もう一度試してください';
    return 'ログインでうまくいかないことがありました。もう一度試してください';
  }

  // 新規登録の結果：signed_in（確認なしで入れた）/ confirm_email（確認メールを送った）/ already_registered
  function signUpOutcome(data) {
    if (data && data.session) return 'signed_in';
    var u = data && data.user;
    // 確認済みのアドレスで登録し直すと、エラーにならず identities が空で返る（アドレスの有無を隠す仕組み）
    if (u && Array.isArray(u.identities) && u.identities.length === 0) return 'already_registered';
    return 'confirm_email';
  }

  // マジックリンク・確認メールから戻ったときの URL の #error=… / ?error=…
  function authErrorFromUrl(href) {
    var s = String(href || '');
    var parts = [];
    var h = s.indexOf('#'); if (h >= 0) parts.push(s.slice(h + 1));
    var q = s.indexOf('?'); if (q >= 0) parts.push(s.slice(q + 1, h > q ? h : undefined));
    for (var i = 0; i < parts.length; i++) {
      var p = new URLSearchParams(parts[i]);
      if (p.get('error') || p.get('error_code')) {
        return authErrorMessage({ code: p.get('error_code') || p.get('error'), message: p.get('error_description') || '' });
      }
    }
    return null;
  }

  // メールのリンクで戻ってくる先＝このページ（# や ? は付けない）
  function redirectUrl(href) {
    var u = new URL(href);
    return u.origin + u.pathname;
  }

  /* ---------- サーバー（septinent-api）のエラーを日本語に ---------- */
  var API_MESSAGES = {
    unauthorized: 'ログインの期限が切れました。もう一度ログインしてください',
    origin_not_allowed: 'このページのアドレスはまだサーバーに許可されていません',
    bad_json: '送った中身が正しくありません',
    bad_args: '選んだ内容が正しくありません。選び直してください',
    unknown_action: 'サーバーが知らない操作です',
    name_required: '先に名前を決めてください',
    already_named: '名前はもう決まっています',
    name_full: 'この名前は番号がいっぱいです。別の名前にしてください',
    already_started: 'キャラクターはもういます',
    no_character: 'キャラクターがまだいません',
    dead: 'キャラクターは亡くなっています',
    busy: 'ほかの更新と重なりました。もう一度試してください',
    internal: 'サーバーでうまくいかないことがありました。少し待ってからもう一度試してください',
    network: 'つながりませんでした。通信の状態を確かめて、もう一度試してください'
  };
  function apiErrorMessage(code, message, status) {
    if (code === 'bad_name') return message ? String(message) : '使えない名前です'; // サーバーの文はもとから日本語
    if (code && API_MESSAGES[code]) return API_MESSAGES[code];
    if (status === 401) return API_MESSAGES.unauthorized;
    if (status === 403) return API_MESSAGES.origin_not_allowed;
    if (status >= 500) return API_MESSAGES.internal;
    return 'うまくいきませんでした（' + (code || status || '不明') + '）。もう一度試してください';
  }

  /* ---------- どの画面を出すか ---------- */
  // st = { authReady, session, open（最後の open の返事）, openError }
  function decideView(st) {
    if (!st || !st.authReady) return 'loading';
    if (!st.session) return 'login';
    var o = st.open;
    if (!o) return st.openError ? 'error' : 'loading';
    if (o.needsName || !o.player) return 'name';
    if (!o.character) return 'create';
    if (o.needsNextLife || o.character.alive === false) return 'nextLife';
    return 'home';
  }

  function shouldRefresh(lastOpenMs, nowMs, intervalMs) {
    if (typeof lastOpenMs !== 'number' || !isFinite(lastOpenMs)) return true;
    return nowMs - lastOpenMs >= (intervalMs || OPEN_INTERVAL_MS);
  }

  /* ---------- キャラ作りの選択肢（E = window.Septinent） ---------- */
  function percentText(share) {
    if (typeof share !== 'number' || !isFinite(share)) return '—';
    var p = share * 100;
    return (p < 10 ? Math.round(p * 10) / 10 : Math.round(p)) + '%';
  }
  function continentOptions(E) {
    return E.CONTINENTS.map(function (c) { return { id: c.id, name: c.name, terrain: c.terrain, strength: c.strength }; });
  }
  function raceOptions(E, continentId) {
    return E.continentRaceShares(continentId).map(function (r) {
      var race = E.getRace(r.race);
      var aff = E.AFFINITY[r.affinity];
      return { id: r.race, name: r.name, share: r.share, shareText: percentText(r.share), affinity: r.affinity,
        affinityLabel: aff ? aff.label : r.affinity, lifespan: race ? race.lifespan : null,
        power: r.power ? { name: r.power.name, text: r.power.text } : null };
    });
  }
  function checkCreateChoice(E, choice) {
    var errors = [];
    var c = choice || {};
    if (!c.continent || !E.getContinent(c.continent)) errors.push('大陸を選んでください');
    if (!c.race || !E.getRace(c.race)) errors.push('種族を選んでください');
    if (c.sex !== 'male' && c.sex !== 'female') errors.push('性別を選んでください');
    return { ok: errors.length === 0, errors: errors };
  }

  /* ---------- ホームに出す中身 ---------- */
  function fmtInt(n) { return typeof n === 'number' && isFinite(n) ? Math.floor(n).toLocaleString('ja-JP') : '—'; }
  function fmt1(n) { return typeof n === 'number' && isFinite(n) ? (Math.round(n * 10) / 10).toFixed(1) : '—'; }
  function characterView(E, open) {
    var ch = open && open.character;
    if (!ch) return null;
    var race = E.getRace(ch.race), cont = E.getContinent(ch.continent);
    var status = typeof ch.status === 'number' && E.STATUSES[ch.status] ? E.STATUSES[ch.status].name : null;
    var facts = [
      ['家名', ch.familyName || '—'],
      ['種族', race ? race.name : String(ch.race || '—')],
      ['性別', ch.sex === 'male' ? '男性' : (ch.sex === 'female' ? '女性' : '—')],
      ['大陸', cont ? cont.name : String(ch.continent || '—')],
      ['年齢', fmtInt(ch.age) + '歳'],
      ['寿命', fmtInt(ch.lifespan) + '年'],
      ['銀貨', fmtInt(ch.money)],
      ['体調', fmtInt(ch.health) + ' / 100']
    ];
    if (status) facts.push(['身分', status]);
    var abilities = E.ABILITIES.map(function (a) {
      var v = ch.abilities && ch.abilities[a.id] ? ch.abilities[a.id] : null;
      var cur = v ? v.cur : null, cap = v ? v.cap : null;
      var ratio = cur !== null && cap > 0 ? Math.max(0, Math.min(1, cur / cap)) : 0;
      return { id: a.id, name: a.name, cur: cur, cap: cap, text: fmt1(cur) + ' / ' + fmt1(cap), ratio: ratio };
    });
    return { display: open.player ? open.player.display : ch.name, facts: facts, abilities: abilities,
      deathCause: ch.alive === false ? (ch.deathCause || '不明') : null };
  }

  /* =====================================================================
   * 工程9：本番の画面（見本どおりの並び）で使う決まりごと
   * ===================================================================== */

  /* ---------- 書式 ---------- */
  function fmtSigned(n, digits) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    var d = typeof digits === 'number' ? digits : 1, m = Math.pow(10, d);
    var v = Math.round(n * m) / m;
    if (v === 0) return '±0';
    var s = Math.abs(v).toLocaleString('ja-JP', { maximumFractionDigits: d });
    return (v > 0 ? '+' : '−') + s;
  }
  // 残り時間（ミリ秒）→「5時間」「42分」「まもなく」
  function fmtLeft(ms) {
    if (typeof ms !== 'number' || !isFinite(ms)) return '';
    if (ms < 60 * 1000) return 'まもなく';
    var min = Math.floor(ms / 60000);
    if (min < 60) return min + '分';
    var h = Math.floor(min / 60);
    return h + '時間' + (h < 3 && min % 60 >= 1 ? (min % 60) + '分' : '');
  }
  function sexName(s) { return s === 'male' ? '男' : (s === 'female' ? '女' : '—'); }
  function raceNameOf(E, id) { var r = E.getRace(id); return r ? r.name : String(id || '—'); }
  function continentNameOf(E, id) { var c = E.getContinent(id); return c ? c.name : String(id || '—'); }
  function fullName(ch) { return ch ? ((ch.familyName ? ch.familyName + '・' : '') + (ch.name || '')) : ''; }
  function causeText(c) { return c === 'battle' ? '戦い' : (c ? String(c) : '不明'); }

  /* ---------- 技能の10段階（src/engine.js の SKILL_STAGE_THRESHOLDS と同じ。テストで照らす） ---------- */
  var SKILL_CUTS = [0, 18, 35, 51, 68, 84, 99, 115, 129, 144];
  var SKILL_NAMES = ['見習い', '駆け出し', '一人前', '中堅', '熟練', '手練れ', '達人', '名人', '英傑', '伝説'];
  function skillStage(value) {
    var v = typeof value === 'number' && isFinite(value) ? value : 0, s = 0;
    for (var i = 0; i < SKILL_CUTS.length; i++) if (v >= SKILL_CUTS[i]) s = i;
    return { index: s, name: SKILL_NAMES[s] };
  }

  /* ---------- 12角形のレーダー（見本と同じ寸法：320×300、中心 160,150、半径 105、外周 = 160） ---------- */
  var RADAR = { width: 320, height: 300, cx: 160, cy: 150, r: 105, max: 160, labelGap: 22 };
  function r1(x) { return Math.round(x * 10) / 10; }
  function radarPoint(i, n, radius) {
    var a = (-90 + i * 360 / n) * Math.PI / 180;
    return [r1(RADAR.cx + radius * Math.cos(a)), r1(RADAR.cy + radius * Math.sin(a))];
  }
  // items = [{ name, value }]（12個）。rings は技能の段階の区切り（18〜144）と外周
  function radarGeometry(items) {
    var n = items.length;
    var ring = function (radius) { return items.map(function (_, i) { return radarPoint(i, n, radius).join(','); }).join(' '); };
    var cuts = SKILL_CUTS.slice(1).concat([RADAR.max]);
    return {
      width: RADAR.width, height: RADAR.height, cx: RADAR.cx, cy: RADAR.cy,
      rings: cuts.map(function (v, i) { return { value: v, points: ring(RADAR.r * v / RADAR.max), outer: i === cuts.length - 1 }; }),
      axes: items.map(function (_, i) { var p = radarPoint(i, n, RADAR.r); return { x: p[0], y: p[1] }; }),
      poly: items.map(function (it, i) {
        var v = typeof it.value === 'number' && isFinite(it.value) ? Math.max(0, Math.min(it.value, RADAR.max)) : 0;
        return radarPoint(i, n, RADAR.r * v / RADAR.max).join(',');
      }).join(' '),
      labels: items.map(function (it, i) { var p = radarPoint(i, n, RADAR.r + RADAR.labelGap); return { x: p[0], y: p[1], text: it.name + ' ' + fmtInt(it.value) }; })
    };
  }
  // 技能（工程10からサーバーが character.skills に「技能の値＝今までの最高と受け継いだ値の高いほう」と段階を返す）。
  // 古い返事（skills なし）のときだけ今の能力の値で見る
  function skillOf(ch, id) {
    var sk = ch && ch.skills && ch.skills[id];
    var cur = ch && ch.abilities && ch.abilities[id] ? ch.abilities[id].cur : 0;
    if (sk && typeof sk.value === 'number') {
      var idx = typeof sk.stage === 'number' ? sk.stage : skillStage(sk.value).index;
      return { value: sk.value, index: idx, name: sk.name || SKILL_NAMES[idx], cur: cur, fromServer: true };
    }
    var st = skillStage(cur);
    return { value: cur, index: st.index, name: st.name, cur: cur, fromServer: false };
  }
  // 能力を系統ごとに（棒の長さは 144＝伝説 を満タンにする）。段階・棒・数字は技能の値、cur は今の能力の値
  function abilityGroups(E, ch) {
    var groups = E.ABILITY_GROUPS.map(function (g) { return { id: g.id, name: g.name, items: [] }; });
    E.ABILITIES.forEach(function (a) {
      var sk = skillOf(ch, a.id), v = sk.value;
      var g = groups.filter(function (x) { return x.id === a.group; })[0];
      if (g) g.items.push({ id: a.id, name: a.name, value: v, valueText: fmtInt(v), stage: sk.name, stageIndex: sk.index,
        cur: sk.cur, curText: fmtInt(sk.cur), fromServer: sk.fromServer,
        ratio: Math.max(0, Math.min(1, v / SKILL_CUTS[SKILL_CUTS.length - 1])) });
    });
    return groups.filter(function (g) { return g.items.length; });
  }
  // レーダーの輪は技能の段階なので、点も技能の値で打つ
  function radarItems(E, ch) {
    return E.ABILITIES.map(function (a) { return { name: a.name, value: skillOf(ch, a.id).value }; });
  }

  /* ---------- 画面の行き先（下のタブ4つ＋その中のページ） ---------- */
  var TABS = [
    { id: 'home', label: 'ホーム' }, { id: 'act', label: '行動' }, { id: 'fam', label: '家族' }, { id: 'more', label: 'その他' }
  ];
  var PAGES = {
    pending: { tab: 'home', title: '保留中の選択' }, offline: { tab: 'home', title: '留守のあいだ' },
    abilities: { tab: 'home', title: '能力と技能' }, records: { tab: 'home', title: 'できごとの記録' },
    train: { tab: 'act', title: '修行' }, request: { tab: 'act', title: '依頼' }, tower: { tab: 'act', title: '塔' },
    policy: { tab: 'act', title: '留守の方針' },
    spouse: { tab: 'fam', title: '配偶者' }, kids: { tab: 'fam', title: '子ども' }, board: { tab: 'fam', title: '相手募集中' },
    npcs: { tab: 'fam', title: '街の人々' }, npc: { tab: 'fam', title: '人物' }, famSettings: { tab: 'fam', title: '家族の設定' },
    afterDeath: { tab: 'more', title: '死後の設定' }, notify: { tab: 'more', title: '通知' }, blocks: { tab: 'more', title: 'ブロックした人' }
  };
  function tabLabel(id) { for (var i = 0; i < TABS.length; i++) if (TABS[i].id === id) return TABS[i].label; return ''; }
  function initialUi() { return { tab: 'home', stack: [] }; }
  function uiGoTab(ui, tab) { return { tab: tabLabel(tab) ? tab : 'home', stack: [] }; }
  function uiOpen(ui, page, arg) {
    if (!PAGES[page]) return ui;
    var stack = PAGES[page].tab === ui.tab ? ui.stack.slice() : [];
    stack.push({ page: page, arg: arg === undefined ? null : arg });
    return { tab: PAGES[page].tab, stack: stack };
  }
  function uiBack(ui) { return { tab: ui.tab, stack: ui.stack.slice(0, -1) }; }
  function uiCurrent(ui) { return ui && ui.stack.length ? ui.stack[ui.stack.length - 1] : null; }
  // ctx = { towerName, continentName, npcName }：名前が変わるページの題
  function pageTitle(page, ctx) {
    ctx = ctx || {};
    if (page === 'tower' && ctx.towerName) return ctx.towerName;
    if (page === 'npcs' && ctx.continentName) return ctx.continentName + 'の人々';
    if (page === 'npc' && ctx.npcName) return ctx.npcName;
    return PAGES[page] ? PAGES[page].title : '';
  }
  // 上の帯：題・戻るボタンの文字（ページを開いていないときは null）
  function barInfo(ui, ctx) {
    var cur = uiCurrent(ui);
    if (!cur) return { title: tabLabel(ui.tab), back: null, center: false };
    var prev = ui.stack.length > 1 ? ui.stack[ui.stack.length - 2] : null;
    return { title: pageTitle(cur.page, ctx), back: prev ? pageTitle(prev.page, ctx) : tabLabel(ui.tab), center: true };
  }
  // 上4割（演出の場所）に入るもの
  function stageLabel(ui) {
    var cur = uiCurrent(ui);
    if (cur && cur.page === 'tower') return '戦闘が入る場所';
    if (ui.tab === 'act') return '修行や依頼の場面が入る場所';
    if (ui.tab === 'fam') return '家族の場面が入る場所';
    return '地図が入る場所';
  }

  /* ---------- 暦（塔暦の年と季節） ---------- */
  var SEASONS = ['春', '夏', '秋', '冬'];
  function seasonName(progress) {
    var p = typeof progress === 'number' && isFinite(progress) ? progress - Math.floor(progress) : 0;
    return SEASONS[Math.min(3, Math.floor(p * 4))];
  }
  // 塔暦の年の書き方（12-18 本人「塔暦1から」）。1より前（最初の世代の生まれ年など）は「塔暦前N年」
  function yearText(y) {
    if (typeof y !== 'number' || !isFinite(y)) return '';
    return y >= 1 ? '塔暦' + y + '年' : '塔暦前' + (1 - y) + '年';
  }
  // キャラの年（生まれ年＋年齢。できごとの記録の年はこちら）
  function towerYear(ch) {
    if (!ch || typeof ch.birthYear !== 'number' || typeof ch.age !== 'number') return null;
    return ch.birthYear + ch.age;
  }
  // みんなで同じ暦（工程10からサーバーの calendar。⚠ 起点の年はサーバーの仮の値）。古い返事なら キャラの年＋1年の進み
  function worldCalendar(open) {
    var c = open && open.calendar;
    if (c && typeof c.towerYear === 'number') {
      return { year: c.towerYear, season: c.seasonName || seasonName(c.progress), shared: true, provisional: !!c.provisional };
    }
    var ch = open && open.character, st = open && open.status, y = towerYear(ch);
    return { year: y, season: st && typeof st.gameYearProgress === 'number' ? seasonName(st.gameYearProgress) : '', shared: false, provisional: true };
  }
  function calendarText(E, open) {
    var ch = open && open.character;
    if (!ch) return '';
    var c = worldCalendar(open);
    return (c.year === null ? '' : yearText(c.year) + (c.season ? ' ' + c.season : '') + '・') + continentNameOf(E, ch.continent);
  }
  // 住んでいる大陸の今の出来事（サーバーの world）。なければ「目立った出来事なし」
  function worldLine(E, open) {
    var ch = open && open.character, w = open && open.world;
    if (!ch) return '';
    var ev = w && w[ch.continent];
    return continentNameOf(E, ch.continent) + '・' + (ev && ev.name ? ev.name : '目立った出来事なし');
  }

  /* ---------- 行動力（返事のあとも時間で戻る分を画面で足す） ---------- */
  function liveActionPoints(status, nowMs, stepMs) {
    if (!status || typeof status.actionPoints !== 'number') return null;
    var max = typeof status.maxActionPoints === 'number' ? status.maxActionPoints : 72;
    var step = stepMs || 10 * 60 * 1000, p = status.actionPoints;
    if (p < max && typeof status.nextRecoveryMs === 'number' && nowMs >= status.nextRecoveryMs) {
      p += 1 + Math.floor((nowMs - status.nextRecoveryMs) / step);
    }
    return { points: Math.min(max, p), max: max };
  }

  /* ---------- 保留中の選択（成人の儀＋ログイン中に出た選択肢） ---------- */
  function pendingItems(open, nowMs) {
    var out = [], ch = open && open.character, st = open && open.status;
    if (ch && ch.pendingEvent) {
      var pe = ch.pendingEvent;
      out.push({ uid: pe.id, title: pe.title, text: pe.text, options: (pe.options || []).slice(), expiresAtMs: null, leftText: null });
    }
    ((st && st.pending) || []).forEach(function (x) {
      var left = typeof x.expiresAtMs === 'number' ? Math.max(0, x.expiresAtMs - nowMs) : null;
      out.push({ uid: x.uid, title: x.title, text: x.text, options: (x.options || []).slice(), expiresAtMs: x.expiresAtMs,
        leftText: left === null ? null : fmtLeft(left) });
    });
    return out;
  }

  /* ---------- 留守のあいだ（open の reports と、操作の返事の report をまとめる） ---------- */
  // reports = [{ id, createdMs, report }]
  function offlineSummary(reports, charId) {
    var years = 0, diffs = {}, names = {}, order = [], events = [], nextLives = 0;
    (reports || []).forEach(function (r) {
      var rep = r && r.report;
      if (!rep) return;
      years += rep.yearsAdvanced || 0;
      (rep.lives || []).forEach(function (life) {
        if (charId && life.charId && life.charId !== charId && life.alive) return;
        (life.abilities || []).forEach(function (a) {
          if (!(a.id in diffs)) { diffs[a.id] = 0; names[a.id] = a.name; order.push(a.id); }
          diffs[a.id] += a.diff || 0;
        });
      });
      (rep.events || []).forEach(function (e) { events.push({ when: yearText(e.year) + '・' + e.age + '歳', text: e.text, type: e.type }); });
      nextLives += (rep.nextLives || []).length;
    });
    var abilities = order.map(function (id) { return { id: id, name: names[id], diff: r1(diffs[id]), text: fmtSigned(diffs[id]) }; })
      .filter(function (a) { return Math.abs(a.diff) >= 0.1; });
    return { years: years, abilities: abilities, events: events.reverse(), nextLives: nextLives,
      empty: !years && !abilities.length && !events.length };
  }

  /* ---------- できごとの記録（キャラの log。新しい順） ---------- */
  function logItems(ch) {
    if (!ch) return [];
    return (ch.log || []).slice().reverse().map(function (x) {
      var y = typeof ch.birthYear === 'number' && typeof x.age === 'number' ? yearText(ch.birthYear + x.age) + '・' : '';
      return { when: y + fmtInt(x.age) + '歳', text: String(x.text || '') };
    });
  }

  /* ---------- 行動（修行・依頼・塔）と留守の方針 ---------- */
  function abilityNames(E, ids) { return (ids || []).map(function (id) { var a = E.ABILITIES.filter(function (x) { return x.id === id; })[0]; return a ? a.name : id; }); }
  function policyNote(E, p) {
    var parts = [];
    var f = abilityNames(E, p.focus);
    if (f.length) parts.push(f.join('・') + 'が伸びやすい');
    if (p.action === 'request') parts.push('銀貨');
    if (p.action === 'tower') parts.push('塔の迷宮');
    if (p.combat && p.action !== 'tower') parts.push('戦いあり');
    if (!parts.length) parts.push(p.alloc === 'auto' ? 'おまかせ' : '全体が少しずつ');
    return parts.join('・');
  }
  function policyName(E, id) { var p = E.getPolicy(id); return p ? p.name : String(id); }
  // status.availablePolicies（今の志で選べる方針）から、行動力で使えるものを種類ごとに
  function actionLists(E, status) {
    var out = { train: [], request: [], tower: null, all: [] };
    ((status && status.availablePolicies) || []).forEach(function (id) {
      var p = E.getPolicy(id);
      if (!p) return;
      var item = { id: p.id, name: p.name, note: policyNote(E, p), combat: !!p.combat, action: p.action };
      out.all.push(item);
      if (p.action === 'train') out.train.push(item);
      else if (p.action === 'request') out.request.push(item);
      else if (p.action === 'tower') out.tower = item;
    });
    return out;
  }
  // spend_action の返事の result.action → 1行の文
  function actionResultText(E, res) {
    if (!res) return '';
    var parts = [];
    E.ABILITIES.forEach(function (a) {
      var g = res.gains && res.gains[a.id];
      if (typeof g === 'number' && Math.abs(g) >= 0.005) parts.push(a.name + fmtSigned(g, 2));
    });
    if (res.money) parts.push('銀貨' + fmtSigned(res.money, 0));
    if (res.fame) parts.push('名声' + fmtSigned(res.fame));
    (res.tower || []).forEach(function (t) {
      if (t.blocked || t.atTop) return;
      if (t.to >= t.from) parts.push(t.from + '階から' + t.to + '階まで登った' + (t.newRecord ? '（自己最高）' : ''));
      if (t.lost) parts.push(t.lostFloor + '階で敗れ、瀕死で戻った');
      if (t.reachedTop) parts.push('最上階に着いた');
    });
    if (res.defeated && !res.tower) parts.push('戦いに敗れた');
    if (res.died) parts.push('亡くなった');
    if (res.items) parts.push('成長の秘薬を手に入れた');
    return policyName(E, res.policy) + '：' + (parts.length ? parts.join('、') : '目に見える変化はなかった');
  }
  var TOWER_BLOCKED = {
    dead: '亡くなっています', sleeping: '眠っているあいだは登れません',
    near_death: '瀕死のあいだは登れません（体調が戻るのを待ちます）', not_adult: '成人の儀で志を選ぶと登れます'
  };
  function towerView(status) {
    var t = status && status.tower;
    if (!t) return null;
    return { name: t.towerName || '塔', highest: t.highestFloor || 0, floors: t.floors, next: t.nextFloor,
      percent: typeof t.nextWinPercent === 'number' ? t.nextWinPercent : null, danger: t.nextDanger,
      canClimb: !!t.canClimb, blockedText: t.canClimb ? null : (TOWER_BLOCKED[t.blockedBy] || '今は登れません'),
      reachedTop: !!t.reachedTop, topTitle: t.topTitle || null, towerId: t.towerId };
  }
  // 方針を選ぶ：2つまで。選んである方針を押すと外す。3つ目は2つ目と入れ替える
  function policyToggle(sel, id) {
    var s = (sel || []).slice(), at = s.indexOf(id);
    if (at >= 0) { s.splice(at, 1); return s; }
    if (s.length < 2) s.push(id); else s[1] = id;
    return s;
  }
  function buildPolicy(sel, share1) {
    var s = sel || [];
    if (!s.length) return null;
    if (s.length === 1) return [{ id: s[0], share: 100 }];
    var a = Math.round(Number(share1));
    if (!isFinite(a)) a = 50;
    a = Math.max(1, Math.min(99, a));
    return [{ id: s[0], share: a }, { id: s[1], share: 100 - a }];
  }
  function policyText(E, policy) {
    if (!policy || !policy.length) return '—';
    return policy.map(function (x) { return policyName(E, x.id).replace(/（.*）$/, '') + ' ' + x.share + '%'; }).join('・');
  }

  /* ---------- 家族 ---------- */
  var SPOUSE_SEX_LABELS = { opposite: '異性', same: '同性', male: '男性', female: '女性', any: 'どちらでも' };
  var SPOUSE_KIND_LABELS = { player: 'プレイヤー', named: '街の人（ネームド）', normal: 'NPC' };
  // 孤児の引き取りと養子の銀貨（src/family.js の ADOPTION と同じ。テストで照らす）。贈り物の値段（src/npcs.js の giftPrice）
  var ADOPTION_COST = 800, ADOPTION_HEIR_EXTRA = 1200;
  function giftPrice(rank) { return Math.round(20 * (rank + 1) * (rank + 1)); }
  function childId(c, i) { return c.childId || ('c' + (i + 1)); }
  function childrenView(E, ch) {
    if (!ch) return { list: [], max: 0, count: 0 };
    var list = (ch.children || []).map(function (c, i) {
      var note = [sexName(c.sex), raceNameOf(E, c.race), fmtInt(c.age) + '歳'];
      if (c.adoptedHeir) note.push('養子'); else if (c.adopted) note.push('引き取った子');
      if (c.unavailable === 'npc') note.push('NPCとして暮らす');
      if (c.unavailable === 'taken') note.push('ほかの人生に移った');
      return { id: childId(c, i), personId: c.personId || null, name: c.name || '（名前はまだ）', note: note.join('・'), age: c.age };
    });
    return { list: list, count: list.length, max: typeof E.maxChildrenFor === 'function' ? E.maxChildrenFor(ch.race) : null };
  }
  function itemCount(ch, id) { return ch && ch.inventory && ch.inventory[id] ? ch.inventory[id] : 0; }
  function isSameSexCouple(ch) { return !!(ch && ch.married && ch.spouse && ch.spouse.sex && ch.spouse.sex === ch.sex); }
  function spouseView(E, ch) {
    if (!ch || !ch.married || !ch.spouse) return null;
    var s = ch.spouse;
    return { name: s.name || '—', race: raceNameOf(E, s.race), sex: sexName(s.sex), kind: SPOUSE_KIND_LABELS[s.kind] || 'NPC',
      familyName: ch.marriageFamilyName || ch.familyName || '—', isPlayer: s.kind === 'player' };
  }
  // 掲示板の1件
  function boardEntryText(E, e) {
    return (e.familyName ? e.familyName + '・' : '') + e.name + '　' + raceNameOf(E, e.race) + '・' + sexName(e.sex) + '・' + fmtInt(e.age) + '歳・' + continentNameOf(E, e.continent);
  }

  /* ---------- 亡くなったあと（次の人生） ---------- */
  function deathHeadline(E, ch) {
    if (!ch) return null;
    var y = towerYear(ch);
    return { when: y === null ? '' : yearText(y), title: fullName(ch) + 'は' + fmtInt(ch.age) + '歳で生涯を終えた',
      sub: causeText(ch.deathCause) + '・最後の階級 ' + (ch.rank && ch.rank.name ? ch.rank.name : '—') };
  }
  // candidates = heir_candidates の返事の result.candidates
  function nextLifeChoices(E, ch, candidates) {
    var hasItem = itemCount(ch, E.GROWTH_ITEM_ID || 'growth_elixir') > 0;
    var heirs = (candidates || []).map(function (c) {
      var note = [sexName(c.sex), raceNameOf(E, c.race), fmtInt(c.age) + '歳'];
      if (c.adoptedHeir) note.push('養子'); else if (c.adopted) note.push('引き取った子');
      if (!c.eligible && c.needsGrowthItem) note.push(hasItem ? '成長の秘薬で12歳に' : '12歳未満（成長の秘薬が要る）');
      return { personId: c.personId, name: c.name || '（名前はまだ）', note: note.join('・'), eligible: !!c.eligible,
        useGrowthItem: !c.eligible && !!c.needsGrowthItem && hasItem, usable: !!c.eligible || (!!c.needsGrowthItem && hasItem) };
    });
    var usable = heirs.filter(function (h) { return h.usable && h.personId; });
    var rebirth = typeof E.getRebirthSilverShare === 'function' ? E.getRebirthSilverShare() : E.REBIRTH_SILVER_SHARE;
    return { heirs: heirs, usable: usable, anyEligible: heirs.some(function (h) { return h.eligible; }), showOrphan: usable.length === 0,
      descendantShareText: percentText(E.DESCENDANT_SILVER_SHARE), rebirthShareText: percentText(rebirth) };
  }
  // choose_next_life に送る中身
  function nextLifeParams(kind, opts) {
    opts = opts || {};
    if (kind === 'heir') return { mode: 'descendant', childPersonId: opts.personId, useGrowthItem: !!opts.useGrowthItem };
    if (kind === 'auto') return { mode: 'descendant' };
    if (kind === 'orphan') return { mode: 'descendant', race: opts.race || undefined, continent: opts.continent || undefined };
    if (kind === 'rebirth') return { mode: 'rebirth', race: opts.race || undefined, continent: opts.continent || undefined };
    return null;
  }
  function afterDeathText(E, ad) {
    if (!ad) return '子孫に移る';
    if (ad.mode === 'rebirth') return '転生する' + (ad.rebirthRace ? '（' + raceNameOf(E, ad.rebirthRace) + '）' : '');
    return '子孫に移る';
  }

  /* ---------- サーバーのエラー（工程9で増えた分） ---------- */
  var API_MESSAGES_MORE = {
    no_action_points: '行動力がありません。10分に1回戻ります',
    cannot_climb: '今は塔に登れません',
    not_enough_silver: '銀貨が足りません',
    too_young: 'まだ若すぎます（結婚は16歳から）',
    already_married: 'すでに結婚しています',
    not_married: '結婚していません',
    not_on_board: '相手は掲示板に載っていません',
    blocked: 'この人とはやり取りできません',
    duplicate_proposal: 'この人にはもう申し込んでいます',
    not_pending: 'この申し込みはもう終わっています',
    unknown_proposal: 'この申し込みは見つかりません',
    unknown_character: 'この人は見つかりません',
    same_player: '自分には申し込めません',
    not_current_life: 'この人生では行えません',
    other_continent: '同じ大陸にいる人だけです',
    limit_this_year: 'この1年でできる回数をこえました',
    conditions_not_met: '結婚の条件がそろっていません',
    npc_dead: 'この人はもういません',
    unknown_npc: 'この人は見つかりません',
    too_many_children: '子どもはもう上限の人数です',
    not_same_sex_couple: '養子は同性の夫婦だけが迎えられます',
    bad_sex: '性別を選んでください',
    not_a_candidate: 'この子には移れません',
    too_young_needs_growth_item: 'この子はまだ12歳未満です（成長の秘薬が要ります）',
    still_alive: 'まだ生きています',
    already_moved_on: 'もう次の人生に移っています',
    no_custody: '引き取りの決めごとはありません',
    custody_closed: '引き取りはもう決まりました',
    partner_not_inactive: '相手はまだゲーム30年たっていません',
    cannot_marry: '今は結婚できません',
    not_yours: '自分のものではありません',
    unknown_marriage: 'この結婚の記録は見つかりません',
    not_active: 'この結婚はもう終わっています',
    // 工程10 チャット・フレンド
    rate_limited: '続けて送りすぎです。10秒に3回までです。少し待ってください',
    banned_word: '使えない言葉が入っています',
    too_long: '発言は40文字までです',
    empty_body: '発言を入れてください',
    bad_body: '使えない文字があります',
    not_your_continent: '住んでいる大陸の部屋だけで話せます',
    not_friend: 'フレンドではありません',
    already_friends: 'もうフレンドです',
    already_requested: 'この人にはもう申請しています（返事待ち）',
    friend_limit: 'フレンドは50人までです',
    friend_limit_other: '相手のフレンドがいっぱいです',
    you_blocked: 'ブロックしている人です。ブロック一覧で解除してから申請してください',
    self: '自分には申請できません',
    not_found: '見つかりませんでした'
  };
  var API_PASS_MESSAGE = { bad_name: 1, bad_policy: 1, bad_after_death: 1, bad_family_name: 1 }; // サーバーの文がもとから日本語
  function apiErrorMessage2(code, message, status) {
    if (API_PASS_MESSAGE[code] && message) return String(message);
    if (code === 'bad_args' && /not enough silver/i.test(String(message || ''))) return API_MESSAGES_MORE.not_enough_silver;
    if (code && API_MESSAGES_MORE[code]) return API_MESSAGES_MORE[code];
    return apiErrorMessage(code, message, status);
  }


  /* ---------- 工程10 チャット ---------- */
  var CHAT_MAX = 40;                    // 1回の発言（サーバーと同じ）
  var CHAT_KEEP_MS = 7 * 24 * 3600 * 1000;
  var CHAT_CACHE_MAX = 200;             // 1つの部屋で画面に持っておく発言の数
  // 部屋のタブ。live = 段階①で使える部屋
  function chatRooms(E, ch) {
    return [
      { id: 'server', label: 'サーバー', live: true },
      { id: 'cont', label: ch ? continentNameOf(E, ch.continent) : '大陸', live: true },
      { id: 'guild', label: 'ギルド（段階②）', live: false },
      { id: 'market', label: '市場（段階②）', live: false },
      { id: 'friend', label: 'フレンド', live: true }
    ];
  }
  // 画面の部屋 → サーバーに送る { room, continent?, friend? }（使えない部屋は null）
  function chatRoomParams(roomId, ch, friendKey) {
    if (roomId === 'server') return { room: 'server' };
    if (roomId === 'cont') return ch && ch.continent ? { room: 'continent', continent: ch.continent } : null;
    if (roomId === 'friend') return friendKey ? { room: 'friend', friend: friendKey } : null;
    return null;
  }
  // 画面に持っておく発言の置き場の鍵
  function chatCacheKey(params) {
    if (!params) return null;
    return params.room === 'continent' ? 'continent:' + params.continent : (params.room === 'friend' ? 'friend:' + params.friend : 'server');
  }
  // Realtime（postgres_changes）の絞り込み（列=eq.値 の1つだけ）
  function realtimeFilter(params) {
    if (!params) return null;
    if (params.room === 'continent') return 'continent=eq.' + params.continent;
    if (params.room === 'friend') return 'room=eq.friend';   // フレンドの部屋はまとめて受ける（RLS で自分の部屋だけ届く）
    return 'room=eq.server';
  }
  // Realtime で届いた行 → 画面の発言（サーバーの chat_list と同じ形）
  function messageFromRow(row, myCharIds) {
    if (!row || typeof row.id !== 'string' || typeof row.body !== 'string') return null;
    var mine = false;
    (myCharIds || []).forEach(function (c) { if (c && c === row.sender_char_id) mine = true; });
    return { id: row.id, room: row.room, continent: row.continent || null, friend: row.pair_key || null, sender: String(row.sender_display || ''),
      senderCharId: row.sender_char_id || null, body: row.body, atMs: Number(row.created_ms), mine: mine };
  }
  function messageCacheKey(m) {
    if (!m) return null;
    return m.room === 'continent' ? 'continent:' + m.continent : (m.room === 'friend' ? 'friend:' + m.friend : (m.room === 'server' ? 'server' : null));
  }
  // 発言を足す（同じ id は1つ・古い順・7日より古いものは落とす・多すぎれば古いほうから落とす）
  function mergeMessages(list, add, nowMs, max) {
    var by = {};
    (list || []).concat(add || []).forEach(function (m) { if (m && m.id) by[m.id] = m; });
    var cutoff = typeof nowMs === 'number' ? nowMs - CHAT_KEEP_MS : -Infinity;
    var out = Object.keys(by).map(function (k) { return by[k]; }).filter(function (m) { return !(m.atMs < cutoff); });
    out.sort(function (a, b) { return a.atMs - b.atMs || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)); });
    var lim = max || CHAT_CACHE_MAX;
    return out.length > lim ? out.slice(out.length - lim) : out;
  }
  // ブロックした人（「名前#番号」の一覧）の発言を除く。Realtime で届いたものはサーバーを通らないので画面でも除く
  function visibleMessages(list, blockedDisplays) {
    var b = {};
    (blockedDisplays || []).forEach(function (d) { b[d] = true; });
    return (list || []).filter(function (m) { return !b[m.sender]; });
  }
  // 入力の文字数（40文字）
  function chatCount(raw) {
    var t = typeof raw === 'string' ? raw.trim() : '';
    var len = Array.from(t).length;
    return { len: len, text: len + '/' + CHAT_MAX, over: len > CHAT_MAX, empty: len === 0 };
  }
  // 送る前の確認（使えない言葉の確認はサーバーだけ）
  function checkChatBody(raw) {
    var c = chatCount(raw);
    if (c.empty) return { ok: false, body: '', error: '発言を入れてください' };
    if (c.over) return { ok: false, body: '', error: CHAT_MAX + '文字までです（今は' + c.len + '文字）' };
    var body = raw.trim();
    if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(body)) return { ok: false, body: '', error: '使えない文字があります' };
    return { ok: true, body: body, error: null };
  }
  // フレンド申請の相手「名前#1234」（全角の＃・数字も可）
  function parseFriendDisplay(raw) {
    var s = typeof raw === 'string' ? raw.trim() : '';
    var i = Math.max(s.lastIndexOf('#'), s.lastIndexOf('＃'));
    var name = i > 0 ? s.slice(0, i).trim() : '', tag = i > 0 ? s.slice(i + 1).trim() : '';
    if (typeof tag.normalize === 'function') tag = tag.normalize('NFKC');
    var len = Array.from(name).length;
    if (!name || !/^\d{1,4}$/.test(tag) || len > NAME_MAX || /[#＃]/.test(name)) {
      return { ok: false, display: '', error: '「名前#1234」の形で入れてください' };
    }
    var pad = ('0000' + Number(tag)).slice(-4);
    return { ok: true, display: name + '#' + pad, error: null };
  }
  // 発言の時刻（今日なら 時:分、それ以外は 月/日 時:分）。offsetMin は世界協定時からのずれ（分。日本 = 540）
  function chatTimeText(atMs, nowMs, offsetMin) {
    if (typeof atMs !== 'number' || !isFinite(atMs)) return '';
    var off = (typeof offsetMin === 'number' ? offsetMin : -new Date(atMs).getTimezoneOffset()) * 60000;
    var a = new Date(atMs + off), n = new Date((typeof nowMs === 'number' ? nowMs : atMs) + off);
    var hm = a.getUTCHours() + ':' + ('0' + a.getUTCMinutes()).slice(-2);
    var same = a.getUTCFullYear() === n.getUTCFullYear() && a.getUTCMonth() === n.getUTCMonth() && a.getUTCDate() === n.getUTCDate();
    return same ? hm : (a.getUTCMonth() + 1) + '/' + a.getUTCDate() + ' ' + hm;
  }
  // チャットのボタンの数字（0 は出さない。100以上は 99+）
  function badgeText(n) { return !(n > 0) ? '' : (n > 99 ? '99+' : String(Math.floor(n))); }
  // Realtime の状態 → 画面に出す一言（null = 出さない）
  function realtimeStatusText(status) {
    if (status === 'SUBSCRIBED') return null;
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') return '新しい発言の受け取りが止まっています。つなぎ直しています…';
    if (status === 'CLOSED') return null;
    return null;
  }

  /* ---------- 返事のまとめ方 ---------- */
  // 操作の返事（どの操作も player・character・status・world を返す）を、いまの open に置き換える。
  // 「留守のあいだ」用の報告は、open の reports と操作の report をこのログインのあいだためておく（同じ id は1つ）
  function mergeReports(list, resp) {
    var out = (list || []).slice(), seen = {};
    out.forEach(function (r) { seen[r.id] = true; });
    if (resp && Array.isArray(resp.reports)) resp.reports.forEach(function (r) { if (r && !seen[r.id]) { seen[r.id] = true; out.push(r); } });
    if (resp && resp.action !== 'open' && resp.report) out.push({ id: 'a' + resp.nowMs + '-' + out.length, createdMs: resp.nowMs, report: resp.report });
    return out.slice(-30);
  }

  /* ---------- 絵（12-20 Geminiの絵を画面に入れる） ---------- */
  // 立ち絵の年齢の切り替え割合（12-20 本人「このままでいい」で確定）：寿命の35%未満＝若者、75%以上＝老人、そのあいだ＝大人
  var ART_AGE_YOUNG = 0.35, ART_AGE_OLD = 0.75;
  var ART_RACES = ['human', 'elf', 'dwarf', 'beast', 'dragon', 'demon', 'winged'];
  var ART_CONTINENTS = ['aldia', 'silvan', 'grant', 'zarga', 'valka', 'necroa', 'celest'];
  var ART_ABILITIES = ['str', 'agi', 'end', 'vit', 'int', 'wil', 'cha', 'mag', 'sen', 'ctl', 'fai', 'luk'];
  var ART_PATHS = ['martial', 'scholar', 'trade', 'mystic', 'faith', 'free'];
  function artAgeStage(E, race, age) {
    var r = (E && E.RACES ? E.RACES.filter(function (x) { return x.id === race; })[0] : null);
    var life = r && r.lifespan > 0 ? r.lifespan : 60;
    var a = Number(age) || 0;
    if (a < life * ART_AGE_YOUNG) return 'young';
    if (a >= life * ART_AGE_OLD) return 'old';
    return 'adult';
  }
  // 立ち絵は種族ごとに1枚にまとめた絵（3列×2行：上段 男、下段 女／左から 若者・大人・老人）
  var ART_AGE_COL = { young: 0, adult: 1, old: 2 };
  function portraitSprite(E, ch) {
    if (!ch || ART_RACES.indexOf(ch.race) < 0) return null;
    return { src: 'art/race_' + ch.race + '.webp', col: ART_AGE_COL[artAgeStage(E, ch.race, ch.age)], row: ch.sex === 'female' ? 1 : 0 };
  }
  function continentArt(id) { return ART_CONTINENTS.indexOf(id) >= 0 ? id : null; }
  // ホームの「家族」の列（12-20 表紙型のホーム）：配偶者と子を立ち絵つきのカードにする。年齢がないときは大人の絵
  function familyCards(E, ch) {
    if (!ch) return [];
    var out = [], sp = ch.married && ch.spouse ? ch.spouse : null;
    if (sp) out.push({ kind: 'spouse', rel: '配偶者', name: sp.name || '—',
      sprite: portraitSprite(E, { race: sp.race, sex: sp.sex, age: sp.age != null ? sp.age : adultAgeOf(E, sp.race) }) });
    (ch.children || []).forEach(function (c, i) {
      out.push({ kind: 'child', id: childId(c, i), rel: c.adoptedHeir ? '養子' : c.adopted ? '引き取った子' : (c.sex === 'female' ? '娘' : '息子'),
        name: c.name || '（名前はまだ）', sprite: portraitSprite(E, { race: c.race, sex: c.sex, age: c.age }), away: !!c.unavailable });
    });
    return out;
  }
  // 生まれる場所の種族カード（12-20）：大人の姿、性別が未選択なら男の絵
  function raceCardSprite(E, race, sex) {
    return portraitSprite(E, { race: race, sex: sex === 'female' ? 'female' : 'male', age: adultAgeOf(E, race) });
  }
  function adultAgeOf(E, race) {
    var r = (E && E.RACES ? E.RACES.filter(function (x) { return x.id === race; })[0] : null);
    return Math.round((r && r.lifespan > 0 ? r.lifespan : 60) * 0.5);
  }
  // アイコンはまとめた絵（art/icons.webp）の中の位置をクラスで選ぶ
  function abilityIconClass(id) { return ART_ABILITIES.indexOf(id) >= 0 ? 'ic ic-stat-' + id : null; }
  function pathIconClass(id) { return ART_PATHS.indexOf(id) >= 0 ? 'ic ic-path-' + id : null; }

  return {
    ART_AGE_YOUNG: ART_AGE_YOUNG, ART_AGE_OLD: ART_AGE_OLD, artAgeStage: artAgeStage, portraitSprite: portraitSprite,
    continentArt: continentArt, familyCards: familyCards, raceCardSprite: raceCardSprite, abilityIconClass: abilityIconClass, pathIconClass: pathIconClass,
    NAME_MAX: NAME_MAX, OPEN_INTERVAL_MS: OPEN_INTERVAL_MS,
    checkName: checkName, checkEmail: checkEmail, checkPassword: checkPassword,
    authErrorMessage: authErrorMessage, signUpOutcome: signUpOutcome, authErrorFromUrl: authErrorFromUrl, redirectUrl: redirectUrl,
    apiErrorMessage: apiErrorMessage2, decideView: decideView, shouldRefresh: shouldRefresh,
    percentText: percentText, continentOptions: continentOptions, raceOptions: raceOptions, checkCreateChoice: checkCreateChoice,
    characterView: characterView,
    // 工程9
    fmtInt: fmtInt, fmtSigned: fmtSigned, fmtLeft: fmtLeft, sexName: sexName, raceNameOf: raceNameOf, continentNameOf: continentNameOf,
    fullName: fullName, causeText: causeText,
    SKILL_CUTS: SKILL_CUTS, SKILL_NAMES: SKILL_NAMES, skillStage: skillStage, RADAR: RADAR, radarGeometry: radarGeometry,
    abilityGroups: abilityGroups, radarItems: radarItems,
    TABS: TABS, PAGES: PAGES, tabLabel: tabLabel, initialUi: initialUi, uiGoTab: uiGoTab, uiOpen: uiOpen, uiBack: uiBack,
    uiCurrent: uiCurrent, pageTitle: pageTitle, barInfo: barInfo, stageLabel: stageLabel,
    seasonName: seasonName, yearText: yearText, towerYear: towerYear, worldCalendar: worldCalendar, calendarText: calendarText, worldLine: worldLine, skillOf: skillOf,
    liveActionPoints: liveActionPoints, pendingItems: pendingItems, offlineSummary: offlineSummary, logItems: logItems,
    actionLists: actionLists, actionResultText: actionResultText, towerView: towerView, policyName: policyName,
    policyToggle: policyToggle, buildPolicy: buildPolicy, policyText: policyText,
    SPOUSE_SEX_LABELS: SPOUSE_SEX_LABELS, ADOPTION_COST: ADOPTION_COST, ADOPTION_HEIR_EXTRA: ADOPTION_HEIR_EXTRA, giftPrice: giftPrice,
    childrenView: childrenView, itemCount: itemCount, isSameSexCouple: isSameSexCouple, spouseView: spouseView, boardEntryText: boardEntryText,
    deathHeadline: deathHeadline, nextLifeChoices: nextLifeChoices, nextLifeParams: nextLifeParams, afterDeathText: afterDeathText,
    mergeReports: mergeReports,
    // 工程10
    CHAT_MAX: CHAT_MAX, CHAT_KEEP_MS: CHAT_KEEP_MS, chatRooms: chatRooms, chatRoomParams: chatRoomParams, chatCacheKey: chatCacheKey,
    realtimeFilter: realtimeFilter, messageFromRow: messageFromRow, messageCacheKey: messageCacheKey, mergeMessages: mergeMessages,
    visibleMessages: visibleMessages, chatCount: chatCount, checkChatBody: checkChatBody, parseFriendDisplay: parseFriendDisplay,
    chatTimeText: chatTimeText, badgeText: badgeText, realtimeStatusText: realtimeStatusText
  };
});
