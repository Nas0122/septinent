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

  /* ---------- 画面の行き先（下のタブ5つ＋その中のページ） ---------- */
  // 12-20 本人「2 戦いタブ」：行動と家族のあいだに「戦い」
  var TABS = [
    { id: 'home', label: 'ホーム' }, { id: 'act', label: '行動' }, { id: 'battle', label: '戦い' }, { id: 'fam', label: '家族' }, { id: 'more', label: 'その他' }
  ];
  var PAGES = {
    pending: { tab: 'home', title: '保留中の選択' }, offline: { tab: 'home', title: '留守のあいだ' },
    abilities: { tab: 'home', title: '能力と技能' }, records: { tab: 'home', title: 'できごとの記録' },
    train: { tab: 'act', title: '修行' }, request: { tab: 'act', title: '依頼' }, tower: { tab: 'battle', title: '塔' },
    policy: { tab: 'act', title: '留守の方針' },
    // 12-20 段階② バッチ1（戦いのページは「戦い」タブへ）
    hunt: { tab: 'battle', title: '狩り' }, boss: { tab: 'battle', title: '大陸の主' }, spar: { tab: 'battle', title: '騎士団の腕試し' },
    strategy: { tab: 'battle', title: '作戦' }, starter: { tab: 'act', title: '始めたばかりの依頼' },
    gear: { tab: 'battle', title: '装備と持ち物' }, item: { tab: 'battle', title: '持ち物' }, shop: { tab: 'battle', title: '店' },
    // 12-20 段階② バッチ2
    schools: { tab: 'battle', title: '流派と技' }, techniques: { tab: 'battle', title: '作戦に入れる技' },
    masters: { tab: 'battle', title: '師匠と弟子' }, evolution: { tab: 'home', title: '進化' },
    // 12-20 段階② バッチ3：決闘・ギルド
    duel: { tab: 'battle', title: '決闘' }, duelSettings: { tab: 'battle', title: '決闘の設定' }, duelHistory: { tab: 'battle', title: '決闘の記録' },
    guilds: { tab: 'more', title: 'ギルド' },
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
    if (page === 'item' && ctx.itemName) return ctx.itemName;
    if (page === 'shop' && ctx.continentName) return ctx.continentName + 'の店';
    return PAGES[page] ? PAGES[page].title : '';
  }
  // 上の帯：題・戻るボタンの文字（ページを開いていないときは null）
  // 12-20 本人「キャラ名や銀貨、戦力は画面1番上に固定」：いちばん上の帯に出すもの
  //   戦力＝能力から出した強さの目安（塔の強さと同じ重み E.towerPower。装備・技は入っていない）。サーバーが power を返せばそれを使う
  function combatPowerOf(E, ch) {
    if (!ch) return null;
    if (typeof ch.power === 'number') return Math.round(ch.power);
    if (!ch.abilities) return null;
    if (E && typeof E.towerPower === 'function') {
      try { var v = E.towerPower(ch); if (isFinite(v)) return Math.round(v); } catch (e) { /* 下へ */ }
    }
    var a = function (id) { return ch.abilities[id] ? ch.abilities[id].cur || 0 : 0; };
    var v2 = 0.40 * Math.max(a('str'), 0.8 * a('mag') + 0.2 * a('ctl')) + 0.15 * (a('agi') + a('sen')) / 2 +
      0.20 * (a('end') + a('vit')) / 2 + 0.10 * (a('int') + a('wil')) / 2 + 0.15 * (a('fai') + a('luk')) / 2;
    return Math.round(v2);
  }
  function hudInfo(E, open) {
    var ch = open && open.character;
    if (!ch) return null;
    var p = combatPowerOf(E, ch);
    return { name: fullName(ch), silver: fmtInt(ch.money), power: p === null ? '—' : fmtInt(p) };
  }
  function barInfo(ui, ctx) {
    var cur = uiCurrent(ui);
    if (!cur) return { title: tabLabel(ui.tab), back: null, center: false };
    var prev = ui.stack.length > 1 ? ui.stack[ui.stack.length - 2] : null;
    return { title: pageTitle(cur.page, ctx), back: prev ? pageTitle(prev.page, ctx) : tabLabel(ui.tab), center: true };
  }
  // 上4割（演出の場所）に入るもの
  function stageLabel(ui) {
    var cur = uiCurrent(ui);
    if (cur && (cur.page === 'tower' || cur.page === 'hunt' || cur.page === 'boss' || cur.page === 'spar' || cur.page === 'duel')) return '戦闘が入る場所';
    if (cur && (cur.page === 'schools' || cur.page === 'techniques' || cur.page === 'masters')) return '道場の場面が入る場所';
    if (cur && cur.page === 'evolution') return '姿が入る場所';
    if (ui.tab === 'act') return '修行や依頼の場面が入る場所';
    if (ui.tab === 'battle') return '戦いの場面が入る場所';
    if (cur && cur.page === 'guilds') return 'ギルドの場面が入る場所';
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

  // 12-20 本人「キャラ絵を立ち絵を無くし現在いる大陸とその情勢を表示して」：上の絵の場所に出す今いる大陸
  //   情勢（7段階：天恵〜荒廃）は段階③で入る。サーバーが worldState を返せばその段の名前、なければ今の出来事だけ
  var WORLD_STAGE_NAMES = { blessed: '天恵', bountiful: '豊穣', prosperous: '繁栄', peaceful: '平穏', uneasy: '不穏', turmoil: '混乱', ruined: '荒廃' };
  function regionView(E, open) {
    var ch = open && open.character;
    if (!ch) return null;
    var c = ch.continent, cont = (E && E.CONTINENTS || []).filter(function (x) { return x.id === c; })[0] || null;
    var elId = E && E.CONTINENT_ELEMENT ? E.CONTINENT_ELEMENT[c] : null;
    var elm = elId && E.ELEMENTS ? E.ELEMENTS.filter(function (x) { return x.id === elId; })[0] : null;
    var ws = open.worldState && open.worldState.continents ? open.worldState.continents[c] : (open.worldState ? open.worldState[c] : null);
    var stageName = null, level = null;
    if (ws) {
      stageName = ws.stageName || ws.name || WORLD_STAGE_NAMES[ws.stage] || WORLD_STAGE_NAMES[ws.stageId] || null;
      level = typeof ws.level === 'number' ? ws.level : null;
    }
    var ev = open.world && open.world[c];
    return {
      name: continentNameOf(E, c),
      sub: [elm ? elm.name + '属性' : null, cont ? cont.terrain : null].filter(Boolean).join('・'),
      state: stageName, stateTone: level === null ? null : (level > 0 ? 'good' : (level < 0 ? 'bad' : null)),
      event: ev && ev.name ? ev.name : null,
      eventText: ev && ev.name ? '出来事：' + ev.name : '目立った出来事なし'
    };
  }
  // 上の絵の左上の暦（大陸は下の大陸の札に出すので入れない）
  function seasonText(open) {
    var c = worldCalendar(open);
    return (c.year === null ? '' : yearText(c.year)) + (c.season ? ' ' + c.season : '');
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
      (rep.events || []).forEach(function (e) {
        if (!e) return;
        var when = [yearText(e.year), typeof e.age === 'number' ? e.age + '歳' : ''].filter(Boolean).join('・');
        events.push({ when: when, text: eventText(e), type: e.type });
      });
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
    if (p.action === 'hunt') parts.push('狩り場で魔物と戦う・銀貨と素材');
    if (p.combat && p.action !== 'tower' && p.action !== 'hunt') parts.push('戦いあり');
    if (!parts.length) parts.push(p.alloc === 'auto' ? 'おまかせ' : '全体が少しずつ');
    return parts.join('・');
  }
  // 12-20：画面の engine.js の写しが古いと「狩り場で戦う」（hunt）がないので、ここで補う
  var POLICY_FALLBACK = { hunt: { id: 'hunt', name: '狩り場で戦う', focus: [], combat: true, action: 'hunt', alloc: 'auto' } };
  function getPolicy(E, id) { return (E && typeof E.getPolicy === 'function' && E.getPolicy(id)) || POLICY_FALLBACK[id] || null; }
  function policyName(E, id) { var p = getPolicy(E, id); return p ? p.name : String(id); }
  // status.availablePolicies（今の志で選べる方針）から、行動力で使えるものを種類ごとに
  function actionLists(E, status) {
    var out = { train: [], request: [], tower: null, hunt: null, all: [] };
    ((status && status.availablePolicies) || []).forEach(function (id) {
      var p = getPolicy(E, id);
      if (!p) return;
      var item = { id: p.id, name: p.name, note: policyNote(E, p), combat: !!p.combat, action: p.action };
      out.all.push(item);
      if (p.action === 'train') out.train.push(item);
      else if (p.action === 'request') out.request.push(item);
      else if (p.action === 'tower') out.tower = item;
      else if (p.action === 'hunt') out.hunt = item;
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
      if (t.fled) parts.push((t.fledFloor || t.to + 1) + '階で逃げ帰った（瀕死にはならない）');
      if (t.reachedTop) parts.push('最上階に着いた');
    });
    (res.hunts || []).forEach(function (h) {
      var b = battleResultLines('hunt', h, E);
      if (b) parts.push(b.foe + 'と戦い' + b.outcomeText);
    });
    if (res.defeated && !res.tower && !res.hunts) parts.push('戦いに敗れた');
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
  // 12-20 銀貨10倍（SILVER_SCALE = 10）：800→8,000・1,200→12,000、贈り物 20→200 ×(階級+1)²
  var ADOPTION_COST = 8000, ADOPTION_HEIR_EXTRA = 12000;
  function giftPrice(rank) { return Math.round(200 * (rank + 1) * (rank + 1)); }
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
    not_found: '見つかりませんでした',
    // 12-20 段階② バッチ1（戦い・装備・店）
    cannot_fight: '今は戦えません（瀕死のあいだ・成人の儀の前などは戦えません）',
    bad_strategy: '作戦の選び方が正しくありません。選び直してください',
    boss_absent: '大陸の主は今いません（ほかの人が先に倒しました）。戻るのを待ってください',
    bag_full: '持ち物がいっぱいです（30個まで）。売るか着けてから買ってください',
    // 12-20 段階② バッチ2（流派・師匠・進化）
    cannot_join: 'この流派には入れません',
    needs_master: 'この流派（希少な系統）は道場がありません。同じ系統の師匠に弟子入りして入ります',
    cannot_apprentice: '弟子入りできません',
    not_a_master: 'この人は（その種類の）師匠になれません（流派の段位が「達人」以上の人だけです）',
    wrong_continent: 'この師匠の大陸に行かないと弟子入りできません',
    requests_full: 'この師匠には申し込みがたくさん届いています。少し待ってからにしてください'
  };
  // 理由（サーバーの日本語の文）を後ろに付けるエラー
  var API_REASON_CODES = { cannot_join: 1, cannot_apprentice: 1 };
  var API_PASS_MESSAGE = { bad_name: 1, bad_policy: 1, bad_after_death: 1, bad_family_name: 1 }; // サーバーの文がもとから日本語
  function apiErrorMessage2(code, message, status) {
    if (API_PASS_MESSAGE[code] && message) return String(message);
    if (code === 'bad_args' && /not enough silver/i.test(String(message || ''))) return API_MESSAGES_MORE.not_enough_silver;
    if (code === 'not_enough_silver' && message && /[^\x00-\x7f]/.test(String(message))) return API_MESSAGES_MORE.not_enough_silver + '（' + String(message) + '）';
    if (API_REASON_CODES[code] && message && /[^\x00-\x7f]/.test(String(message))) return API_MESSAGES_MORE[code] + '（' + String(message).split(' / ').join('・') + '）';
    if (code === 'bad_args' && /technique/i.test(String(message || ''))) return '覚えていない技か、選べる数（2つ）をこえています。選び直してください';
    if (code && API_MESSAGES_MORE[code]) return API_MESSAGES_MORE[code];
    return apiErrorMessage(code, message, status);
  }


  /* ---------- 工程10 チャット ---------- */
  var CHAT_MAX = 40;                    // 1回の発言（サーバーと同じ）
  var CHAT_KEEP_MS = 7 * 24 * 3600 * 1000;
  var CHAT_CACHE_MAX = 200;             // 1つの部屋で画面に持っておく発言の数
  // 部屋のタブ。live = 使える部屋。
  // s2 = { on（段階②のサーバー）, guildId, guildName }（chatStage2 で作る）。ないとき（古いサーバー）は、ギルド・市場は「段階②」の札
  // 12-20 段階② バッチ3：ギルド（入っているときだけ。名前は guild_list の rooms かギルドの名前）・市場
  function chatRooms(E, ch, s2) {
    var on = !!(s2 && s2.on);
    var out = [
      { id: 'server', label: 'サーバー', live: true },
      { id: 'cont', label: ch ? continentNameOf(E, ch.continent) : '大陸', live: true }
    ];
    if (!on) {
      out.push({ id: 'guild', label: 'ギルド（段階②）', live: false });
      out.push({ id: 'market', label: '市場（段階②）', live: false });
    } else {
      if (s2.guildId) out.push({ id: 'guild', label: s2.guildName || 'ギルド', live: true });
      out.push({ id: 'market', label: '市場', live: true });
    }
    out.push({ id: 'friend', label: 'フレンド', live: true });
    return out;
  }
  // 段階②のチャットの様子（open の guild と、読んであれば guild_list の rooms から）
  function chatStage2(open, rooms) {
    if (!open || !(('guild' in open) || open.duel)) return null;
    var g = open.guild && open.guild.guildId ? open.guild : null;
    var name = g ? (g.name || GUILD_NAMES[g.guildId] || null) : null;
    (rooms || []).forEach(function (r) { if (r && r.room === 'guild' && g && r.scope === g.guildId && r.name) name = r.name; });
    return { on: true, guildId: g ? g.guildId : null, guildName: name };
  }
  // 画面の部屋 → サーバーに送る { room, continent?, friend?, guild? }（使えない部屋は null）
  // ギルドの部屋は自分の所属でサーバーが決める。guild は画面の置き場と Realtime のために持つ（違えば not_your_guild）
  function chatRoomParams(roomId, ch, friendKey, s2) {
    if (roomId === 'server') return { room: 'server' };
    if (roomId === 'cont') return ch && ch.continent ? { room: 'continent', continent: ch.continent } : null;
    if (roomId === 'friend') return friendKey ? { room: 'friend', friend: friendKey } : null;
    if (roomId === 'guild') return s2 && s2.on && s2.guildId ? { room: 'guild', guild: s2.guildId } : null;
    if (roomId === 'market') return s2 && s2.on ? { room: 'market' } : null;
    return null;
  }
  // 画面に持っておく発言の置き場の鍵
  function chatCacheKey(params) {
    if (!params) return null;
    if (params.room === 'guild') return 'guild:' + params.guild;
    if (params.room === 'market') return 'market';
    return params.room === 'continent' ? 'continent:' + params.continent : (params.room === 'friend' ? 'friend:' + params.friend : 'server');
  }
  // Realtime（postgres_changes）の絞り込み（列=eq.値 の1つだけ）
  function realtimeFilter(params) {
    if (!params) return null;
    if (params.room === 'continent') return 'continent=eq.' + params.continent;
    if (params.room === 'friend') return 'room=eq.friend';   // フレンドの部屋はまとめて受ける（RLS で自分の部屋だけ届く）
    if (params.room === 'guild') return 'guild_id=eq.' + params.guild; // ギルドは room ではなくギルドidで受ける（仕様）
    if (params.room === 'market') return 'room=eq.market';
    return 'room=eq.server';
  }
  // Realtime で届いた行 → 画面の発言（サーバーの chat_list と同じ形）
  function messageFromRow(row, myCharIds) {
    if (!row || typeof row.id !== 'string' || typeof row.body !== 'string') return null;
    var mine = false;
    (myCharIds || []).forEach(function (c) { if (c && c === row.sender_char_id) mine = true; });
    return { id: row.id, room: row.room, continent: row.continent || null, friend: row.pair_key || null, guild: row.guild_id || null, sender: String(row.sender_display || ''),
      senderCharId: row.sender_char_id || null, body: row.body, atMs: Number(row.created_ms), mine: mine };
  }
  function messageCacheKey(m) {
    if (!m) return null;
    if (m.room === 'guild') return m.guild ? 'guild:' + m.guild : null;
    if (m.room === 'market') return 'market';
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

  /* =====================================================================
   * 12-20 段階② バッチ1：戦い（狩り・主・騎士団の腕試し）・作戦・装備と持ち物・店・大陸の金庫・始めたばかりの依頼
   * 値はすべてサーバーの返事（gear・hunt・boss・continentTreasury・starter）から。古い返事（ないとき）は null を返して画面に出さない
   * ===================================================================== */
  // 名前の表（src と同じ。テストで照らす）
  var CONTINENT_NAMES = { aldia: 'アルディア', silvan: 'シルヴァン', grant: 'グラント', zarga: 'ザルガ', valka: 'ヴァルカ', necroa: 'ネクロア', celest: 'セレスト' };
  var ELEMENT_NAMES = { light: '光', water: '水', earth: '地', wind: '風', fire: '火', dark: '闇', thunder: '雷' };
  var RARE_ELEMENT_NAMES = { time: '時間', gravity: '重力', space: '空間', fate: '運命' };                 // src/monsters.js の RARE_ELEMENTS
  var FAMILY_NAMES = { beast: '獣', dragon: '竜', undead: '不死', spirit: '精霊', insect: '虫', plant: '植物', construct: '魔造', aberrant: '異形' }; // src/engine.js の MAZE_MONSTER_SYSTEMS
  var FACTION_NAMES = { bandit: '盗賊', knight: '騎士団', demon: '魔王軍' };
  var ABILITY_NAMES = { str: '筋力', agi: '敏捷', end: '耐久', vit: '体力', int: '知力', wil: '意志', cha: '魅力', mag: '魔力', sen: '感応', ctl: '制御', fai: '信仰', luk: '運' };
  var AREA_NAMES = { outskirts: '町はずれ', town: '町の近く', road: '街道', middle: '中間', deep: '奥地' };      // src/monsters.js の AREAS
  var AREA_NOTES = { outskirts: '小さな生き物だけ', town: '危険度1〜3', road: '盗賊が多い・危険度2〜5', middle: '危険度2〜6', deep: '危険度5〜10' };
  var SLOT_ORDER = [{ id: 'weapon', name: '武器' }, { id: 'armor', name: '防具' }, { id: 'accessory', name: '装飾品' }, { id: 'catalyst', name: '触媒' }];
  // 騎士団の階級（src/monsters.js の FACTIONS の knight.ranks）
  var SPAR_RANKS = ['見習い兵', '衛兵', '従士', '騎士', '上級騎士', '騎士隊長', '騎士長', '聖騎士', '騎士団の将', '騎士団長'];
  // 主の素材の名前（src/monsters.js の BOSSES の special）
  var BOSS_PART_NAMES = { aldia_mane: '白獅子のたてがみ', silvan_scale: '苔むした大鱗', grant_shell: '大亀の鉱甲', zarga_feather: '嵐の風切り羽',
    valka_core: '溶岩竜の炉心', necroa_crown: '骸王の冠のかけら', celest_horn: '空鯨の雷角' };
  function contName(E, id) { return E && typeof E.getContinent === 'function' && E.getContinent(id) ? E.getContinent(id).name : (CONTINENT_NAMES[id] || String(id || '—')); }
  function abilName(E, id) {
    if (E && E.ABILITIES) { var a = E.ABILITIES.filter(function (x) { return x.id === id; })[0]; if (a) return a.name; }
    return ABILITY_NAMES[id] || String(id);
  }
  function num1(n) { return typeof n === 'number' && isFinite(n) ? (Math.round(n * 10) / 10).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) : '—'; }

  /* ---------- 作戦（攻め・守り・魔法優先・自動）と逃げる線 ---------- */
  var STRATEGY_STYLES = [
    { id: 'attack', name: '攻め', text: 'はまると大きな傷を与える。いつも受ける傷が少し増える' },
    { id: 'defend', name: '守り', text: 'はまると受ける傷が大きく減る。与える傷は少し減る' },
    { id: 'magic', name: '魔法優先', text: '魔法で攻める。はまると傷が増え、守りの魔法もかかる' },
    { id: 'auto', name: '自動', text: '物理と魔法の強いほうで戦う' }
  ];
  var DEFAULT_FLEE_AT = 0.4; // まだ決めていない人・ログアウト中の初期値（12-20 本人）
  var FLEE_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (i) { return { value: i / 10, label: i === 0 ? '逃げない' : i + '割' }; });
  function styleName(id) { var s = STRATEGY_STYLES.filter(function (x) { return x.id === (id || 'auto'); })[0]; return s ? s.name : '自動'; }
  function fleeText(f) {
    if (typeof f !== 'number' || !isFinite(f)) return '—';
    if (f <= 0) return '逃げない';
    return '体力が' + Math.round(f * 10) + '割を切ったら逃げる';
  }
  // open.gear.strategy（なければ status.strategy）。どちらもない古い返事は null
  function strategyView(open) {
    var src = (open && open.gear && open.gear.strategy) || (open && open.status && open.status.strategy) || null;
    if (!src) return null;
    var style = src.style && src.style !== 'auto' ? src.style : 'auto';
    var f = typeof src.fleeAt === 'number' && isFinite(src.fleeAt) ? Math.max(0, Math.min(0.9, src.fleeAt)) : DEFAULT_FLEE_AT;
    return { style: style, styleName: styleName(style), fleeAt: f, fleeText: fleeText(f), isDefault: !!src.isDefault,
      text: styleName(style) + '・' + (f <= 0 ? '逃げない' : Math.round(f * 10) + '割で逃げる') };
  }
  // set_strategy に送る中身（style は attack・defend・magic・auto、fleeAt は 0〜0.9 の0.1きざみ）
  function strategyParams(style, fleeAt) {
    var s = STRATEGY_STYLES.some(function (x) { return x.id === style; }) ? style : 'auto';
    var f = Math.round(Math.max(0, Math.min(0.9, Number(fleeAt) || 0)) * 10) / 10;
    return { style: s, fleeAt: f };
  }

  /* ---------- 狩り ---------- */
  var FIGHT_BLOCKED = {
    dead: '亡くなっています', sleeping: '眠っているあいだは戦えません',
    near_death: '瀕死のあいだは戦えません（体調が戻るのを待ちます）', not_adult: '成人の儀で志を選ぶと戦えます', not_loaded: '今は戦えません'
  };
  var RAID_EVENTS = { monster_raid: '魔物の襲来', monster_horde: '魔物の大襲来' };
  function huntView(open) {
    var h = open && open.hunt;
    if (!h) return null;
    var blocked = h.blockedBy || null;
    var can = h.canHunt !== false && !blocked;
    var raid = h.worldEvent && RAID_EVENTS[h.worldEvent] ? RAID_EVENTS[h.worldEvent] : null;
    var areas = (h.areas || []).map(function (a) {
      var pct = typeof a.winPercent === 'number' && isFinite(a.winPercent) ? Math.max(0, Math.min(100, Math.round(a.winPercent))) : null;
      return { id: a.id, name: a.name || AREA_NAMES[a.id] || String(a.id), note: AREA_NOTES[a.id] || '', winPercent: pct,
        percentText: pct === null ? '—' : pct + '%', auto: a.id === h.autoArea, risky: pct !== null && pct < 60,
        raidHere: !!raid && a.id === 'town' };
    });
    var auto = areas.filter(function (a) { return a.auto; })[0] || null;
    return { areas: areas, autoArea: h.autoArea || null, autoName: auto ? auto.name : (AREA_NAMES[h.autoArea] || null),
      canHunt: can, blockedBy: blocked, blockedText: can ? null : (FIGHT_BLOCKED[blocked] || '今は戦えません'),
      raidText: raid ? raid + '：町の近くが危なくなっています' : null };
  }
  // 騎士団の階級（1〜10）
  function sparRanks() { return SPAR_RANKS.map(function (n, i) { return { rank: i + 1, name: n }; }); }

  /* ---------- 素材・装備 ---------- */
  // beast_2 →「獣の素材（等級2）」、rare_time_3 →「時間の希少素材（等級3）」、boss_aldia_mane →「アルディアの主の素材」
  function materialName(id, E) {
    var s = String(id || ''), m;
    if ((m = /^boss_([a-z]+)_(.+)$/.exec(s))) return contName(E, m[1]) + 'の主の素材';
    if ((m = /^rare_([a-z]+)_(\d+)$/.exec(s))) return (RARE_ELEMENT_NAMES[m[1]] || m[1]) + 'の希少素材（等級' + m[2] + '）';
    if ((m = /^([a-z]+)_(\d+)$/.exec(s)) && FAMILY_NAMES[m[1]]) return FAMILY_NAMES[m[1]] + 'の素材（等級' + m[2] + '）';
    return s || '素材';
  }
  // 主の素材だけ、部位の名前（白獅子のたてがみ など）
  function materialPart(id) {
    var m = /^boss_([a-z]+_.+)$/.exec(String(id || ''));
    return m && BOSS_PART_NAMES[m[1]] ? BOSS_PART_NAMES[m[1]] : null;
  }
  function bonusText(b, E) {
    if (!b) return '';
    return Object.keys(b).filter(function (k) { return typeof b[k] === 'number' && b[k] !== 0; })
      .map(function (k) { return abilName(E, k) + (b[k] > 0 ? '+' : '') + num1(b[k]); }).join('・');
  }
  function reqText(r, E) {
    if (!r) return '';
    return Object.keys(r).map(function (k) { return abilName(E, k) + ' ' + num1(r[k]) + '以上'; }).join('・');
  }
  // 1つの装備（サーバーの describe の形）→ 画面の1行
  function itemLine(item, E) {
    if (!item) return null;
    var eff = typeof item.effectiveness === 'number' && isFinite(item.effectiveness) ? item.effectiveness : null;
    var effPct = eff === null ? null : Math.round(eff * 100);
    var slot = SLOT_ORDER.filter(function (x) { return x.id === item.slot; })[0];
    var elName = item.elementName || (item.element ? ELEMENT_NAMES[item.element] || item.element : null);
    var q = typeof item.quality === 'number' ? item.quality : null;
    var sub = [];
    if (q !== null) sub.push('品質' + q + (item.qualityName ? '（' + item.qualityName + '）' : ''));
    if (elName) sub.push(elName + '属性');
    var bt = bonusText(item.effectiveBonus || item.bonus, E);
    if (bt) sub.push(bt);
    if (effPct !== null && effPct < 100) sub.push('効き目' + effPct + '%');
    return { uid: item.uid || null, offerId: item.offerId || null, name: item.name || '（名前なし）', slot: item.slot || null,
      slotName: item.slotName || (slot ? slot.name : ''), quality: q, qualityName: item.qualityName || '', element: item.element || null, elementName: elName,
      bonusText: bonusText(item.bonus, E), effBonusText: bonusText(item.effectiveBonus, E), reqText: reqText(item.requirements, E) || 'なし',
      effPercent: effPct, effText: effPct === null ? '—' : effPct + '%' + (effPct < 100 ? '（使う条件が足りない）' : ''), weak: effPct !== null && effPct < 100,
      price: typeof item.price === 'number' ? item.price : null, sellValue: typeof item.sellValue === 'number' ? item.sellValue : null,
      makerName: item.makerName || null, sub: sub.join('・') };
  }
  // open.gear → 着けている4つ（決まった順・空きも出す）・持ち物・素材・戦いの回数
  function gearView(open, E) {
    var g = open && open.gear;
    if (!g) return null;
    var eq = g.equipment || null, worn = (eq && eq.worn) || {};
    var slots = SLOT_ORDER.map(function (s) { return { id: s.id, name: s.name, item: worn[s.id] ? itemLine(worn[s.id], E) : null }; });
    var bag = ((eq && eq.bag) || []).map(function (it) { return itemLine(it, E); });
    var bagMax = typeof g.bagMax === 'number' ? g.bagMax : 30;
    var mats = g.materials || {};
    var grp = function (k) { return /^boss_/.test(k) ? 0 : (/^rare_/.test(k) ? 1 : 2); }; // 主の素材 → 希少素材 → ふつうの素材
    var materials = Object.keys(mats).filter(function (k) { return mats[k] > 0; }).sort(function (x, y) {
      return (grp(x) - grp(y)) || (x < y ? -1 : (x > y ? 1 : 0));
    }).map(function (k) {
      return { id: k, name: materialName(k, E), part: materialPart(k), count: mats[k] };
    });
    var rec = g.hunt || null;
    return { available: !!eq, slots: slots, wornCount: slots.filter(function (s) { return s.item; }).length, bag: bag, bagMax: bagMax,
      bagText: bag.length + '/' + bagMax, bagFull: bag.length >= bagMax, materials: materials, strategy: strategyView(open),
      record: rec, recordText: rec && rec.fights ? '戦い' + fmtInt(rec.fights) + '回（勝ち' + fmtInt(rec.wins) + '・逃げ' + fmtInt(rec.flees) + '・負け' + fmtInt(rec.losses) + '）' : null };
  }
  // 持ち物の1つを uid で探す（着けているか・持ち物か）
  function findGearItem(open, uid, E) {
    var v = gearView(open, E);
    if (!v || !uid) return null;
    for (var i = 0; i < v.slots.length; i++) if (v.slots[i].item && v.slots[i].item.uid === uid) return { item: v.slots[i].item, where: 'worn', slot: v.slots[i].id };
    for (var j = 0; j < v.bag.length; j++) if (v.bag[j].uid === uid) return { item: v.bag[j], where: 'bag', slot: v.bag[j].slot };
    return null;
  }

  /* ---------- 店（shop_list の items） ---------- */
  function shopView(items, slot, E) {
    var list = (items || []).map(function (it) { return itemLine(it, E); });
    var slots = SLOT_ORDER.map(function (s) { return { id: s.id, name: s.name, count: list.filter(function (x) { return x.slot === s.id; }).length }; });
    var cur = slots.some(function (s) { return s.id === slot; }) ? slot : 'weapon';
    var shown = list.filter(function (x) { return x.slot === cur; });
    shown.sort(function (a, b) { return (a.quality - b.quality) || ((a.element ? 1 : 0) - (b.element ? 1 : 0)) || (a.price - b.price); });
    var top = 0;
    list.forEach(function (x) { if (x.quality > top) top = x.quality; });
    return { slots: slots, slot: cur, items: shown, count: list.length, maxQuality: top };
  }

  /* ---------- 大陸の主・金庫・始めたばかりの依頼 ---------- */
  var REAL_HOURS_PER_YEAR = 8; // ゲーム1年 = 現実8時間（3年 = 1日）
  function bossView(open, E) {
    var b = open && open.boss;
    if (!b) return null;
    var yl = typeof b.yearsLeft === 'number' && isFinite(b.yearsLeft) ? b.yearsLeft : null;
    var hours = yl === null ? null : Math.max(0, yl * REAL_HOURS_PER_YEAR);
    var elName = b.element ? ELEMENT_NAMES[b.element] || b.element : null;
    return { name: b.name || '大陸の主', look: b.look || '', element: b.element || null, elementName: elName, continent: b.continent || null,
      continentName: contName(E, b.continent), present: b.present !== false, yearsLeft: yl,
      awayText: b.present === false ? (yl === null ? 'いまは留守です' : 'あと' + num1(yl) + '年（現実の約' + (hours < 1 ? Math.max(1, Math.round(hours * 60)) + '分' : Math.round(hours) + '時間') + '）で戻ります') : null,
      kills: typeof b.kills === 'number' ? b.kills : 0, killsText: '倒された回数 ' + fmtInt(typeof b.kills === 'number' ? b.kills : 0) + '回',
      line: [b.look, elName ? elName + '属性' : null].filter(Boolean).join('・'), provisionalName: !!b.provisionalName };
  }
  function treasuryText(open, E) {
    var t = open && open.continentTreasury;
    if (!t || typeof t.balance !== 'number') return null;
    var pm = typeof t.payoutMult === 'number' && isFinite(t.payoutMult) ? t.payoutMult : 1;
    var full = pm >= 0.995;
    return { label: contName(E, t.continent) + 'の金庫', value: '銀貨 ' + fmtInt(t.balance), balance: t.balance, payoutMult: pm, low: !full,
      multText: full ? '報酬は満額' : '報酬は' + Math.round(pm * 100) + '%に減っています',
      text: contName(E, t.continent) + 'の金庫 銀貨' + fmtInt(t.balance) + '・' + (full ? '報酬は満額' : '報酬' + Math.round(pm * 100) + '%') };
  }
  function starterView(open) {
    var s = open && open.starter;
    if (!s || !Array.isArray(s.quests) || !s.quests.length) return null;
    return { quests: s.quests.map(function (q) { return { id: q.id, name: q.name || String(q.id), reward: q.reward, rewardText: '銀貨' + fmtInt(q.reward) }; }) };
  }

  /* ---------- 戦いの結果（狩り・主・腕試し） ---------- */
  var OUTCOME_TEXT = {
    hunt: { won: '勝った', foe_fled: '相手が逃げた', fled: '逃げ帰った', near_death: '敗れて瀕死になった', died: '戦死した' },
    boss: { won: '主を倒した', foe_fled: '主が退いた', fled: '逃げ帰った', near_death: '敗れて瀕死で戻った（戦死はしない）', died: '戦死した' },
    spar: { won: '勝った', foe_fled: '相手が降参した', fled: '途中で降参した', near_death: '敗れた（死なない）', died: '敗れた' }
  };
  function foeText(foe) {
    if (!foe) return '';
    if (foe.type === 'soldier') return (foe.name || '') + '（' + (FACTION_NAMES[foe.faction] || '兵') + (foe.rank ? '・階級' + foe.rank : '') + '）';
    if (foe.type === 'boss') return foe.name || '大陸の主';
    var bits = [];
    if (foe.family && FAMILY_NAMES[foe.family]) bits.push(FAMILY_NAMES[foe.family]);
    if (typeof foe.danger === 'number') bits.push('危険度' + foe.danger);
    return (foe.name || '魔物') + (bits.length ? '（' + bits.join('・') + '）' : '');
  }
  function lootList(r, E) {
    var out = [];
    if (r && typeof r.silver === 'number' && r.silver > 0) out.push('銀貨+' + num1(r.silver));
    ((r && r.materials) || []).forEach(function (m) { out.push(m.key ? materialName(m.key, E) + (materialPart(m.key) ? '「' + materialPart(m.key) + '」' : '') : (m.name || '素材')); });
    ((r && r.items) || []).forEach(function (it) {
      out.push((it.name || '装備') + (typeof it.soldFor === 'number' ? '（持ち物がいっぱいで銀貨' + num1(it.soldFor) + 'で売った）' : ''));
    });
    return out;
  }
  // kind：'hunt'（result.action.hunts[i]）／'boss'（result.boss）／'spar'（result.spar）
  function battleResultLines(kind, r, E) {
    if (!r) return null;
    var k = OUTCOME_TEXT[kind] ? kind : 'hunt';
    var oc = r.outcome || (r.defeated ? 'won' : null);
    var foe = kind === 'boss' ? r.boss : r.foe;
    var out = OUTCOME_TEXT[k][oc] || '戦った';
    var good = oc === 'won' || oc === 'foe_fled';
    var where = kind === 'hunt' && r.area ? (AREA_NAMES[r.area] || r.area) : (kind === 'spar' ? '騎士団の腕試し' : (kind === 'boss' ? '大陸の主' : ''));
    var loot = kind === 'spar' ? [] : lootList(r, E);
    var title = foeText(foe) || where;
    var lines = (r.lines || []).filter(function (x) { return typeof x === 'string' && x; }).slice(0, 3);
    return { kind: k, where: where, foe: title, outcome: oc, outcomeText: out, good: good, bad: oc === 'near_death' || oc === 'died',
      lines: lines, loot: loot, raid: !!r.raid,
      summary: (where && kind === 'hunt' ? where + '：' : '') + title + '　' + out + (loot.length ? '（' + loot.join('・') + '）' : '') };
  }

  /* =====================================================================
   * 12-20 段階② バッチ2：流派と技・師匠と弟子・進化・希少種族の目覚め
   * 値はすべてサーバーの返事（schools・evolution・masterRequests・master_list の result）から。計算はサーバー。
   * 古い返事（ないとき）は null を返して画面に出さない。どの関数も欠けた項目があっても止まらない
   * ===================================================================== */
  // 流派の名前（src/schools.js の ALL と同じ。テストで照らす。⚠ 名前は仮）
  var SCHOOL_NAMES = { sword: '剣術', spear: '槍術', bow: '弓術', fist: '格闘術', axe: '斧術', dagger: '短剣術',
    light: '光の流派', water: '水の流派', earth: '地の流派', wind: '風の流派', fire: '火の流派', dark: '闇の流派', thunder: '雷の流派',
    time: '時の流派', gravity: '重力の流派', space: '空間の流派', fate: '運命の流派' };
  var SCHOOL_KIND_NAMES = { martial: '武の流派', magic: '魔の流派' };
  var MASTER_KIND_NAMES = { martial: '武の師匠', magic: '魔の師匠' };
  var TECH_STYLE_NAMES = { attack: '攻めの作戦', defend: '守りの作戦', magic: '魔法優先の作戦', any: 'どの作戦でも' };
  // 進化の道と姿の名前（src/evolution.js の PATHS。返事の evolution.paths がないときと、ほかの種族の記録に使う）
  var PATH_INFO = { human_leader: { name: '導き手', forms: ['将', '覇王'] }, human_seeker: { name: '探求者', forms: ['賢人', '大賢者'] },
    beast_pack: { name: '群れの長', forms: ['群れ頭', '獣王'] }, beast_lone: { name: '孤高の狩人', forms: ['狩人', '月影の獣'] },
    winged_white: { name: '白き翼', forms: ['白翼', '熾天使'] }, winged_black: { name: '黒き翼', forms: ['黒翼', '堕天者'] },
    demon_contract: { name: '契約者', forms: ['契約者', '魔公'] }, demon_sword: { name: '魔剣士', forms: ['魔剣士', '魔神'] },
    dwarf_master: { name: '名匠', forms: ['名工', '神匠'] }, dwarf_wall: { name: '鉄壁', forms: ['盾の守り手', '不落の王'] },
    elf_forest: { name: '森の守り手', forms: ['森番', '古樹の主'] }, elf_star: { name: '星読み', forms: ['星読み', '運命の観測者'] },
    dragon_scion: { name: '竜裔', forms: ['竜裔', '竜王'] }, dragon_form: { name: '竜化', forms: ['竜化', '真竜'] } };
  // 希少種族（src/evolution.js の RARE。力の説明は1段階目の強さ）
  var RARE_RACES = {
    time_walker: { name: '刻渡り', theme: '時間', power: '刻戻し', text: '戦いの負けを、一生に1回までなかったことにできる' },
    giant: { name: '巨人', theme: '重力', power: '重き一撃', text: '戦いの強さ+3、相手は先に動けない' },
    between: { name: '狭間の民', theme: '空間', power: '狭間渡り', text: '大陸の移動が通行料なし・すぐ着く（1年に1回）。迷宮から必ず逃げられる' },
    starborn: { name: '星の落とし子', theme: '運命', power: '運命の糸', text: '出来事で良い結果が出る確率が10%上がる' },
    vampire: { name: '吸血鬼', theme: '血', power: '血の渇き', text: '戦いに勝つと体調が10戻る。光の大陸（アルディア）では伸びが2割少ない' }
  };
  // 画面の一言（仕様 batch2-screens-needed.md のまま）
  var SCHOOL_NOTES = ['入門料は道場に払い、大陸の金庫に入ります', '乗り換えると段位は最初から。属性の技能は消えません',
    '属性の技能は、その属性の魔の流派に入っている間だけ伸びます'];
  var TECH_NOTE = '選ばないときは、作戦に合う強い技を自動で使います';
  var MASTER_NOTES = ['師弟の関係は、どちらかが亡くなると終わります', '謝礼はゲーム1年ごとに払います。払えないと関係が終わります',
    '弟子が段位を1つ上げるたびに、師匠に功績が入ります'];
  var EVOLUTION_NOTES = ['条件（道の2つの能力の技能）を満たすと、1年ごとに確率で進化します', '子孫に移ると、子も同じ段の姿になります',
    '転生すると姿は戻りますが、次の人生で進化しやすくなります'];
  var RARE_NOTE = '目覚めさせると、姿と力が変わります。寿命も変わります。断ると、この人生では出ません';
  // プレイヤーの師匠の謝礼の倍率（サーバーは 0〜3。0 = 無料で教える）
  var MASTER_FEE_SCALES = [{ value: 0, label: '無料' }, { value: 0.5, label: '半分' }, { value: 1, label: 'ふつう' }, { value: 2, label: '2倍' }, { value: 3, label: '3倍' }];
  // 報告の出来事の文がないとき（古いサーバー・文の抜け）
  var EVENT_FALLBACK = {
    master_request: '弟子入りの申し込みが届いた。', master_accepted: '師匠の弟子になった。', master_ended: '師弟の関係が終わった。',
    evolution: '姿が変わった（進化した）。', rare_offer: '希少種族の力が眠っている。目覚めさせるか選べる。',
    // 12-20 段階② バッチ3
    duel: '決闘があった。', guild_left: '生まれ変わったので、ギルドを抜けた。いつでも入り直せる。'
  };
  function eventText(e) {
    if (!e) return '';
    if (typeof e.text === 'string' && e.text) return e.text;
    if (e.type === 'duel') return duelEventText(e);
    if (e.type === 'guild_left' && e.guildId && GUILD_NAMES[e.guildId]) return '生まれ変わったので、' + GUILD_NAMES[e.guildId] + 'を抜けた。いつでも入り直せる。';
    return EVENT_FALLBACK[e.type] || '';
  }

  function schoolName(id) { return SCHOOL_NAMES[id] || String(id || '—'); }
  function stageNameOf(stage) { return typeof stage === 'number' && SKILL_NAMES[stage] ? SKILL_NAMES[stage] : '—'; }
  function elementName(id) { return ELEMENT_NAMES[id] || RARE_ELEMENT_NAMES[id] || String(id || '—'); }
  function num2(n) { return typeof n === 'number' && isFinite(n) ? String(Math.round(n * 100) / 100) : '—'; }
  function feeText(n) { return typeof n === 'number' && isFinite(n) ? (n > 0 ? '銀貨' + num1(n) : '無料') : '—'; }

  /* ---------- 流派（open.schools） ---------- */
  // 今の流派（schools.martial / schools.magic）→ 段位の札
  function schoolRankLine(r, kind) {
    if (!r || !r.id) return null;
    var v = typeof r.value === 'number' && isFinite(r.value) ? r.value : null;
    var ceil = typeof r.ceiling === 'number' && isFinite(r.ceiling) && r.ceiling > 0 ? r.ceiling : null;
    var ratio = v === null ? 0 : (ceil ? Math.max(0, Math.min(1, v / ceil)) : Math.max(0, Math.min(1, v / 160)));
    return { id: r.id, kind: kind, kindName: SCHOOL_KIND_NAMES[kind] || '', name: r.name || schoolName(r.id),
      stage: typeof r.stage === 'number' ? r.stage : null, stageName: r.stageName || stageNameOf(r.stage),
      value: v, ceiling: ceil, ratio: ratio, atCeiling: v !== null && ceil !== null && v >= ceil - 0.05,
      valueText: '段位の値 ' + num1(v) + (ceil ? '／上限 ' + num1(ceil) : '') };
  }
  // 覚えている技の1行
  function techniqueLine(t) {
    if (!t || !t.id) return null;
    var styleText = TECH_STYLE_NAMES[t.style] || 'どの作戦でも';
    var mult = typeof t.mult === 'number' && isFinite(t.mult) ? t.mult : null;
    var uses = typeof t.uses === 'number' && isFinite(t.uses) ? t.uses : null;
    var when = (TECH_STYLE_NAMES[t.style] && t.style !== 'any' ? styleText : '作戦') + 'がはまった回に';
    var text = t.text || (mult === null ? when + '使う技' : when + '、傷が' + num2(mult) + '倍' + (uses === null ? '' : '（1回の戦いで' + uses + '回まで）'));
    return { id: t.id, name: t.name || String(t.id), schoolId: t.schoolId || String(t.id).replace(/_\d+$/, ''),
      schoolName: schoolName(t.schoolId || String(t.id).replace(/_\d+$/, '')), stageName: t.stageName || '—', style: t.style || 'any',
      styleText: styleText, mult: mult, multText: mult === null ? '—' : '傷×' + num2(mult), uses: uses,
      usesText: uses === null ? '—' : '1回の戦いで' + uses + '回', text: text, fromMaster: t.from === 'master', chosen: !!t.chosen };
  }
  // 入れる流派の1行（schools.joinable の1つ）
  function joinLine(j, E, cur) {
    var reasons = Array.isArray(j.reasons) ? j.reasons.filter(function (x) { return typeof x === 'string' && x; }) : [];
    var current = !!(cur && cur.id === j.id) || reasons.indexOf('もう入っている') >= 0;
    var fee = typeof j.fee === 'number' && isFinite(j.fee) ? j.fee : null;
    var place = j.kind === 'magic' && !j.rare && j.continent ? contName(E, j.continent) + 'の道場' : (j.rare ? '師匠についてだけ' : 'どの大陸にも道場');
    return { id: j.id, kind: j.kind === 'magic' ? 'magic' : 'martial', name: j.name || schoolName(j.id), rare: !!j.rare,
      relatedText: (j.related || []).map(function (id) { return abilName(E, id); }).join('・'),
      fee: fee, free: !!j.free, feeText: current ? '' : j.free ? '入門料なし（前の人生で入っていた）' : (fee ? '入門料 銀貨' + fmtInt(fee) : (fee === 0 ? '入門料なし' : '')),
      ok: j.ok === true && !current, current: current, switching: !!cur && !current,
      reasonsText: current ? '' : reasons.join('・'), placeText: place };
  }
  function schoolsView(open, E) {
    var s = open && open.schools;
    if (!s) return null;
    var martial = schoolRankLine(s.martial, 'martial'), magic = schoolRankLine(s.magic, 'magic');
    var es = s.elementSkill || {};
    var elementSkills = Object.keys(es).filter(function (k) { return typeof es[k] === 'number'; }).map(function (k) {
      return { id: k, name: elementName(k), stage: es[k], stageName: stageNameOf(es[k]), current: !!(magic && magic.id === k) };
    }).sort(function (a, b) { return (b.stage - a.stage) || (a.id < b.id ? -1 : 1); });
    var tm = s.trainingMults || {};
    var trainingMults = Object.keys(tm).filter(function (k) { return typeof tm[k] === 'number' && isFinite(tm[k]) && Math.abs(tm[k] - 1) > 0.0005; })
      .map(function (k) { return { id: k, name: abilName(E, k), mult: tm[k], text: '×' + num2(tm[k]) }; });
    var techniques = (Array.isArray(s.techniques) ? s.techniques : []).map(techniqueLine).filter(Boolean);
    var chosen = Array.isArray(s.chosen) ? s.chosen.filter(function (x) { return typeof x === 'string'; })
      : techniques.filter(function (t) { return t.chosen; }).map(function (t) { return t.id; });
    var chosenNames = chosen.map(function (id) { var t = techniques.filter(function (x) { return x.id === id; })[0]; return t ? t.name : null; }).filter(Boolean);
    var joinable = { martial: [], magic: [] };
    (Array.isArray(s.joinable) ? s.joinable : []).forEach(function (j) {
      if (!j || !j.id) return;
      var line = joinLine(j, E, j.kind === 'magic' ? magic : martial);
      joinable[line.kind].push(line);
    });
    var masters = s.masters || {}, disc = s.disciples || {};
    var count = function (k) { return Array.isArray(disc[k]) ? disc[k].length : 0; };
    return { martial: martial, magic: magic, elementSkills: elementSkills, trainingMults: trainingMults, techniques: techniques,
      techSlots: typeof s.techSlots === 'number' && s.techSlots > 0 ? s.techSlots : 2, chosen: chosen,
      chosenText: chosenNames.length ? chosenNames.join('・') : '自動', joinable: joinable,
      hasMaster: { martial: !!masters.martial, magic: !!masters.magic }, discipleCount: { martial: count('martial'), magic: count('magic') },
      awakened: s.awakened || null, awakenedName: s.awakened ? elementName(s.awakened) : null,
      summary: [martial, magic].filter(Boolean).map(function (x) { return x.name; }).join('・') || 'まだ入っていない' };
  }
  // 技を選ぶ：max（2）まで。選んである技を押すと外す。いっぱいのときは最後の1つと入れ替える
  function techniqueToggle(sel, id, max) {
    var m = typeof max === 'number' && max > 0 ? max : 2;
    var s = (sel || []).slice(), at = s.indexOf(id);
    if (at >= 0) { s.splice(at, 1); return s; }
    if (s.length < m) s.push(id); else s[m - 1] = id;
    return s.slice(0, m);
  }
  // set_techniques に送る中身（同じ技は1つ、max まで）
  function techniqueParams(sel, max) {
    var m = typeof max === 'number' && max > 0 ? max : 2, out = [];
    (sel || []).forEach(function (x) { if (typeof x === 'string' && x && out.indexOf(x) < 0) out.push(x); });
    return { ids: out.slice(0, m) };
  }

  /* ---------- 師匠と弟子（master_list の result） ---------- */
  function masterListView(res, E) {
    if (!res || typeof res !== 'object') return null;
    var npcList = Array.isArray(res.npcMasters) ? res.npcMasters : [];
    var npcName = function (ref) { var n = npcList.filter(function (x) { return x && x.npc === ref; })[0]; return n ? n.name : null; };
    var npc = npcList.filter(function (m) { return m && m.npc; }).map(function (m) {
      var aff = m.affection || null;
      var reasons = Array.isArray(m.reasons) ? m.reasons.filter(function (x) { return typeof x === 'string' && x; }) : [];
      return { npc: m.npc, name: m.name || '（名前なし）', schoolId: m.schoolId || null, schoolName: m.schoolName || schoolName(m.schoolId),
        kind: m.kind === 'magic' ? 'magic' : 'martial', kindName: SCHOOL_KIND_NAMES[m.kind === 'magic' ? 'magic' : 'martial'],
        stageName: m.stageName || stageNameOf(m.stage), fee: typeof m.fee === 'number' ? m.fee : null,
        feeText: '謝礼 ' + feeText(m.fee) + '／1年',
        affText: aff && typeof aff.need === 'number' ? '好感度 ' + num1(aff.have || 0) + '／' + num1(aff.need) : '',
        ok: m.ok === true, reasonsText: reasons.join('・'), continentName: m.continent ? contName(E, m.continent) : '' };
    });
    var mine = {}, disciples = {}, asMaster = {};
    ['martial', 'magic'].forEach(function (k) {
      var m = res.masters && res.masters[k];
      if (m) {
        // 12-20 サーバーがネームドの師匠の名前を返すようになった。古い返事（枠のid）のときだけ一覧から名前を探す
        var nm = m.name && m.name !== m.ref && !(m.kind === 'npc' && /^[a-z]+_\d+$/.test(m.name)) ? m.name : null;
        if (!nm && m.kind === 'npc') nm = npcName(m.ref);
        mine[k] = { kind: k, kindName: MASTER_KIND_NAMES[k], isNpc: m.kind === 'npc', name: nm || (m.kind === 'npc' ? '街の人（ネームド）' : 'プレイヤー'),
          schoolName: schoolName(m.schoolId), stageName: stageNameOf(m.stage), fee: typeof m.fee === 'number' ? m.fee : null,
          feeText: '謝礼 ' + feeText(m.fee) + '／1年' };
      } else mine[k] = null;
      // 12-20 弟子はキャラIDつき（破門に使う）。古い返事は名前だけ・IDなし
      disciples[k] = (res.disciples && Array.isArray(res.disciples[k]) ? res.disciples[k] : []).map(function (d) {
        if (typeof d === 'string') return { name: d, charId: null, kind: k };
        return { name: d && d.name ? d.name : '（亡くなった人）', charId: d && typeof d.charId === 'string' ? d.charId : null, kind: k };
      });
      var am = res.asMaster && res.asMaster[k];
      if (am) {
        var base = typeof am.stage === 'number' ? am.stage + 1 : null;
        // 12-20 サーバーが謝礼の倍率（feeScale）を返すようになった。古い返事は 謝礼÷(10×(段位+1)) から出す（12-20 銀貨10倍）
        var scale = typeof am.feeScale === 'number' ? am.feeScale : (base && typeof am.fee === 'number' ? Math.round(am.fee / (10 * base) * 100) / 100 : null);
        var cap = typeof am.cap === 'number' ? am.cap : 0, n = typeof am.count === 'number' ? am.count : disciples[k].length;
        asMaster[k] = { kind: k, kindName: SCHOOL_KIND_NAMES[k], stageName: stageNameOf(am.stage), cap: cap, count: n, full: n >= cap,
          countText: '弟子 ' + n + '／' + cap + '人', fee: typeof am.fee === 'number' ? am.fee : null, feeText: '謝礼 ' + feeText(am.fee) + '／1年', scale: scale };
      } else asMaster[k] = null;
    });
    var requests = (Array.isArray(res.requests) ? res.requests : []).filter(function (r) { return r && r.id; }).map(function (r) {
      var k = r.kind === 'magic' ? 'magic' : 'martial';
      return { id: r.id, kind: k, kindName: SCHOOL_KIND_NAMES[k], schoolName: schoolName(r.schoolId), name: r.name || '（名前なし）', atMs: typeof r.atMs === 'number' ? r.atMs : null };
    });
    var scaleNow = typeof res.feeScale === 'number' ? res.feeScale
      : (asMaster.martial && asMaster.martial.scale !== null ? asMaster.martial.scale : (asMaster.magic ? asMaster.magic.scale : null));
    return { npc: npc, mine: mine, disciples: disciples, asMaster: asMaster, requests: requests,
      canTeach: !!(asMaster.martial || asMaster.magic), feeScale: scaleNow };
  }
  // プレイヤーへの弟子入りの申し込み（名前#番号 と 武・魔）
  function masterRequestParams(raw, kind) {
    if (kind !== 'martial' && kind !== 'magic') return { ok: false, params: null, error: '武の流派か魔の流派かを選んでください' };
    var d = parseFriendDisplay(raw);
    if (!d.ok) return { ok: false, params: null, error: d.error };
    return { ok: true, params: { display: d.display, kind: kind }, error: null };
  }
  function feeScaleLabel(x) {
    var f = MASTER_FEE_SCALES.filter(function (s) { return typeof x === 'number' && Math.abs(s.value - x) < 0.001; })[0];
    return f ? f.label : (typeof x === 'number' && isFinite(x) ? num2(x) + '倍' : '—');
  }

  /* ---------- 進化（open.evolution） ---------- */
  function pathInfo(id, paths) {
    var p = (paths || []).filter(function (x) { return x && x.id === id; })[0];
    if (p && p.name) return { name: p.name, forms: Array.isArray(p.forms) ? p.forms : (PATH_INFO[id] ? PATH_INFO[id].forms : []) };
    return PATH_INFO[id] || null;
  }
  function rareInfo(id) { return RARE_RACES[id] || null; }
  // 姿の名前：'human_leader_1' →「導き手の道「将」」、'time_walker' / 'giant#2' →「希少種族「巨人」（2段階）」、{ path, tier } / { rare, rareStage }
  function formNameOf(to, paths) {
    var path = null, tier = null, rare = null, rs = 1, m;
    if (to && typeof to === 'object') { path = to.path || null; tier = to.tier || null; rare = to.rare || null; rs = to.rareStage || 1; }
    else if (typeof to === 'string') {
      if ((m = /^([a-z_]+)#(\d)$/.exec(to))) { rare = m[1]; rs = +m[2]; }
      else if (RARE_RACES[to]) rare = to;
      else if ((m = /^([a-z]+_[a-z]+)_(\d)$/.exec(to))) { path = m[1]; tier = +m[2]; }
    }
    if (rare) { var r = rareInfo(rare); return '希少種族「' + (r ? r.name : rare) + '」' + (rs > 1 ? '（' + rs + '段階）' : ''); }
    if (path) {
      var p = pathInfo(path, paths), f = p && tier ? p.forms[tier - 1] : null;
      return (p ? p.name : path) + 'の道「' + (f || '—') + '」';
    }
    return typeof to === 'string' && to ? to : '—';
  }
  function perYearText(p) {
    if (typeof p !== 'number' || !isFinite(p)) return '—';
    var pct = p * 100;
    return '1年に' + (pct >= 1 ? String(Math.round(pct * 10) / 10) : String(Math.round(pct * 100) / 100)) + '%';
  }
  var CANDIDATE_KIND = { tier1: '1段目', tier2: '2段目', rare: '希少種族', rareStage: '希少種族の次の段階' };
  function rareOfferView(offer) {
    if (!offer || !offer.rare) return null;
    // 12-20 サーバーが名前・テーマ・力の説明を届けるようになった。古い返事のときだけ画面の表を使う
    var r = rareInfo(offer.rare), s = function (v) { return typeof v === 'string' && v ? v : null; };
    return { id: offer.rare, name: s(offer.name) || (r ? r.name : String(offer.rare)), theme: s(offer.theme) || (r ? r.theme : ''),
      powerName: s(offer.powerName) || (r ? r.power : ''), powerText: s(offer.powerText) || (r ? r.text : ''),
      description: s(offer.description) || '', curse: offer.curse === true,
      ageText: typeof offer.age === 'number' ? offer.age + '歳のときに分かった' : '' };
  }
  function evolutionView(open, E) {
    var ev = open && open.evolution;
    if (!ev) return null;
    var ch = open.character || {}, f = ev.form || { kind: 'base' }, paths = Array.isArray(ev.paths) ? ev.paths : [];
    var baseRace = f.baseRace || (E && ch.race ? raceNameOf(E, ch.race) : '');
    var form;
    if (f.kind === 'rare') form = { kind: 'rare', name: f.name || '希少種族', line: '希少種族・' + (f.theme || '') + (f.artTier ? '・' + f.artTier + '段階' : ''), tierText: (f.artTier || 1) + '段階' };
    else if (f.kind === 'form') form = { kind: 'form', name: f.name || '—', line: (f.path || '') + 'の道・' + (f.tier || 1) + '段目', tierText: (f.tier || 1) + '段目' };
    else form = { kind: 'base', name: '種族のまま', line: (baseRace || f.name || '') + '（まだ進化していない）', tierText: '' };
    form.baseRace = baseRace;
    form.artTier = typeof f.artTier === 'number' ? f.artTier : 0;
    var curPath = f.kind === 'form' && typeof f.id === 'string' ? f.id.replace(/_\d+$/, '') : null;
    var powers = (Array.isArray(ev.powers) ? ev.powers : []).filter(Boolean).map(function (p) {
      return { name: p.name || '力', text: p.text || '', base: !!p.base, tag: p.base ? 'もとの力' : '進化の力' };
    });
    var pathList = paths.filter(function (p) { return p && p.id; }).map(function (p) {
      var forms = Array.isArray(p.forms) ? p.forms : (PATH_INFO[p.id] ? PATH_INFO[p.id].forms : []);
      return { id: p.id, name: p.name || (PATH_INFO[p.id] || {}).name || p.id, forms: forms, formsText: forms.join(' → '),
        abilitiesText: (p.abilities || []).map(function (a) { return abilName(E, a); }).join('・'), role: p.role || '', current: p.id === curPath };
    });
    var candidates = (Array.isArray(ev.candidates) ? ev.candidates : []).filter(Boolean).map(function (c) {
      return { name: formNameOf(c.to, paths), kindText: CANDIDATE_KIND[c.kind] || '', perYear: c.perYear, chanceText: perYearText(c.perYear) };
    });
    var history = (Array.isArray(ev.history) ? ev.history : []).filter(Boolean).slice().reverse().map(function (h) {
      return { when: (typeof h.life === 'number' && h.life > 1 ? h.life + '人目・' : '') + (typeof h.age === 'number' ? h.age + '歳' : ''), text: formNameOf(h.to, paths) + 'になった' };
    });
    var mem = ev.memory && (ev.memory.tier || ev.memory.rare) ? ev.memory : null;
    var memoryText = mem ? '前の人生で' + (mem.rare ? formNameOf({ rare: mem.rare }, paths) : (mem.path ? formNameOf({ path: mem.path, tier: mem.tier }, paths) : mem.tier + '段目')) + 'まで進化していました。この人生では進化しやすくなっています' : null;
    var choice = null;
    if (ev.choice && Array.isArray(ev.choice.options)) {
      var c = ev.choice, tier = c.tier || 1;
      choice = { tier: tier, reason: c.reason || null, chosen: c.chosen || null,
        reasonText: c.reason === 'descendant' ? '種族の違う子に移りました。どちらの道の姿になるか選べます（段はそのまま）。'
          : '両方の道の候補になりました。どちらの道に進むか選べます（段はそのまま）。',
        options: c.options.map(function (id) {
          var p = pathInfo(id, paths);
          return { id: id, name: p ? p.name : id, formName: p && p.forms[tier - 1] ? p.forms[tier - 1] : '—', current: id === c.chosen };
        }) };
    }
    return { form: form, powers: powers, paths: pathList, candidates: candidates, history: history, memoryText: memoryText,
      notes: EVOLUTION_NOTES.slice(),
      choice: choice, rareOffer: rareOfferView(ev.rareOffer), summary: f.kind === 'base' ? '種族のまま' : form.name };
  }
  // ホームの「自分」の小さな印（届いた弟子入りの申し込みの数・進化で答えること）
  function selfPills(open) {
    var n = open && typeof open.masterRequests === 'number' && open.masterRequests > 0 ? Math.floor(open.masterRequests) : 0;
    var ev = open && open.evolution;
    return { masters: n ? '申し込み' + n : null, evolution: ev && ev.rareOffer ? '目覚め' : (ev && ev.choice ? '道を選ぶ' : null) };
  }

  /* =====================================================================
   * 12-20 段階② バッチ3：決闘・ギルド・ギルドと市場のチャット・戦いタブ
   * 値はすべてサーバーの返事（duel・guild・duel_challenge・duel_history・guild_list・chat_list）から。決闘の計算はサーバー。
   * 古い返事（ないとき）は null を返して画面に出さない。どの関数も欠けた項目があっても止まらない
   * ===================================================================== */
  // ギルドの名前（src/guilds.js の GUILDS と同じ。テストで照らす。報告の言い換えに使う）
  var GUILD_NAMES = { white_prayer: '白き祈りの院', silver_scale: '銀秤商会', hammer_forge: '槌と炉の組合', wandering_band: '風来の旅団',
    dawn_blade: '暁の剣団', old_books: '古書の学府', blue_lamp: '蒼き灯の会' };
  // 画面の一言（仕様 batch3-screens-needed.md のまま）
  var DUEL_NOTES = { noDeath: '負けても死なない。体調が下がるだけ', stakeOff: '力の差が大きいので、アイテムは賭けられません',
    stake: '相手も受ける設定のときだけ賭けになります。取られうるのは身に着けている装備と持ち物の装備から1つ' };
  var DUEL_SETTINGS_NOTES = ['ログアウト中も、この設定で戦います', 'アイテムを賭ける設定は、ほかの人には見えません'];
  var GUILD_NOTES = ['入れるのは全体で1つ。条件なし。抜けてもすぐ入り直せます', '子孫に移ってもそのまま、転生すると抜けます', '得意な職業は段階③で効きます'];
  var DUEL_ERRORS = {
    not_found: '相手が見つかりません', self: '自分には挑めません', target_sleeping: '相手は眠っています',
    target_protected: '相手は決闘に負けたばかりです', other_continent: '同じ大陸にいる人にだけ挑めます', blocked: 'この相手とは決闘できません',
    daily_limit: '今日はもう10回挑みました', target_dead: '相手は亡くなっています', target_cannot_fight: '相手は今戦えません（成人の儀の前・瀕死）',
    cannot_fight: '今は戦えません', no_action_points: '行動力が足りません', bad_settings: '決闘の設定の選び方が正しくありません。選び直してください',
    target_missing: '相手が見つかりません', dead: 'キャラクターは亡くなっています'
  };
  var GUILD_ERRORS = {
    in_other_guild: '入れるギルドは1つだけです。先に今のギルドを抜けてください', already_member: 'もうこのギルドに入っています',
    not_member: 'どのギルドにも入っていません', dead: 'キャラクターは亡くなっています', no_character: 'キャラクターがまだいません',
    unknown_guild: 'そのギルドはありません'
  };
  function hasJa(msg) { return !!msg && /[^\x00-\x7f]/.test(String(msg)); }
  // 残りの時間（分まで）。60分以上は「◯時間◯分」
  function minutesText(ms) {
    var m = Math.max(1, Math.ceil(ms / 60000));
    if (m < 60) return m + '分';
    var hh = Math.floor(m / 60), mm = m % 60;
    return hh + '時間' + (mm ? mm + '分' : '');
  }
  // 決闘のエラー → 画面の文（target_protected はサーバーの残り時間を後ろに付ける）
  function duelErrorMessage(code, message, status) {
    if (code === 'target_protected') {
      var mm = /あと[0-9０-９]+分/.exec(String(message || ''));
      return DUEL_ERRORS.target_protected + (mm ? '（' + mm[0] + '）' : (hasJa(message) ? '（' + String(message) + '）' : ''));
    }
    if (code === 'bad_strategy') return API_MESSAGES_MORE.bad_strategy;
    if (code && DUEL_ERRORS[code]) return DUEL_ERRORS[code];
    if (status === 429) return DUEL_ERRORS.daily_limit;
    return apiErrorMessage2(code, message, status);
  }
  function guildErrorMessage(code, message, status) {
    if (code === 'in_other_guild' && hasJa(message)) return String(message).replace(/。$/, '');
    if (code && GUILD_ERRORS[code]) return GUILD_ERRORS[code];
    return apiErrorMessage2(code, message, status);
  }
  // チャットのエラー（ギルドと市場で増えた分）。rate は市場の待つ秒（rateSeconds）
  function chatErrorMessage(code, message, status, room, rate) {
    if (code === 'not_member') return 'ギルドに入っていないので、ギルドの部屋は使えません';
    if (code === 'not_your_guild') return '自分のギルドの部屋だけで話せます';
    if (code === 'rate_limited' && (room === 'market' || /market/i.test(String(message || '')))) {
      var w = /wait\s*(\d+)\s*s/i.exec(String(message || ''));
      return '市場は' + (rate || 30) + '秒に1回だけ送れます' + (w ? '（あと' + w[1] + '秒）' : '');
    }
    return apiErrorMessage2(code, message, status);
  }
  // 市場の送るボタンを待たせる残りの秒（0 = 送れる）
  function marketWaitLeft(lastSentMs, nowMs, rateSeconds) {
    if (typeof lastSentMs !== 'number' || !isFinite(lastSentMs)) return 0;
    var r = typeof rateSeconds === 'number' && rateSeconds > 0 ? rateSeconds : 30;
    var left = lastSentMs + r * 1000 - nowMs;
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }
  // rate_limited の文の「wait 12s」から、待つ時刻を作る（読めなければ rateSeconds いっぱい）
  function marketRetryAt(message, nowMs, rateSeconds) {
    var w = /wait\s*(\d+)\s*s/i.exec(String(message || ''));
    var sec = w ? Number(w[1]) : (typeof rateSeconds === 'number' && rateSeconds > 0 ? rateSeconds : 30);
    var r = typeof rateSeconds === 'number' && rateSeconds > 0 ? rateSeconds : 30;
    return nowMs - (r - sec) * 1000; // 「最後に送った時刻」として持つ
  }

  /* ---------- 決闘の様子（open.duel か返事の duelStatus） ---------- */
  function duelStatusView(d, nowMs) {
    if (!d || typeof d !== 'object') return null;
    var left = 0;
    if (typeof d.protectedUntilMs === 'number' && isFinite(d.protectedUntilMs) && typeof nowMs === 'number') left = Math.max(0, d.protectedUntilMs - nowMs);
    else if (typeof d.protectedMsLeft === 'number' && isFinite(d.protectedMsLeft)) left = Math.max(0, d.protectedMsLeft);
    var limit = typeof d.dailyLimit === 'number' ? d.dailyLimit : null;
    var todayLeft = typeof d.todayLeft === 'number' ? d.todayLeft : (limit !== null && typeof d.today === 'number' ? Math.max(0, limit - d.today) : null);
    var w = typeof d.wins === 'number' && isFinite(d.wins) ? d.wins : 0, l = typeof d.losses === 'number' && isFinite(d.losses) ? d.losses : 0;
    return { available: d.available !== false, protectedMsLeft: left,
      protectedText: left > 0 ? '決闘に負けたので、あと' + minutesText(left) + ' 挑まれません。自分から挑むと外れます' : null,
      todayLeft: todayLeft, dailyLimit: limit,
      todayText: todayLeft === null ? null : '今日あと' + todayLeft + '回' + (limit !== null ? '（1日' + limit + '回まで）' : ''),
      recordText: w + '勝' + l + '敗', settings: duelSettingsView(d) };
  }
  var ITEM_STAKE_NAMES = { accept: '受ける', decline: '受けない', ask: 'そのつど聞く（ログアウト中は受けない）' };
  // 決闘の設定（duel.settings）。ownStrategy が false なら ふだんの作戦を使っている
  function duelSettingsView(d) {
    var st = d && d.settings && typeof d.settings === 'object' ? d.settings : null;
    if (!st) return null;
    var strat = st.strategy && typeof st.strategy === 'object' ? st.strategy : {};
    var style = strat.style && STRATEGY_STYLES.some(function (x) { return x.id === strat.style; }) ? strat.style : 'auto';
    var f = typeof strat.fleeAt === 'number' && isFinite(strat.fleeAt) ? Math.max(0, Math.min(0.9, strat.fleeAt)) : DEFAULT_FLEE_AT;
    var own = st.ownStrategy === true;
    var stake = typeof st.itemStake === 'string' ? st.itemStake : 'decline';
    var text = styleName(style) + '・' + (f <= 0 ? '逃げない' : Math.round(f * 10) + '割で逃げる');
    return { style: style, fleeAt: f, own: own, itemStake: stake, itemStakeText: ITEM_STAKE_NAMES[stake] || '受けない',
      strategyText: own ? text : 'ふだんの作戦（' + text + '）', text: (own ? text : 'ふだんの作戦') + '・アイテムは' + (ITEM_STAKE_NAMES[stake] || '受けない').replace(/（.*）$/, '') };
  }
  // duel_settings に送る中身（保存）。d = { style, fleeAt, itemStake, useMain }
  function duelSettingsParams(d) {
    d = d || {};
    if (d.useMain) return { useMainStrategy: true, itemStake: d.itemStake === 'accept' ? 'accept' : 'decline' };
    var sp = strategyParams(d.style, d.fleeAt);
    return { style: sp.style, fleeAt: sp.fleeAt, itemStake: d.itemStake === 'accept' ? 'accept' : 'decline' };
  }
  // 挑む相手 → duel_challenge の params。t = { display } か { charId }。o = { itemStake, strategy: { style, fleeAt }, preview }
  function duelChallengeParams(t, o) {
    o = o || {};
    var p = {};
    if (t && typeof t.charId === 'string' && t.charId) p.targetCharId = t.charId;
    else {
      var d = parseFriendDisplay(t && t.display);
      if (!d.ok) return { ok: false, params: null, error: d.error };
      p.target = d.display;
    }
    if (o.preview) p.preview = true;
    else {
      if (o.itemStake === true) p.itemStake = true;
      if (o.strategy) p.strategy = strategyParams(o.strategy.style, o.strategy.fleeAt);
    }
    return { ok: true, params: p, error: null };
  }
  // 見込み（preview の result）→ 画面
  function duelPreviewView(r) {
    if (!r || typeof r !== 'object') return null;
    var c = typeof r.winChance === 'number' && isFinite(r.winChance) ? Math.max(0, Math.min(1, r.winChance)) : null;
    var share = typeof r.silverShare === 'number' && isFinite(r.silverShare) ? r.silverShare : 0.05;
    var apc = typeof r.actionPointCost === 'number' ? r.actionPointCost : 1;
    var allowed = r.itemStakeAllowed === true;
    return { opponent: r.opponent ? String(r.opponent) : (r.opponentName ? String(r.opponentName) : '相手'), percent: c === null ? null : Math.round(c * 100),
      percentText: c === null ? '—' : Math.round(c * 100) + '%', risky: c !== null && c < 0.5,
      lines: ['勝つと相手の持ち金の最大' + Math.round(share * 100) + '%（見込みが高いほど少ない）', DUEL_NOTES.noDeath, '行動力' + apc],
      itemStakeAllowed: allowed, stakeOffText: allowed ? null : DUEL_NOTES.stakeOff, stakeNote: DUEL_NOTES.stake };
  }
  // 決闘の結果（result.duel）→ 戦いのカードの形（battleCard と同じ）＋まとめ
  function duelResultView(d) {
    if (!d || typeof d !== 'object') return null;
    var won = d.won === true;
    var lines = Array.isArray(d.lines) ? d.lines.map(String) : [];
    var loot = [];
    var silver = typeof d.silver === 'number' && isFinite(d.silver) ? d.silver : 0;
    if (silver > 0) loot.push('銀貨' + num1(silver) + (won ? 'を手に入れた' : 'を取られた'));
    var itemName = d.item && d.item.name ? String(d.item.name) : (d.itemName ? String(d.itemName) : null);
    if (itemName) loot.push('「' + itemName + '」を' + (won ? '奪った' : '奪われた'));
    var stake = d.itemStake && typeof d.itemStake === 'object' ? d.itemStake : null;
    var stakeText = stake && stake.asked ? (stake.used ? 'アイテムを賭けた' : 'アイテムは賭けにならなかった') : null;
    var opp = d.opponent ? String(d.opponent) : (d.opponentName ? String(d.opponentName) : '相手');
    var out = won ? '勝った' : '負けた';
    return { kind: 'duel', where: null, foe: opp, outcome: won ? 'won' : 'lost', outcomeText: out, good: won, bad: !won,
      lines: lines, loot: loot, stakeText: stakeText, raid: false,
      protectedText: won ? null : '負けたので、しばらく挑まれません（自分から挑むと外れます）',
      summary: opp + 'との決闘　' + out + (loot.length ? '（' + loot.join('・') + '）' : '') };
  }
  // 月/日 時:分（offsetMin は世界協定時からのずれ。日本 = 540）
  function dateTimeText(atMs, offsetMin) {
    if (typeof atMs !== 'number' || !isFinite(atMs)) return '';
    var off = (typeof offsetMin === 'number' ? offsetMin : -new Date(atMs).getTimezoneOffset()) * 60000;
    var a = new Date(atMs + off);
    return (a.getUTCMonth() + 1) + '/' + a.getUTCDate() + ' ' + a.getUTCHours() + ':' + ('0' + a.getUTCMinutes()).slice(-2);
  }
  // 決闘の記録の1行：「12/20 15:04 ミナ#0421 に挑まれ、勝った（銀貨44）」
  function duelHistoryLine(x, offsetMin) {
    if (!x) return '';
    var opp = x.opponent ? String(x.opponent) : '（不明）';
    var extra = [];
    if (typeof x.silver === 'number' && x.silver > 0) extra.push('銀貨' + num1(x.silver));
    if (x.itemName) extra.push('「' + String(x.itemName) + '」');
    return (dateTimeText(x.atMs, offsetMin) + ' ' + opp + ' に' + (x.challenged ? '挑まれ、' : '挑み、') + (x.won ? '勝った' : '負けた') +
      (extra.length ? '（' + extra.join('・') + '）' : '')).trim();
  }
  function duelHistoryView(r, offsetMin) {
    if (!r || typeof r !== 'object') return null;
    var list = Array.isArray(r.duels) ? r.duels : [];
    var keep = typeof r.keepDays === 'number' ? r.keepDays : 30;
    return { items: list.filter(Boolean).map(function (x, i) {
      return { id: x.id || 'd' + i, text: duelHistoryLine(x, offsetMin), won: x.won === true, lines: Array.isArray(x.lines) ? x.lines.map(String) : [] };
    }), keepText: '記録は' + keep + '日のこします' };
  }
  // 報告の「決闘」（text がないとき）
  function duelEventText(e) {
    if (!e || !e.opponent) return EVENT_FALLBACK.duel;
    var t = String(e.opponent) + (e.challenged ? 'に決闘を挑まれ、' : 'に決闘を挑み、') + (e.won ? '勝った' : '敗れた');
    if (typeof e.silver === 'number' && e.silver > 0) t += '（銀貨' + num1(e.silver) + (e.won ? 'を手に入れた' : 'を取られた') + '）';
    return t + '。';
  }

  /* ---------- ギルド ---------- */
  function guildRowValue(open) {
    if (!open || !(('guild' in open) || open.duel)) return null; // 古いサーバー：行を出さない
    var g = open.guild;
    return g && g.guildId ? (g.name || GUILD_NAMES[g.guildId] || 'ギルド') : '入っていない';
  }
  function guildListView(r, E) {
    if (!r || typeof r !== 'object') return null;
    var mine = r.mine && r.mine.guildId ? r.mine : null;
    var guilds = (Array.isArray(r.guilds) ? r.guilds : []).filter(function (g) { return g && g.guildId; }).map(function (g) {
      var isMine = g.mine === true || (!!mine && mine.guildId === g.guildId);
      var owner = g.owner && typeof g.owner === 'object' ? g.owner : null;
      var profs = Array.isArray(g.favoredProfessions) ? g.favoredProfessions.map(String) : [];
      return { id: g.guildId, name: g.name || GUILD_NAMES[g.guildId] || String(g.guildId), fullName: g.fullName || g.name || GUILD_NAMES[g.guildId] || String(g.guildId),
        continentName: g.continent ? contName(E, g.continent) : '—', elementName: g.element ? elementName(g.element) : '—',
        professionsText: profs.length ? profs.join('・') : '—',
        ownerText: owner ? (owner.name ? String(owner.name) : (owner.kind === 'npc' ? 'NPC' : 'プレイヤー')) : '—',
        membersText: typeof g.members === 'number' ? g.members + '人' : '—', mine: isMine,
        action: isMine ? 'leave' : (mine ? 'switch' : 'join') };
    });
    var guildRoom = (Array.isArray(r.rooms) ? r.rooms : []).filter(function (x) { return x && x.room === 'guild'; })[0] || null;
    return { guilds: guilds, mine: mine ? { id: mine.guildId, name: mine.name || GUILD_NAMES[mine.guildId] || mine.guildId } : null,
      rooms: Array.isArray(r.rooms) ? r.rooms : [], roomName: guildRoom && guildRoom.name ? guildRoom.name : null, notes: GUILD_NOTES.slice() };
  }
  function guildJoinParams(guildId, switching) { var p = { guildId: String(guildId) }; if (switching) p.switch = true; return p; }

  /* ---------- 戦いタブの上の札 ---------- */
  // 段階②の返事か（どれかがあれば）
  function hasStage2(open) {
    if (!open) return false;
    return ['gear', 'hunt', 'boss', 'schools', 'evolution', 'duel', 'starter', 'continentTreasury'].some(function (k) { return open[k] !== undefined && open[k] !== null; }) ||
      'guild' in open;
  }
  function battleSummary(open, nowMs) {
    if (!open) return null;
    var sv = strategyView(open), hv = huntView(open), dv = duelStatusView(open.duel, nowMs);
    var lines = [];
    if (sv) lines.push('作戦 ' + sv.styleName + (sv.isDefault ? '（まだ決めていない）' : '') + '・' + sv.fleeText);
    if (dv && dv.todayText) lines.push('決闘 ' + dv.todayText + '・' + dv.recordText);
    return { lines: lines, warning: hv && hv.blockedText ? hv.blockedText : null, protectedText: dv ? dv.protectedText : null, stage2: hasStage2(open) };
  }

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
    uiCurrent: uiCurrent, pageTitle: pageTitle, barInfo: barInfo, combatPowerOf: combatPowerOf, hudInfo: hudInfo, regionView: regionView, seasonText: seasonText, stageLabel: stageLabel,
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
    chatTimeText: chatTimeText, badgeText: badgeText, realtimeStatusText: realtimeStatusText,
    // 12-20 段階② バッチ1
    CONTINENT_NAMES: CONTINENT_NAMES, ELEMENT_NAMES: ELEMENT_NAMES, RARE_ELEMENT_NAMES: RARE_ELEMENT_NAMES, FAMILY_NAMES: FAMILY_NAMES,
    ABILITY_NAMES: ABILITY_NAMES, AREA_NAMES: AREA_NAMES, SLOT_ORDER: SLOT_ORDER, SPAR_RANKS: SPAR_RANKS, BOSS_PART_NAMES: BOSS_PART_NAMES,
    STRATEGY_STYLES: STRATEGY_STYLES, FLEE_OPTIONS: FLEE_OPTIONS, DEFAULT_FLEE_AT: DEFAULT_FLEE_AT, fleeText: fleeText,
    strategyView: strategyView, strategyParams: strategyParams, huntView: huntView, sparRanks: sparRanks,
    materialName: materialName, materialPart: materialPart, itemLine: itemLine, gearView: gearView, findGearItem: findGearItem,
    shopView: shopView, bossView: bossView, treasuryText: treasuryText, starterView: starterView, battleResultLines: battleResultLines,
    // 12-20 段階② バッチ2
    SCHOOL_NAMES: SCHOOL_NAMES, SCHOOL_KIND_NAMES: SCHOOL_KIND_NAMES, TECH_STYLE_NAMES: TECH_STYLE_NAMES, PATH_INFO: PATH_INFO, RARE_RACES: RARE_RACES,
    SCHOOL_NOTES: SCHOOL_NOTES, TECH_NOTE: TECH_NOTE, MASTER_NOTES: MASTER_NOTES, EVOLUTION_NOTES: EVOLUTION_NOTES, RARE_NOTE: RARE_NOTE,
    MASTER_FEE_SCALES: MASTER_FEE_SCALES, EVENT_FALLBACK: EVENT_FALLBACK, eventText: eventText,
    schoolName: schoolName, schoolRankLine: schoolRankLine, techniqueLine: techniqueLine, schoolsView: schoolsView,
    techniqueToggle: techniqueToggle, techniqueParams: techniqueParams, masterListView: masterListView, masterRequestParams: masterRequestParams,
    feeScaleLabel: feeScaleLabel, formNameOf: formNameOf, perYearText: perYearText, rareOfferView: rareOfferView, evolutionView: evolutionView,
    selfPills: selfPills,
    // 12-20 段階② バッチ3・戦いタブ
    GUILD_NAMES: GUILD_NAMES, DUEL_NOTES: DUEL_NOTES, DUEL_SETTINGS_NOTES: DUEL_SETTINGS_NOTES, GUILD_NOTES: GUILD_NOTES,
    DUEL_ERRORS: DUEL_ERRORS, GUILD_ERRORS: GUILD_ERRORS, ITEM_STAKE_NAMES: ITEM_STAKE_NAMES,
    duelErrorMessage: duelErrorMessage, guildErrorMessage: guildErrorMessage, chatErrorMessage: chatErrorMessage,
    marketWaitLeft: marketWaitLeft, marketRetryAt: marketRetryAt, minutesText: minutesText,
    duelStatusView: duelStatusView, duelSettingsView: duelSettingsView, duelSettingsParams: duelSettingsParams,
    duelChallengeParams: duelChallengeParams, duelPreviewView: duelPreviewView, duelResultView: duelResultView,
    dateTimeText: dateTimeText, duelHistoryLine: duelHistoryLine, duelHistoryView: duelHistoryView, duelEventText: duelEventText,
    guildRowValue: guildRowValue, guildListView: guildListView, guildJoinParams: guildJoinParams,
    hasStage2: hasStage2, battleSummary: battleSummary, chatStage2: chatStage2
  };
});
