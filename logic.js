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
  // 12-23 本人「桁が増えた時に文字が被らないようにして」：大きい数は万・億・兆で短く（切り捨て。持っている額より多く見せない）
  //   100万未満はそのまま（999,999）／1億未満は「1,234万」／それ以上は「1.23億」「12.3億」「1,234億」、兆も同じ
  function fmtShort(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    var neg = n < 0, a = Math.floor(Math.abs(n)), out;
    if (a < 1e6) out = a.toLocaleString('ja-JP');
    else if (a < 1e8) out = Math.floor(a / 1e4).toLocaleString('ja-JP') + '万';
    else {
      var unit = a < 1e12 ? '億' : '兆', v = a / (unit === '億' ? 1e8 : 1e12);
      if (v < 10) out = (Math.floor(v * 100) / 100) + unit;
      else if (v < 100) out = (Math.floor(v * 10) / 10) + unit;
      else out = Math.floor(v).toLocaleString('ja-JP') + unit;
    }
    return (neg ? '-' : '') + out;
  }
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
      var shown = typeof E.displayAbility === 'function';
      return { id: a.id, name: a.name, cur: cur, cap: cap, text: shown ? fmtInt(dAbil(E, cur)) + ' / ' + fmtInt(dAbil(E, cap)) : fmt1(cur) + ' / ' + fmt1(cap), ratio: ratio };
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
  // 12-24 伸びの改善（本人「数字を全部10倍」）：画面の数字は表示の物差し（能力の上限1万・戦力の上限100万）。
  //   棒・輪・段階は技能の値（今の物差し）のまま。古い lib（displayAbility なし）では今までどおり
  function dAbil(E, v) { return E && typeof E.displayAbility === 'function' ? E.displayAbility(v) : v; }
  function dSkill(E, v) { return E && typeof E.legacyToNew === 'function' && typeof E.displayAbility === 'function' ? E.displayAbility(E.legacyToNew(v)) : v; }
  function dPower(E, p) { return E && typeof E.displayPower === 'function' ? E.displayPower(p) : p; }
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
      labels: items.map(function (it, i) { var p = radarPoint(i, n, RADAR.r + RADAR.labelGap); return { x: p[0], y: p[1], text: it.name + ' ' + (typeof it.shown === 'number' ? fmtInt(it.shown) : fmtInt(it.value)) }; })
    };
  }
  // 技能（工程10からサーバーが character.skills に「技能の値＝今までの最高と受け継いだ値の高いほう」と段階を返す）。
  // 古い返事（skills なし）のときだけ今の能力の値で見る
  function skillOf(ch, id, E) {
    var sk = ch && ch.skills && ch.skills[id];
    var cur = ch && ch.abilities && ch.abilities[id] ? ch.abilities[id].cur : 0;
    if (sk && typeof sk.value === 'number') {
      var idx = typeof sk.stage === 'number' ? sk.stage : skillStage(sk.value).index;
      return { value: sk.value, index: idx, name: sk.name || SKILL_NAMES[idx], cur: cur, fromServer: true };
    }
    var lv = E && typeof E.newToLegacy === 'function' ? E.newToLegacy(cur) : cur; // 12-24：段階は今の物差しで（src の skillValues と同じ）
    var st = skillStage(lv);
    return { value: lv, index: st.index, name: st.name, cur: cur, fromServer: false };
  }
  // 能力を系統ごとに（棒の長さは 144＝伝説 を満タンにする）。段階・棒・数字は技能の値、cur は今の能力の値
  function abilityGroups(E, ch) {
    var groups = E.ABILITY_GROUPS.map(function (g) { return { id: g.id, name: g.name, items: [] }; });
    E.ABILITIES.forEach(function (a) {
      var sk = skillOf(ch, a.id, E), v = sk.value;
      var g = groups.filter(function (x) { return x.id === a.group; })[0];
      if (g) g.items.push({ id: a.id, name: a.name, value: v, valueText: fmtInt(dSkill(E, v)), stage: sk.name, stageIndex: sk.index,
        cur: sk.cur, curText: fmtInt(dAbil(E, sk.cur)), fromServer: sk.fromServer,
        ratio: Math.max(0, Math.min(1, v / SKILL_CUTS[SKILL_CUTS.length - 1])) });
    });
    return groups.filter(function (g) { return g.items.length; });
  }
  // レーダーの輪は技能の段階なので、点も技能の値で打つ
  function radarItems(E, ch) {
    // 12-24：点は技能の値（今の物差し）、ラベルの数字（shown）は表示の物差し
    return E.ABILITIES.map(function (a) { var v = skillOf(ch, a.id, E).value; return { name: a.name, value: v, shown: dSkill(E, v) }; });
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
    if (page === 'rankingBoard' && ctx.rankTitle) return ctx.rankTitle; // 12-24 段階④：部門と範囲
    if ((page === 'albumLife' || page === 'albumView') && ctx.albumName) return ctx.albumName; // 12-24 段階④：その人生の名前
    return PAGES[page] ? PAGES[page].title : '';
  }
  // 上の帯：題・戻るボタンの文字（ページを開いていないときは null）
  // 12-20 本人「キャラ名や銀貨、戦力は画面1番上に固定」：いちばん上の帯に出すもの
  //   戦力＝能力から出した強さの目安（塔の強さと同じ重み E.towerPower。装備・技は入っていない）。サーバーが power を返せばそれを使う
  function combatPowerOf(E, ch) {
    if (!ch) return null;
    if (typeof ch.power === 'number') return Math.round(dPower(E, ch.power));
    if (!ch.abilities) return null;
    if (E && typeof E.towerPower === 'function') {
      try { var v = E.towerPower(ch); if (isFinite(v)) return Math.round(dPower(E, v)); } catch (e) { /* 下へ */ }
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
    return { name: fullName(ch), silver: fmtShort(ch.money), silverFull: fmtInt(ch.money), power: p === null ? '—' : fmtShort(p), powerFull: p === null ? '—' : fmtInt(p) };
  }
  /* ---- 12-24 帯の印（仮）：手配の印・戦争の細い帯・正体が知られた（screens-needed.md 0-2。本人の確認待ちの仮の形） ----
   * 返事に factions・war がない（古いサーバー）ときは何も出さない。戦力の数はここでは変えない */
  function hudMarks(open, nowMs) {
    var f = open && open.factions && typeof open.factions === 'object' ? open.factions : null;
    var w = f && f.wanted && typeof f.wanted === 'object' ? f.wanted : null;
    var lv = w && typeof w.level === 'number' && isFinite(w.level) ? Math.floor(w.level) : 0;
    var tabOf = function (p, d) { return PAGES[p] && PAGES[p].tab ? PAGES[p].tab : d; };
    var wanted = lv >= 1 ? { level: lv, text: '手配', page: 'wanted', tab: tabOf('wanted', 'act'),
      label: '手配度' + lv + (w.name ? '（' + w.name + '）' : '') + '。懸賞金と手配書を開く' } : null;
    var wr = open && open.war && typeof open.war === 'object' ? open.war : null, war = null;
    if (wr && wr.phase === 'active') {
      var lw = typeof wr.endMs === 'number' ? leftWord(wr.endMs, nowMs) : '';
      war = { phase: 'active', text: '戦争中' + (lw ? '（' + lw + '）' : '') + '・物価と魔物が上がっています', page: 'war', tab: tabOf('war', 'battle') };
    } else if (wr && wr.phase === 'soon') {
      var ls = typeof wr.startMs === 'number' ? leftOf(wr.startMs, nowMs) : '';
      war = { phase: 'soon', text: ls ? '戦争まで ' + (ls === 'まもなく' ? ls : 'あと' + ls) : '戦争がもうすぐ始まります', page: 'war', tab: tabOf('war', 'battle') };
    }
    var exposed = !!(f && f.exposed === true);
    return { wanted: wanted, war: war, exposed: exposed, exposedText: exposed ? '正体が知られた：全ギルドの敵' : null, any: !!(wanted || war || exposed) };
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
    if (cur && S3_STAGE_LABELS[cur.page]) return S3_STAGE_LABELS[cur.page]; // 12-20 段階③ まとまり①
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
    var real = open.worldState && open.worldState.continent === c ? open.worldState : null; // 段階③の重い返事：自分の大陸だけの形 { continent, stageId, stageName, event, … }
    if (real) ws = real;
    var stageName = null, level = null;
    if (ws) {
      stageName = ws.stageName || ws.name || WORLD_STAGE_NAMES[ws.stage] || WORLD_STAGE_NAMES[ws.stageId] || null;
      if (!stageName && ws.stageId) stageName = STAGE_NAMES3[ws.stageId] || null;
      level = typeof ws.level === 'number' ? ws.level : stageLevelOf(ws.stageId);
    }
    var ev = real ? real.event : (open.world && open.world[c]);
    return {
      name: continentNameOf(E, c),
      sub: [elm ? elm.name + '属性' : null, cont ? cont.terrain : null].filter(Boolean).join('・'),
      state: stageName, stateTone: level === null ? null : (level > 0 ? 'good' : (level < 0 ? 'bad' : null)),
      event: ev && ev.name ? ev.name : null,
      eventText: ev && ev.name ? '出来事：' + ev.name : '目立った出来事なし',
      priceText: open.prices && typeof open.prices.price === 'number' ? priceText(open.prices.price) : null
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

  /* ---------- 12-24 スタミナなし：まとめて10回・世界を動かせる回数 ---------- */
  // 修行・依頼の回数の選び方。古いサーバー（actionBatchMax がない）には1回だけ
  function batchOptions(status) {
    var m = status && typeof status.actionBatchMax === 'number' ? Math.floor(status.actionBatchMax) : 1;
    return m > 1 ? [{ n: 1, label: '1回' }, { n: m, label: 'まとめて' + m + '回' }] : [{ n: 1, label: '1回' }];
  }
  // 狩りの回数の選び方（12-24）。狩りをまとめてできないサーバー（huntBatchMax がない）には1回だけ
  function huntBatchOptions(status) { return batchOptions({ actionBatchMax: status && status.huntBatchMax }); }
  // 瀕死の治療（12-24）。瀕死でない・サーバーがまだ対応していないときは null
  function healView(open) {
    var h = open && open.status && open.status.heal;
    if (!h || !h.need || typeof h.cost !== 'number') return null;
    var again = h.sameDayMult > 1 ? '同じ日にもう一度受けると銀貨' + fmtInt(h.cost * h.sameDayMult) + 'です。夜0時に元の額に戻ります。' : '何回でも同じ額です。';
    return { cost: h.cost, canPay: !!h.canPay, button: '治療する（銀貨' + fmtInt(h.cost) + '）',
      text: '治療を受けると体調が全快し、すぐ狩りと塔に出られます。' + again, blockedText: h.canPay ? null : '銀貨が足りません（' + fmtInt(h.cost) + '枚要ります）' };
  }
  // 狩りをまとめてしたときの結果の合計（12-24）。1回だけのときは null
  function huntBatchView(res, E) {
    var hs = (res && res.hunts) || [];
    if (!res || !(res.asked > 1) || !hs.length) return null;
    var wins = hs.filter(function (h) { return h.outcome === 'won' || h.outcome === 'foe_fled'; }).length, last = hs[hs.length - 1], silver = 0, mats = {}, gear = [], nm = 0;
    hs.forEach(function (h) {
      silver += h.silver || 0;
      (h.materials || []).forEach(function (m) { var n = m.key ? materialName(m.key, E) : (m.name || '素材'); mats[n] = (mats[n] || 0) + 1; nm++; });
      (h.items || []).forEach(function (it) { gear.push((it.name || '装備') + (typeof it.soldFor === 'number' ? '（売った）' : '')); });
    });
    var stop = last.outcome === 'fled' ? '逃げ帰ったので止まりました（体調が下がっています）' : (last.outcome === 'near_death' ? '敗れて瀕死になったので止まりました' : (last.outcome === 'died' ? '戦死しました' : null));
    return { count: hs.length, asked: res.asked, wins: wins, silver: silver, materialCount: nm, gearCount: gear.length, stopText: hs.length < res.asked || last.outcome === 'near_death' || last.outcome === 'died' ? stop : null,
      outcome: last.outcome, title: hs.length + '回戦って' + wins + '勝',
      lines: ['銀貨 +' + fmtInt(silver), nm ? '素材 ' + nm + '個：' + Object.keys(mats).map(function (k) { return k + '×' + mats[k]; }).join('・') : '素材 なし',
        gear.length ? '装備 ' + gear.length + '個：' + gear.join('・') : '装備 なし'] };
  }
  // 今日、世界（情勢・魔王軍の勢力・塔の点）を動かせる回数を使い切ったときの一言。まだ残っていれば null
  function worldShareText(open) {
    var w = open && open.status && open.status.worldShare;
    if (!w || !(w.max > 0) || !(w.used >= w.max)) return null;
    return '今日は世界情勢・塔の点を動かせる回数（' + w.max + '回）を使い切りました。能力の伸びと報酬はそのままです。明日の0時に戻ります。';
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
  // 12-24 依頼と修行の段（計算と数字はサーバーの status.quests・questTier、名前は engine.js の QUEST_LINES）。画面は並べるだけ
  function questTierName(E, t) { var S = E && E.SKILL_STAGES; return S ? S[(t - 1) * 2] + '・' + S[(t - 1) * 2 + 1] : ''; }
  function questNote(E, p, status) {
    var q = status && status.quests && status.quests[p.id];
    if (!p.quest || !q) return '';
    return questTierName(E, p.quest.tier) + (status.questTier && p.quest.tier > status.questTier ? '（1つ上）' : '') + '・見込み' + q[0] + '%' + (q.length > 1 ? '・成功で銀貨 約' + fmtInt(q[1]) : '');
  }
  // 次にふえるのはいつか（いちばん上まで出ていたら空）
  function questNextText(E, status, kindName) {
    var t = status && status.questTier;
    if (!t || !E || !E.RANK_QUESTS || !E.SKILL_STAGES || t + E.RANK_QUESTS.reach >= E.RANK_QUESTS.tiers) return '';
    return '階級が「' + E.SKILL_STAGES[t * 2] + '」になると、' + kindName + 'がまた増えます。';
  }
  // status.availablePolicies（今の志で選べる方針）から、行動力で使えるものを種類ごとに
  function actionLists(E, status) {
    var out = { train: [], request: [], tower: null, hunt: null, all: [] };
    ((status && status.availablePolicies) || []).forEach(function (id) {
      var p = getPolicy(E, id);
      if (!p) return;
      var item = { id: p.id, name: p.name, note: questNote(E, p, status) || policyNote(E, p), combat: !!p.combat, action: p.action, path: p.path || null };
      if (p.quest) item.tier = p.quest.tier;
      out.all.push(item);
      if (p.action === 'train') out.train.push(item);
      else if (p.action === 'request') out.request.push(item);
      else if (p.action === 'tower') out.tower = item;
      else if (p.action === 'hunt') out.hunt = item;
    });
    // 新しい段を上に（同じ段の中は今までの順）。段がないときは順番を変えない
    [out.train, out.request].forEach(function (l) { l.forEach(function (x, i) { x.at = i; }); l.sort(function (a, b) { return (b.tier || 1) - (a.tier || 1) || a.at - b.at; }); l.forEach(function (x) { delete x.at; }); });
    return out;
  }
  // 段の修行・依頼の結果：1回なら「大成功」「成功」「失敗」、まとめてなら「成功7・失敗3」
  function questResultText(res) {
    var q = res.quest, n = q.great + q.ok + q.fail;
    if (n <= 1) return q.great ? '大成功' : (q.ok ? '成功' : '失敗');
    return [q.great ? '大成功' + q.great : null, q.ok ? '成功' + q.ok : null, q.fail ? '失敗' + q.fail : null].filter(Boolean).join('・');
  }
  // spend_action の返事の result.action → 1行の文
  // まとめてした回数：「×10」、途中で止まったら「×4（10回のうち）」。1回なら空
  function batchText(res) {
    var a = res && res.asked, c = res && res.count;
    if (!(a > 1)) return '';
    return '×' + c + (c < a ? '（' + a + '回のうち）' : '');
  }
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
    var hs = res.hunts || [];
    if (hs.length > 2) parts.push('戦い' + hs.length + '回（勝ち' + hs.filter(function (h) { return h.outcome === 'won' || h.outcome === 'foe_fled'; }).length + '）'); // まとめてしたとき
    else hs.forEach(function (h) {
      var b = battleResultLines('hunt', h, E);
      if (b) parts.push(b.foe + 'と戦い' + b.outcomeText);
    });
    if (res.quest) parts.unshift(questResultText(res));
    if (res.defeated && !res.tower && !res.hunts) parts.push('戦いに敗れた');
    if (res.died) parts.push('亡くなった');
    if (res.items) parts.push('成長の秘薬を手に入れた');
    return policyName(E, res.policy) + batchText(res) + '：' + (parts.length ? parts.join('、') : '目に見える変化はなかった');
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
  // 12-24 本人「銀貨は10倍」（SILVER_SCALE = 100）：8,000→80,000・12,000→120,000、贈り物 200→2,000 ×(階級+1)²
  var ADOPTION_COST = 80000, ADOPTION_HEIR_EXTRA = 120000;
  function giftPrice(rank) { return Math.round(2000 * (rank + 1) * (rank + 1)); }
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
    not_near_death: '瀕死ではないので、治療は要りません',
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
      if (s2.bandId) out.push({ id: 'band', label: s2.bandName || '団', live: true }); // 12-24 小さな団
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
    var bd = open.band && open.band.id ? open.band : null, out = { on: true, guildId: g ? g.guildId : null, guildName: name };
    if (bd) { out.bandId = bd.id; out.bandName = bd.name; } // 12-24 小さな団
    return out;
  }
  // 画面の部屋 → サーバーに送る { room, continent?, friend?, guild? }（使えない部屋は null）
  // ギルドの部屋は自分の所属でサーバーが決める。guild は画面の置き場と Realtime のために持つ（違えば not_your_guild）
  function chatRoomParams(roomId, ch, friendKey, s2) {
    if (roomId === 'server') return { room: 'server' };
    if (roomId === 'cont') return ch && ch.continent ? { room: 'continent', continent: ch.continent } : null;
    if (roomId === 'friend') return friendKey ? { room: 'friend', friend: friendKey } : null;
    if (roomId === 'guild') return s2 && s2.on && s2.guildId ? { room: 'guild', guild: s2.guildId } : null;
    if (roomId === 'market') return s2 && s2.on ? { room: 'market' } : null;
    if (roomId === 'band') return s2 && s2.bandId ? { room: 'band', band: s2.bandId } : null;
    return null;
  }
  // 画面に持っておく発言の置き場の鍵
  function chatCacheKey(params) {
    if (!params) return null;
    if (params.room === 'guild') return 'guild:' + params.guild;
    if (params.room === 'market') return 'market';
    if (params.room === 'band') return 'band:' + params.band;
    return params.room === 'continent' ? 'continent:' + params.continent : (params.room === 'friend' ? 'friend:' + params.friend : 'server');
  }
  // Realtime（postgres_changes）の絞り込み（列=eq.値 の1つだけ）
  function realtimeFilter(params) {
    if (!params) return null;
    if (params.room === 'continent') return 'continent=eq.' + params.continent;
    if (params.room === 'friend') return 'room=eq.friend';   // フレンドの部屋はまとめて受ける（RLS で自分の部屋だけ届く）
    if (params.room === 'guild') return 'guild_id=eq.' + params.guild; // ギルドは room ではなくギルドidで受ける（仕様）
    if (params.room === 'market') return 'room=eq.market';
    if (params.room === 'band') return 'band_id=eq.' + params.band;
    return 'room=eq.server';
  }
  // Realtime で届いた行 → 画面の発言（サーバーの chat_list と同じ形）
  function messageFromRow(row, myCharIds) {
    if (!row || typeof row.id !== 'string' || typeof row.body !== 'string') return null;
    var mine = false;
    (myCharIds || []).forEach(function (c) { if (c && c === row.sender_char_id) mine = true; });
    var out = { id: row.id, room: row.room, continent: row.continent || null, friend: row.pair_key || null, guild: row.guild_id || null, sender: String(row.sender_display || ''),
      senderCharId: row.sender_char_id || null, body: row.body, atMs: Number(row.created_ms), mine: mine };
    if (row.band_id) out.band = row.band_id; // 12-24 小さな団
    return out;
  }
  function messageCacheKey(m) {
    if (!m) return null;
    if (m.room === 'guild') return m.guild ? 'guild:' + m.guild : null;
    if (m.room === 'market') return 'market';
    if (m.room === 'band') return m.band ? 'band:' + m.band : null;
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
    return { label: contName(E, t.continent) + 'の金庫', value: '銀貨 ' + fmtShort(t.balance), valueFull: '銀貨 ' + fmtInt(t.balance), balance: t.balance, payoutMult: pm, low: !full,
      multText: full ? '報酬は満額' : '騎士団・魔王軍・裏の依頼の報酬は' + Math.round(pm * 100) + '%に減っています', // 12-24 本人「3B」
      text: contName(E, t.continent) + 'の金庫 銀貨' + fmtShort(t.balance) + '・' + (full ? '報酬は満額' : '騎士団などの依頼の報酬' + Math.round(pm * 100) + '%') };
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
    giant: { name: '巨人', theme: '重力', power: '重き一撃', text: '戦いの強さ+4.5、相手は先に動けない' },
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
  /* ---------- 12-24 ホームの「次の一手」（サーバーの next_steps の返事）。選ぶ計算はサーバー（src/advice.js）、ここは見せ方だけ ---------- */
  // 行の左の絵（rowc の決まりの名前）。ないページは絵なし
  var STEP_ICONS = { train: 'act.train', request: 'act.request', hunt: 'battle.hunt', boss: 'battle.boss', profs: 'act.profs', policy: 'act.policy', gear: 'battle.gear',
    shop: 'battle.gear', schools: 'battle.schools', starter: 'act.starter', board: 'fam.board' };
  var STEP_HIDE_MS = 8 * 3600 * 1000; // ✕で隠す時間（ゲーム1年＝現実8時間。画面を開いているあいだだけ覚える）
  // res = next_steps の result、hidden = { id: 隠した時刻 }。知らないページのものは出さない（古い画面と新しいサーバーの組み合わせでも止まらない）
  function nextStepsView(res, hidden, nowMs) {
    if (!res || !Array.isArray(res.items)) return null;
    var h = hidden || {};
    return res.items.filter(function (x) {
      return x && typeof x.title === 'string' && x.title && Object.prototype.hasOwnProperty.call(PAGES, x.page) && !(typeof h[x.id] === 'number' && nowMs - h[x.id] < STEP_HIDE_MS);
    }).slice(0, 3).map(function (x) {
      return { id: String(x.id || x.page), page: x.page, title: x.title, reason: typeof x.reason === 'string' ? x.reason : '', first: x.first === true, icon: STEP_ICONS[x.page] || null };
    });
  }
  // 隠した印のうち、期限の切れたものを捨てて足す
  function hideStep(hidden, id, nowMs) {
    var o = {}, h = hidden || {};
    Object.keys(h).forEach(function (k) { if (typeof h[k] === 'number' && nowMs - h[k] < STEP_HIDE_MS) o[k] = h[k]; });
    o[id] = nowMs;
    return o;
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
    var allowed = r.itemStakeAllowed === true;
    return { opponent: r.opponent ? String(r.opponent) : (r.opponentName ? String(r.opponentName) : '相手'), percent: c === null ? null : Math.round(c * 100),
      percentText: c === null ? '—' : Math.round(c * 100) + '%', risky: c !== null && c < 0.5,
      lines: ['勝つと相手の持ち金の最大' + Math.round(share * 100) + '%（見込みが高いほど少ない）', DUEL_NOTES.noDeath],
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


  /* ---------- 12-20 段階③ まとまり①：職業・旅（港と通行証）・世界情勢の地図と年代記・ギルドの治め方・税と物価 ----------
   * 値はすべてサーバーの返事（prof_list・travel_status・world_map・world_goal・chronicle_list・guild_gov・tax_preview の result と、
   * 重い操作の返事に毎回入る prof・travel・worldState・prices・guildGov）。計算はサーバー。ここは見せ方だけ。
   * サーバーが決める額（通行証の代金・税のかからない額など）は、返事の値だけを出す（ここに数字を書かない）。
   */
  var STAGE_LEVELS = { blessed: 3, bountiful: 2, prosperous: 1, peaceful: 0, uneasy: -1, turmoil: -2, ruin: -3, ruined: -3 };
  var STAGE_NAMES3 = { blessed: '天恵', bountiful: '豊穣', prosperous: '繁栄', peaceful: '平穏', uneasy: '不穏', turmoil: '混乱', ruin: '荒廃', ruined: '荒廃' };
  var STAGE_NOTES = ['天恵・豊穣・繁栄：物価が安く、報酬が多い', '平穏：ふつう', '不穏・混乱・荒廃：物価が高く、魔物が強い'];
  var PROF_NOTES = ['本業1つ・副業1つ。副業は上がるのが遅い', '乗り換えても前の職業の階級は残ります', '階級5からは昇格の依頼が要ります', '子孫には階級−2で受け継ぎます'];
  var PROF_GROUP_ORDER = ['集める', '作る', '売る', '商い', '仕える'];
  var SLOT_NAMES3 = { main: '本業', side: '副業' };
  var PASSPORT_VIA = { profession: '職業の階級', faction: '勢力の階級', merit: '功績', reissue: '取り直し' };
  var TRAVEL_NOTES = ['移ると、今の大陸の依頼・塔の点・店は移った先のものになります', '手配度3（指名手配）からは通行証が出ず、更新もできません', '盗賊は通行証も通行料もいらない（盗賊ギルドの道を使う）'];
  var GOV_SLOTS = [
    { slot: 'deputy1', key: 'deputy0', name: 'ギルド副長' }, { slot: 'deputy2', key: 'deputy1', name: 'ギルド副長' },
    { slot: 'tower', key: 'tower', name: '幹部責任者（塔）' }, { slot: 'craft', key: 'craft', name: '幹部責任者（職人）' },
    { slot: 'battle', key: 'battle', name: '幹部責任者（戦い）' }
  ];
  var GOV_SLOT_NAMES = { leader: 'ギルド長', deputy0: 'ギルド副長', deputy1: 'ギルド副長', tower: '幹部責任者（塔）', craft: '幹部責任者（職人）', battle: '幹部責任者（戦い）' };
  var POLICY_AREAS = [
    { area: 'members', name: 'メンバーの出入り', owner: 'deputy' }, { area: 'quests', name: '依頼の受け方', owner: 'deputy' },
    { area: 'tower', name: '塔', owner: 'tower' }, { area: 'craft', name: '職人', owner: 'craft' }, { area: 'battle', name: '戦い', owner: 'battle' }
  ];
  var POLICY_VALUE_NAMES = {
    members: { open: 'だれでも入れる', approve: '長か副長が認めた人だけ' },
    quests: { balanced: 'ふつう', safe: '危なくないもの', bold: '報酬の大きいもの' },
    tower: { home: '地元を守る', attack: 'よその塔をねらう', maze: '迷宮を登る', balanced: 'まんべんなく' },
    craft: { balanced: 'まんべんなく', weapons: '武器', armor: '防具', trade: '売る' },
    battle: { balanced: 'まんべんなく', defend: '護衛', hunt: '魔物狩り', duel: '決闘' }
  };
  var PROPOSAL_KIND_NAMES = { dismiss: '役職の解除', auction_counter: '競りでの対抗（上限を決める）', guard: '護衛を出す（ギルド資産から）', set_tax: '税率を変える',
    set_dues: '職業の納めの率を変える', set_stall: '市場の場所代の率を変える', set_toll: '通行料を変える' };
  // 申し出の入力（unit：percent＝％で入れて割合で送る、silver＝銀貨の整数、target＝名前#番号）
  var PROPOSAL_FORMS = [
    { kind: 'set_dues', label: '職業の納めの率', unit: 'percent', key: 'rate' },
    { kind: 'set_toll', label: '通行料', unit: 'silver', key: 'amount' },
    { kind: 'set_stall', label: '市場の場所代の率', unit: 'percent', key: 'rate' },
    { kind: 'set_tax', label: '税率（プレイヤー・ギルド）', unit: 'tax' },
    { kind: 'guard', label: '護衛を出す予算', unit: 'silver', key: 'amount' },
    { kind: 'auction_counter', label: '競りでの対抗の上限', unit: 'silver', key: 'limit' },
    { kind: 'dismiss', label: '役職の解除', unit: 'target', key: 'target' }
  ];
  var LEDGER_IN_NAMES = { dues: '職業の納め', toll: '通行料', market: '市場の場所代', master: '師匠の謝礼', donation: '寄付', recovery: '立て直し', other: 'そのほか' };
  var LEDGER_OUT_NAMES = { tax: '税', tournament: '闘技大会', guard: '護衛', war: '総力戦で奪われた', auction: '競りの支払い', other: 'そのほか' };
  var GOV_NOTES = ['申し出は役職の6人中3人の承認で通ります', '長が転生するとギルドは競りに出ます', '子孫に移ると子孫がそのまま長です'];
  var TAX_EXEMPT = { dead: '亡くなっています', thief: '盗賊ギルドの人は税がかかりません', sleeping: '眠っているあいだは税がかかりません',
    newcomer: '始めたばかりの間は税がかかりません', small: '税がかかるほどの銀貨を持っていません' };
  var TAX_NOTES = ['税は毎日 日本時間0時（ゲーム3年ごと）にかかります', '率は、その大陸の塔を持つギルドが決めます', '安い大陸で買って高い大陸で売るともうかります（両替はありません）'];
  var S3_EVENT_FALLBACK = { prof_rank_up: '職業の階級が上がった。', prof_quest: '昇格の依頼のことがあった。', passport_expired: '通行証の期限が切れた。',
    tax_paid: '税を納めた。', world_stage: '大陸の情勢が変わった。', world_event: '大陸で出来事があった。' };
  var S3_ERRORS = {
    not_available: 'この機能はまだ使えません',
    unknown_profession: 'その職業はありません', not_adult: '職業に就けるのは成人の儀のあとです', stat_short: '能力が足りません',
    already: 'もうその職業にしています', bad_slot: '本業か副業を選んでください', empty: '職業に就いていません',
    no_quest: '今は昇格の依頼が来ていません', cannot_join: 'その職業には就けません', same_job: 'もうその職業にしています', no_slot: '空いている枠がありません',
    no_passport: '通行証がありません。職業か勢力の階級を上げるか、功績をためると出ます', passport_expired: '通行証の期限が切れています。取り直してください', expired: '期限が切れています',
    not_eligible: '通行証の条件が足りません', wanted: '手配されているので通行証が出ません', wanted_refused: '手配されているので通行証が出ません',
    too_early: 'まだ更新できません', already_valid: 'もう使える通行証があります', no_money: '銀貨が足りません',
    same_continent: 'もうその大陸にいます', unknown_continent: 'その大陸はありません', not_at_port: '港にいません',
    bad_amount: '額を決めてください',
    no_guild: 'ギルドに入っていません', not_leader: 'ギルド長だけができます', no_permission: 'その役職ではできません',
    has_role: 'その人はもう役職についています', not_member: 'そのギルドの人ではありません', no_role: '役職についていません',
    unknown_slot: 'その役職はありません', unknown_proposal: 'その申し出は見つかりません', closed: 'その申し出はもう終わっています',
    out_of_bounds: '決められる範囲の外です', over_assets: 'ギルド資産より多くは出せません', already_approved: 'もう承認しています',
    banned_from_leader: '退任したばかりなので、しばらく長になれません', leader: 'ギルド長はこの操作ができません',
    unknown_area: 'その方針はありません', unknown_value: 'その選び方はありません', unknown_kind: 'その申し出はありません',
    bad_rates: '税率を決めてください', dead: '亡くなった人は選べません'
  };
  // サーバーの日本語の文に、数字や範囲が入っているもの（文をそのまま出す）
  var S3_PASS = { stat_short: 1, not_eligible: 1, too_early: 1, no_money: 1, out_of_bounds: 1, has_role: 1, no_permission: 1, over_assets: 1,
    leader: 1, not_adult: 1, already: 1, wanted: 1, passport_expired: 1, banned_from_leader: 1, not_member: 1, bad_amount: 1 };
  function s3ErrorMessage(code, message, status, area) {
    if (area) { var am = areaErrorMessage(area, code, message, status); if (am) return am; } // 12-23 段階③ まとまり②：塔・競り・作る・市場・トレード
    if (code && S3_PASS[code] && hasJa(message)) return String(message).replace(/。$/, '');
    if (code && S3_ERRORS[code]) return S3_ERRORS[code];
    if (hasJa(message) && status && status < 500) return String(message).replace(/。$/, '');
    return apiErrorMessage2(code, message, status);
  }
  // 段階③ まとまり①の返事か（重い返事のどれかがあれば）。古い返事なら新しい行を出さない
  function hasStage3(open) {
    if (!open) return false;
    return ['prof', 'travel', 'worldState', 'prices', 'guildGov'].some(function (k) { return open[k] !== undefined; });
  }
  function multText(x) { return typeof x === 'number' && isFinite(x) ? '×' + (Math.round(x * 100) / 100).toFixed(2) : '—'; }
  function pctText(x) {
    if (typeof x !== 'number' || !isFinite(x)) return '—';
    var v = Math.round(x * 1000) / 10;
    return (v === Math.round(v) ? String(v) : v.toFixed(1)) + '%';
  }
  function priceText(mult) { return typeof mult === 'number' && isFinite(mult) ? '物価 ' + multText(mult) : null; }
  function stageLevelOf(id, level) { return typeof level === 'number' ? level : (id in STAGE_LEVELS ? STAGE_LEVELS[id] : null); }
  function stageTone(level) { return typeof level !== 'number' ? null : (level > 0 ? 'good' : (level < 0 ? 'bad' : null)); }
  // 長い残り時間：「3日4時間」（1日より短いときは fmtLeft）
  function longLeftText(ms) {
    if (typeof ms !== 'number' || !isFinite(ms)) return '';
    if (ms < 24 * 3600 * 1000) return fmtLeft(ms);
    var h = Math.floor(ms / 3600000), d = Math.floor(h / 24), r = h % 24;
    return d + '日' + (r ? r + '時間' : '');
  }
  // ゲームの年数 → 現実の時間（1年＝8時間）
  function realOfYears(y) {
    if (typeof y !== 'number' || !isFinite(y)) return '';
    var h = Math.max(0, y) * REAL_HOURS_PER_YEAR;
    if (h < 24) return '現実' + Math.round(h) + '時間';
    var d = Math.round(h / 24 * 10) / 10;
    return '現実' + (d === Math.round(d) ? String(d) : d.toFixed(1)) + '日';
  }
  function guildNameOf(id) { return id ? (GUILD_NAMES[id] || String(id)) : ''; }
  function payToText(pt, E) {
    if (!pt || !pt.kind) return '—';
    if (pt.kind === 'guild') return guildNameOf(pt.id) + 'へ';
    if (pt.kind === 'treasury') return (pt.id ? contName(E, pt.id) + 'の' : '') + '大陸の金庫へ';
    return String(pt.kind);
  }

  /* ---- 職業 ---- */
  function profNameOf(res, id) {
    var p = res && Array.isArray(res.professions) ? res.professions.filter(function (x) { return x && x.id === id; })[0] : null;
    return p && p.name ? p.name : (id ? PROF_NAMES[id] || String(id) : '');
  }
  // 行動タブの行（重い返事の prof：{ main, side, mainRank, sideRank, offer }）
  function profRowValue(open, profs) {
    var p = open && open.prof;
    if (open && !('prof' in open)) return null;
    if (!p || (!p.main && !p.side)) return 'なし';
    var nm = function (id) { return profs ? profNameOf(profs, id) : PROF_NAMES[id] || String(id); };
    return [p.main ? nm(p.main) + ' ' + (p.mainRank || 1) : null, p.side ? nm(p.side) + ' ' + (p.sideRank || 1) : null].filter(Boolean).join('・');
  }
  var PROF_NAMES = { hunter: '狩人', miner: '鉱夫', herbalist: '薬草採り', blacksmith: '鍛冶師', armorer: '防具師', jeweler: '細工師', alchemist: '錬金術師',
    merchant: '商人', carrier: '運び屋', scholar: '学者', priest: '神官', guard: '守衛' };
  // 保留の選択肢の中の昇格の依頼（id 'prof_quest'）
  function profQuestPending(open) {
    var st = open && open.status;
    return ((st && st.pending) || []).filter(function (x) { return x && x.id === 'prof_quest'; })[0] || null;
  }
  function profNextText(n) {
    if (!n) return null;
    if (n.max) return '最高の階級です';
    var parts = [];
    if (typeof n.expNeed === 'number') parts.push('経験 ' + num1(n.exp) + '/' + num1(n.expNeed) + (n.expOk ? ' ✓' : ''));
    if (typeof n.statNeed === 'number') parts.push('能力 ' + Math.floor(n.stat || 0) + '/' + n.statNeed + (n.statOk ? ' ✓' : ''));
    if (n.needQuest) parts.push('昇格の依頼が要る');
    if (!parts.length) return typeof n.rank === 'number' ? '次は階級' + n.rank : null;
    return '階級' + n.rank + 'へ：' + parts.join('・');
  }
  // prof_list の result（と prof_take などの result.prof）→ 画面
  function professionsView(res, open, E) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.professions)) return null;
    var list = res.professions.filter(function (p) { return p && p.id; });
    var groups = [];
    list.forEach(function (p) {
      var gname = p.group ? String(p.group) : 'そのほか';
      var g = groups.filter(function (x) { return x.name === gname; })[0];
      if (!g) { g = { name: gname, items: [] }; groups.push(g); }
      var n = p.next || null, rank = typeof p.rank === 'number' ? p.rank : 0;
      var expRatio = n && !n.max && typeof n.expNeed === 'number' && n.expNeed > 0 ? Math.max(0, Math.min(1, (n.exp || 0) / n.expNeed)) : (n && n.max ? 1 : 0);
      var marks = [];
      if (p.favoredByGuild) marks.push('ギルドの得意');
      if (p.favoredByRace) marks.push('種族の得意');
      g.items.push({ id: p.id, name: p.name || PROF_NAMES[p.id] || p.id, abilitiesText: (p.abilities || []).map(function (a) { return abilName(E, a); }).join('・'),
        slot: p.slot || null, slotName: p.slot ? SLOT_NAMES3[p.slot] || p.slot : null, rank: rank, rankText: rank > 0 ? '階級' + rank : (p.carry ? '前の階級' + p.carry : 'まだ'),
        expRatio: expRatio, nextText: profNextText(n), canJoin: p.canJoin !== false, whyText: p.canJoin === false ? (p.why ? String(p.why).replace(/。$/, '') : '就けません') : null,
        carryText: p.carry && !rank ? '前の人生の階級' + p.carry + 'から始められます' : null, marks: marks });
    });
    groups.sort(function (a, b) {
      var ia = PROF_GROUP_ORDER.indexOf(a.name), ib = PROF_GROUP_ORDER.indexOf(b.name);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    var byId = {};
    list.forEach(function (p) { byId[p.id] = p; });
    var slotText = function (id) { if (!id) return 'なし'; var p = byId[id]; return (p && p.name ? p.name : PROF_NAMES[id] || id) + (p && p.rank ? '（階級' + p.rank + '）' : ''); };
    var offer = res.offer && typeof res.offer === 'object' ? res.offer : null, pend = profQuestPending(open);
    return {
      mainText: slotText(res.main), sideText: slotText(res.side), hasAny: !!(res.main || res.side), main: res.main || null, side: res.side || null,
      traitText: res.trait && res.trait.name ? res.trait.name + (res.trait.text ? '：' + res.trait.text : '') : null,
      offer: offer || pend ? { title: (offer && offer.name) || (pend && pend.title) || '昇格の依頼', text: pend && pend.text ? String(pend.text) : null,
        leftText: pend && typeof pend.expiresAtMs === 'number' && open && typeof open.nowMs === 'number' ? fmtLeft(Math.max(0, pend.expiresAtMs - open.nowMs)) : null,
        profName: offer && offer.profession ? slotText(offer.profession).replace(/（.*$/, '') : null, rank: offer ? offer.rank : null } : null,
      groups: groups, notes: PROF_NOTES.slice()
    };
  }

  /* ---- 旅（港と通行証） ---- */
  function travelRowValue(open) {
    if (!open || !('travel' in open)) return null;
    var t = open.travel;
    if (!t) return '—';
    if (t.passport && t.valid) return '通行証あり';
    if (t.passport) return '通行証の期限切れ';
    return t.freeMoveLeft ? '無料の移動が1回' : '通行証なし';
  }
  // travel_status の result → 画面。ch は今のキャラ（今いる大陸）
  function travelView(res, ch, E) {
    if (!res || typeof res !== 'object') return null;
    var pp = res.passport && typeof res.passport === 'object' ? res.passport : null;
    var fees = res.fees || {}, elig = res.eligibility || {}, via = Array.isArray(elig.via) ? elig.via : [];
    var here = ch ? ch.continent : null;
    var passportText = !pp ? '持っていない' : (res.valid ? '使える' : '期限が切れている');
    var lines = [];
    if (pp && typeof pp.expiresYear === 'number') lines.push('期限 ' + yearText(pp.expiresYear) + (typeof res.yearsLeft === 'number' && res.yearsLeft > 0 ? '（あと' + res.yearsLeft + '年＝' + realOfYears(res.yearsLeft) + '）' : ''));
    if (pp && pp.via) lines.push('出た条件 ' + (PASSPORT_VIA[pp.via] || pp.via));
    if (!pp || !res.valid) lines.push(elig.ok ? '条件を満たしています（' + via.map(function (v) { return PASSPORT_VIA[v] || v; }).join('・') + '）' : '通行証の条件が足りません（職業の階級・勢力の階級・功績のどれか）');
    if (res.wantedRefused) lines.push('手配度が高いので、通行証が出ません');
    var tolls = res.tolls && typeof res.tolls === 'object' ? res.tolls : null;
    var ports = Array.isArray(res.ports) ? res.ports : [];
    var dests = ports.filter(function (p) { return p && p.continent; }).map(function (p) {
      var t = tolls ? tolls[p.continent] : null;
      return { continent: p.continent, name: contName(E, p.continent), portName: p.name || '', kind: p.kind || '', here: p.continent === here,
        toll: t && typeof t.amount === 'number' ? t.amount : null, tollText: t && typeof t.amount === 'number' ? '銀貨' + fmtInt(t.amount) : null,
        payToText: t ? payToText(t.payTo, E) : null };
    });
    var port = res.port && res.port.name ? res.port.name : null;
    return {
      passportText: passportText, lines: lines, hasPassport: !!pp, valid: !!res.valid,
      canIssue: (!pp || !res.valid || !!res.reissueOnly) && !!elig.ok && !res.wantedRefused && !(pp && res.valid),
      issueFee: pp && typeof fees.renew === 'number' ? fees.renew : (typeof fees.issue === 'number' ? fees.issue : null), // 期限切れの取り直しは更新料（サーバーの決まり） renewFee: typeof fees.renew === 'number' ? fees.renew : null,
      canRenew: !!(pp && res.canRenew && !res.wantedRefused), freeMoveLeft: !!res.freeMoveLeft,
      hereText: (here ? contName(E, here) : '') + (port ? '・' + port : ''), dests: dests, notes: TRAVEL_NOTES.slice()
    };
  }
  // 移る前の確かめ（useFree：無料の移動を使う）
  function travelConfirmText(dest, useFree) {
    if (!dest) return '';
    var cost = useFree ? '最初の人生の無料の移動を使います（通行料なし）。' : (dest.tollText ? '通行料' + dest.tollText + '（' + (dest.payToText || '') + '）。' : '');
    var port = dest.portName && dest.portName.indexOf(dest.name) === 0 ? dest.portName : dest.name + 'の' + (dest.portName || '港');
    return port + 'へ移ります。' + cost + '今の大陸の依頼・塔の点・店は移った先のものになります。';
  }
  function travelParams(to, useFree) { var p = { to: String(to) }; if (useFree === false) p.useFreeMove = false; return p; }
  // travel の result → 知らせ（通行料は返事の toll を出す）
  function travelDoneText(r, E) {
    if (!r || !r.continent) return '移りました';
    var t = contName(E, r.continent) + 'に移りました';
    if (r.way === 'free') return t + '（無料の移動）';
    if (typeof r.toll === 'number' && r.toll > 0) return t + '（通行料 銀貨' + fmtInt(r.toll) + '）';
    return r.message ? String(r.message) : t;
  }

  /* ---- 世界情勢の地図・目標・年代記 ---- */
  function eventLine(ev, nowMs) {
    if (!ev || !ev.name) return null;
    var left = typeof ev.endsAtMs === 'number' && typeof nowMs === 'number' ? longLeftText(Math.max(0, ev.endsAtMs - nowMs)) : '';
    return (ev.good ? '良い出来事 ' : (ev.good === false ? '悪い出来事 ' : '')) + ev.name + (ev.sizeName ? '（' + ev.sizeName + '）' : '') + (left ? '・あと' + left : '');
  }
  function warText(war, brief, nowMs) {
    var b = brief && typeof brief === 'object' ? brief : null;
    if (b && b.phase === 'rest' && typeof b.restUntilMs === 'number') return '戦争のあとの休み あと' + longLeftText(Math.max(0, b.restUntilMs - nowMs));
    var w = war && typeof war === 'object' ? war : (b ? { phase: b.phase === 'soon' ? 'pending' : b.phase, startMs: b.startMs, endMs: b.endMs } : null);
    if (!w || !w.phase || w.phase === 'none' || w.phase === 'peace') return null;
    if (w.phase === 'pending') return '戦争がせまっています' + (typeof w.startMs === 'number' ? '（始まりまで あと' + longLeftText(Math.max(0, w.startMs - nowMs)) + '）' : '');
    if (w.phase === 'active') return '戦争中' + (typeof w.endMs === 'number' ? '（あと' + longLeftText(Math.max(0, w.endMs - nowMs)) + '）' : '');
    return null;
  }
  // world_map の result → 画面。open は今の返事（自分の大陸・戦争の要点）
  function worldMapView(res, open, E, nowMs) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.continents)) return null;
    var mine = open && open.character ? open.character.continent : null;
    var dm = res.demon && typeof res.demon === 'object' ? res.demon : null;
    var conts = res.continents.filter(function (c) { return c && c.continent; }).map(function (c) {
      var lv = stageLevelOf(c.stageId, c.level), g = c.event && c.event.goal ? c.event.goal : null;
      return { id: c.continent, name: c.name || contName(E, c.continent), stageName: c.stageName || STAGE_NAMES3[c.stageId] || '—', level: lv, tone: stageTone(lv),
        stageCls: lv === null ? 'lv-x' : 'lv' + (lv < 0 ? 'm' + (-lv) : lv), eventText: eventLine(c.event, nowMs) || '目立った出来事なし', hasEvent: !!(c.event && c.event.name),
        goalRatio: g && g.target > 0 ? Math.max(0, Math.min(1, (g.progress || 0) / g.target)) : null,
        goalText: g ? (g.done ? '目標を果たした' : 'みんなの目標 ' + num1(g.progress || 0) + '/' + num1(g.target)) : null,
        residentsText: typeof c.residents === 'number' ? c.residents + '人' : null,
        priceText: c.prices && typeof c.prices.price === 'number' ? '物価 ' + multText(c.prices.price) + '・報酬 ' + multText(c.prices.reward) : null,
        mine: c.continent === mine };
    });
    return { continents: conts,
      demon: dm && typeof dm.value === 'number' ? { value: dm.value, max: dm.max || 100, ratio: Math.max(0, Math.min(1, dm.value / (dm.max || 100))),
        text: '魔王軍の勢力 ' + num1(dm.value) + '/' + (dm.max || 100) } : null,
      warText: warText(res.war, open && open.war, nowMs), demonNote: 'MAXになると、次の昼12時から3日間 戦争になります', notes: STAGE_NOTES.slice() };
  }
  // 自分の大陸の情勢の行（ホームの「世界」）
  function worldStateRowValue(open) {
    var ws = open && open.worldState;
    if (!ws || typeof ws !== 'object') return null;
    return ws.stageName || STAGE_NAMES3[ws.stageId] || ''; // 出来事は上の大陸の札に出す（320px で行に収める）
  }
  // world_goal の result → 画面
  function worldGoalView(res, E, nowMs) {
    if (!res || typeof res !== 'object') return null;
    var g = res.goal && typeof res.goal === 'object' ? res.goal : null;
    var need = g && typeof g.need === 'number' ? g.need : null, have = g && typeof g.have === 'number' ? g.have : 0;
    return { continentName: contName(E, res.continent), stageName: STAGE_NAMES3[res.stageId] || null, tone: stageTone(stageLevelOf(res.stageId)),
      eventText: eventLine(res.event, nowMs), requests: (Array.isArray(res.requests) ? res.requests : []).map(function (r) { return r && r.name ? String(r.name) : String(r || ''); }).filter(Boolean),
      goal: g ? { ratio: need > 0 ? Math.max(0, Math.min(1, have / need)) : 0, reached: !!g.reached,
        text: g.reached ? 'みんなで目標を果たしました' : 'みんなであと' + num1(Math.max(0, (need || 0) - have)) + '点（' + num1(have) + '/' + num1(need) + '）' } : null };
  }
  // 寄付の額（入力の文字）→ { ok, amount } か { ok: false, error }
  function donateParams(raw, money) {
    var s = String(raw === undefined || raw === null ? '' : raw).replace(/[,，\s]/g, '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); });
    if (!/^[0-9]+$/.test(s)) return { ok: false, error: '寄付の額を数字で入れてください' };
    var a = Math.floor(Number(s));
    if (!(a > 0)) return { ok: false, error: '寄付の額を入れてください' };
    if (typeof money === 'number' && a > money) return { ok: false, error: '手持ちの銀貨より多くは寄付できません' };
    return { ok: true, amount: a };
  }
  function donateDoneText(r) {
    if (!r || typeof r.amount !== 'number') return '寄付しました';
    return '銀貨' + fmtInt(r.amount) + 'を寄付しました' + (typeof r.points === 'number' ? '（' + num1(r.points) + '点）' : '');
  }
  // 年代記の時刻 → 塔暦の年（今の返事の calendar から。ゲーム1年＝現実8時間、日本時間で数える）
  function chronicleYear(atMs, calendar) {
    if (typeof atMs !== 'number' || !calendar || typeof calendar.towerYear !== 'number' || typeof calendar.yearIndex !== 'number') return null;
    var idx = Math.floor((atMs + 9 * 3600 * 1000) / (REAL_HOURS_PER_YEAR * 3600 * 1000));
    return calendar.towerYear + (idx - calendar.yearIndex);
  }
  function mergeChronicle(list, add) {
    var byN = {};
    (list || []).concat(add || []).forEach(function (e) { if (e && typeof e.n === 'number') byN[e.n] = e; });
    // 12-24 段階④：時刻の新しい順（段階④の行の通し番号は1兆から始まるので、番号では並べない）。時刻のない行は後ろ、同じ時刻は番号の大きいほうが先
    var tm = function (e) { return typeof e.atMs === 'number' && isFinite(e.atMs) ? e.atMs : -Infinity; };
    return Object.keys(byN).map(function (k) { return byN[k]; }).sort(function (a, b) { return (tm(b) - tm(a)) || (b.n - a.n); });
  }
  function chronicleView(entries, calendar, offsetMin) {
    var list = (entries || []).filter(function (e) { return e && e.text; });
    return { items: list.map(function (e) {
      var y = chronicleYear(e.atMs, calendar);
      return { n: e.n, when: y === null ? dateTimeText(e.atMs, offsetMin) : yearText(y), text: String(e.text), kind: e.kind || null };
    }), oldest: list.length ? list[list.length - 1].n : null };
  }

  /* ---- ギルドの治め方 ---- */
  function govRowValue(open) {
    if (!open || !('guildGov' in open)) return null;
    var g = open.guildGov;
    if (!g) return open.guild && open.guild.guildId ? '' : null; // ギルドに入った直後（軽い操作の返事には要点がない）
    return g.mySlot ? GOV_SLOT_SHORT[g.mySlot] || g.mySlot : '役職なし';
  }
  var GOV_SLOT_SHORT = { leader: 'ギルド長', deputy0: '副長', deputy1: '副長', tower: '幹部（塔）', craft: '幹部（職人）', battle: '幹部（戦い）' };
  // 自分の役目でできること（サーバーの権限と同じ考え。最後はサーバーが確かめる）
  function govPerms(slot) {
    var isLeader = slot === 'leader', isDeputy = slot === 'deputy0' || slot === 'deputy1';
    return { appoint: isLeader, kick: isLeader || isDeputy, propose: !!slot, approve: !!slot, resign: !!slot && !isLeader,
      policy: function (owner) { return isLeader || (owner === 'deputy' ? isDeputy : slot === owner); } };
  }
  function proposalPayloadText(kind, p) {
    p = p && typeof p === 'object' ? p : {};
    if ((kind === 'set_dues' || kind === 'set_stall') && typeof p.rate === 'number') return pctText(p.rate);
    if (kind === 'set_toll' && typeof p.amount === 'number') return '銀貨' + fmtInt(p.amount);
    if (kind === 'guard' && typeof p.amount === 'number') return '銀貨' + fmtInt(p.amount);
    if (kind === 'auction_counter' && typeof p.limit === 'number') return '上限 銀貨' + fmtInt(p.limit);
    if (kind === 'set_tax' && p.rates) return ['playerTax' in p.rates ? 'プレイヤー ' + pctText(p.rates.playerTax) : null, 'guildTax' in p.rates ? 'ギルド ' + pctText(p.rates.guildTax) : null].filter(Boolean).join('・');
    if (kind === 'dismiss') return p.target ? String(p.target) : (p.targetName ? String(p.targetName) : '');
    return '';
  }
  function govView(g, E, nowMs) {
    if (!g || typeof g !== 'object' || !g.guildId) return null;
    var perms = govPerms(g.mySlot || null);
    var owner = g.owner || {};
    var ownerText = owner.kind === 'player' ? (owner.display || 'プレイヤー') : (owner.caretaker ? 'NPC（競りのあいだの代理）' : 'NPC（性格で治める）');
    var deps = Array.isArray(g.deputies) ? g.deputies : [], offs = g.officers || {};
    var roles = GOV_SLOTS.map(function (s) {
      var holder = s.key === 'deputy0' ? deps[0] : (s.key === 'deputy1' ? deps[1] : offs[s.key]);
      return { slot: s.slot, key: s.key, name: s.name, holder: holder || null, holderText: holder ? String(holder) : '空き', mine: g.mySlot === s.key };
    });
    var opts = g.policyOptions || {}, pols = g.policies || {};
    var policies = POLICY_AREAS.map(function (a) {
      var names = POLICY_VALUE_NAMES[a.area] || {}, list = Array.isArray(opts[a.area]) ? opts[a.area] : Object.keys(names);
      return { area: a.area, name: a.name, value: pols[a.area] || null, valueName: pols[a.area] ? (names[pols[a.area]] || pols[a.area]) : '—',
        canEdit: perms.policy(a.owner), options: list.map(function (v) { return { value: v, label: names[v] || v }; }) };
    });
    var wk = g.ledgerWeek && typeof g.ledgerWeek === 'object' ? g.ledgerWeek : null;
    var kindLines = function (m, names) { return Object.keys(m || {}).filter(function (k) { return m[k]; }).map(function (k) { return { name: names[k] || k, value: '銀貨' + fmtInt(m[k]) }; }); };
    var proposals = (Array.isArray(g.proposals) ? g.proposals : []).filter(function (p) { return p && p.id; }).map(function (p) {
      var left = typeof p.expiresMs === 'number' && typeof nowMs === 'number' ? fmtLeft(Math.max(0, p.expiresMs - nowMs)) : '';
      var pay = proposalPayloadText(p.kind, p.payload);
      return { id: p.id, title: (p.kindName || PROPOSAL_KIND_NAMES[p.kind] || p.kind || '申し出') + (pay ? '：' + pay : ''),
        sub: [p.by ? String(p.by) + 'の申し出' : null, typeof p.approvals === 'number' && typeof p.need === 'number' ? '承認 ' + p.approvals + '/' + p.need + '（あと' + Math.max(0, p.need - p.approvals) + '人）' : null,
          left ? '期限 あと' + left : null].filter(Boolean).join('・'), approved: !!p.mine, canApprove: perms.approve && !p.mine };
    });
    return {
      guildName: guildNameOf(g.guildId), ownerText: ownerText, mySlotText: g.mySlot ? GOV_SLOT_NAMES[g.mySlot] || g.mySlot : '役職なし', mySlot: g.mySlot || null,
      roles: roles, perms: perms, policies: policies, proposals: proposals,
      assetsText: typeof g.assets === 'number' ? '銀貨' + fmtInt(g.assets) + (typeof g.cap === 'number' ? '（上限 ' + fmtInt(g.cap) + '）' : '') : '—', duesText: pctText(g.duesRate),
      week: wk ? { inLines: kindLines(wk.byKind && wk.byKind.in, LEDGER_IN_NAMES), outLines: kindLines(wk.byKind && wk.byKind.out, LEDGER_OUT_NAMES),
        inText: '銀貨' + fmtInt(wk.in), outText: '銀貨' + fmtInt(wk.out), netText: (wk.net >= 0 ? '+' : '−') + '銀貨' + fmtInt(Math.abs(wk.net || 0)) + (typeof wk.netPct === 'number' ? '（' + fmtSigned(wk.netPct) + '%）' : '') } : null,
      contribText: typeof g.myContribution === 'number' ? num1(g.myContribution) : null,
      towersText: Array.isArray(g.towersHeld) && g.towersHeld.length ? g.towersHeld.map(function (c) { return contName(E, c); }).join('・') + 'の塔' : null,
      auctionText: g.auction ? '競りに出ています' + (typeof g.auction.endMs === 'number' && typeof nowMs === 'number' ? '（あと' + fmtLeft(Math.max(0, g.auction.endMs - nowMs)) + '）' : '') : (g.auctionPending ? '競りに出る予定です' : null),
      log: (Array.isArray(g.log) ? g.log : []).slice().reverse().map(function (x) { return { when: dateTimeText(x.atMs, 540), text: String(x.text || '') }; }),
      forms: PROPOSAL_FORMS.slice(), notes: GOV_NOTES.slice()
    };
  }
  function numIn(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).trim().replace(/[,，\s]/g, '').replace(/[０-９．]/g, function (c) { return c === '．' ? '.' : String.fromCharCode(c.charCodeAt(0) - 0xfee0); }).replace(/[%％]$/, '');
    return /^[0-9]+(\.[0-9]+)?$/.test(s) ? Number(s) : null;
  }
  // 申し出の入力 → { ok, params: { kind, payload } } か { ok: false, error }。raw = { value, value2 }
  function proposeParams(kind, raw) {
    var f = PROPOSAL_FORMS.filter(function (x) { return x.kind === kind; })[0];
    if (!f) return { ok: false, error: 'その申し出はありません' };
    raw = raw || {};
    var payload = {};
    if (f.unit === 'target') {
      var t = parseFriendDisplay(raw.value);
      if (!t.ok) return { ok: false, error: '相手を「名前#番号」で入れてください' };
      payload.target = t.display;
    } else if (f.unit === 'tax') {
      var a = numIn(raw.value), b = numIn(raw.value2);
      if (a === null && b === null) return { ok: false, error: '税率を％で入れてください' };
      payload.rates = {};
      if (a !== null) payload.rates.playerTax = Math.round(a * 10) / 1000;
      if (b !== null) payload.rates.guildTax = Math.round(b * 10) / 1000;
    } else {
      var v = numIn(raw.value);
      if (v === null || !(v > 0)) return { ok: false, error: f.unit === 'percent' ? '率を％で入れてください' : '額を数字で入れてください' };
      payload[f.key] = f.unit === 'percent' ? Math.round(v * 10) / 1000 : Math.floor(v);
    }
    return { ok: true, params: { kind: kind, payload: payload } };
  }
  function appointParams(slot, raw) {
    if (GOV_SLOTS.map(function (s) { return s.slot; }).indexOf(slot) < 0) return { ok: false, error: 'その役職はありません' };
    if (raw === null) return { ok: true, params: { slot: slot, target: null } };
    var t = parseFriendDisplay(raw);
    if (!t.ok) return { ok: false, error: '相手を「名前#番号」で入れてください' };
    return { ok: true, params: { slot: slot, target: t.display } };
  }

  /* ---- 税と物価 ---- */
  function taxView(res, open, E, nowMs) {
    if (!res || typeof res !== 'object') return null;
    var pr = open && open.prices;
    var lines = [];
    if (typeof res.nextAtMs === 'number') lines.push({ label: '次の税', value: dateTimeText(res.nextAtMs, 540) + (typeof nowMs === 'number' ? '（あと' + fmtLeft(Math.max(0, res.nextAtMs - nowMs)) + '）' : '') });
    if (typeof res.rate === 'number') lines.push({ label: '率', value: pctText(res.rate) });
    if (!res.exempt && typeof res.base === 'number') lines.push({ label: '税がかかる銀貨', value: '銀貨' + fmtInt(res.base) });
    lines.push({ label: '次にかかる税', value: res.exempt ? 'なし' : '銀貨' + fmtInt(res.amount) });
    if (res.payTo) lines.push({ label: '納める先', value: payToText(res.payTo, E).replace(/へ$/, '') });
    if (typeof res.paidTotal === 'number') lines.push({ label: 'これまでに納めた税', value: '銀貨' + fmtInt(res.paidTotal) });
    var priceLines = pr && typeof pr === 'object' ? [{ label: '物価', value: multText(pr.price) }, { label: '報酬', value: multText(pr.reward) }, { label: '通行料', value: multText(pr.toll) }] : [];
    return { lines: lines, exemptText: res.exempt ? (TAX_EXEMPT[res.exempt] || '税がかかりません') +
        (res.exempt === 'newcomer' && typeof res.newcomerUntilMs === 'number' && typeof nowMs === 'number' ? '（あと' + longLeftText(Math.max(0, res.newcomerUntilMs - nowMs)) + '）' : '') : null,
      priceLines: priceLines, continentName: open && open.character ? contName(E, open.character.continent) : '', notes: TAX_NOTES.slice(),
      allowanceNote: '手持ちのうち一定の額までは税がかかりません（額はサーバーが決めます）' };
  }
  function s3EventText(e) { return e && !e.text && S3_EVENT_FALLBACK[e.type] ? S3_EVENT_FALLBACK[e.type] : null; }
  // ページ・上の場所の文字・文のない知らせ（段階③ まとまり①）
  PAGES.profs = { tab: 'act', title: '職業' };
  PAGES.travel = { tab: 'act', title: '旅と通行証' };
  PAGES.worldMap = { tab: 'home', title: '世界情勢の地図' };
  PAGES.worldGoal = { tab: 'home', title: 'この大陸の目標' };
  PAGES.chronicle = { tab: 'home', title: '年代記' };
  PAGES.tax = { tab: 'home', title: '税と物価' };
  PAGES.guildGov = { tab: 'more', title: 'ギルドの治め方' };
  var S3_STAGE_LABELS = { profs: '仕事の場面が入る場所', travel: '港の場面が入る場所', guildGov: 'ギルドの場面が入る場所' };
  Object.keys(S3_EVENT_FALLBACK).forEach(function (k) { if (!EVENT_FALLBACK[k]) EVENT_FALLBACK[k] = S3_EVENT_FALLBACK[k]; });
  /* ---------- 段階③ まとまり① ここまで ---------- */
  /* ---------- 12-23 段階③ まとまり②：塔の争い・競り・作る（職人）・市場と店・トレード ----------
   * 値はすべてサーバーの返事（tower_war・auction_list・materials・craft_plan・market_browse・trade_list などの result と、
   * 重い操作の返事に毎回入る towerWar・payoutsClaimed・tradesWaiting・gear.materialStacks）。計算はサーバー。ここは見せ方だけ。
   * サーバーが決める額（最低価格・工房の代金・委託料・場所代など）は、返事の値だけを出す（ここに数字を書かない）。
   */
  // 装備の型（src/equipment.js の TEMPLATES の id・場所・名前の写し。作れる型の一覧を返す操作がないため。テストで写しが同じか確かめる）
  var CRAFT_TEMPLATES = [
    { id: 'sword', slot: 'weapon', name: '剣' }, { id: 'spear', slot: 'weapon', name: '槍' }, { id: 'bow', slot: 'weapon', name: '弓' },
    { id: 'knuckle', slot: 'weapon', name: '拳具' }, { id: 'axe', slot: 'weapon', name: '斧' },
    { id: 'plate', slot: 'armor', name: '重鎧' }, { id: 'leather', slot: 'armor', name: '革鎧' }, { id: 'robe', slot: 'armor', name: '法衣' },
    { id: 'ring', slot: 'accessory', name: '指輪' }, { id: 'amulet', slot: 'accessory', name: '首飾り' }, { id: 'bracelet', slot: 'accessory', name: '腕輪' },
    { id: 'belt', slot: 'accessory', name: '帯' },
    { id: 'staff', slot: 'catalyst', name: '杖' }, { id: 'tome', slot: 'catalyst', name: '魔導書' }, { id: 'orb', slot: 'catalyst', name: '宝珠' }
  ];
  var CRAFT_SLOT_OF = { blacksmith: 'weapon', armorer: 'armor', jeweler: 'accessory', alchemist: 'catalyst' }; // src/stage3/crafting.js の MAKES
  var ELEMENT_SLOTS = { weapon: 1, catalyst: 1 };                                                          // src/equipment.js の slotTakesElement
  var CONTINENT_ELEMENTS = { aldia: 'light', silvan: 'water', grant: 'earth', zarga: 'wind', valka: 'fire', necroa: 'dark', celest: 'thunder' };
  var TOWER_NOTES = ['塔の争いは隔週。日曜22時に締めて、点のいちばん多いギルドが塔の持ち主になります', '点は戦い・依頼・迷宮・寄付から。ログアウト中の点は少なめに入ります',
    '寄付した銀貨は自分のギルドの資産に入ります。寄付の上限は、ギルドが戦いや依頼で取った点しだいです'];
  var AUCTION_NOTES = ['入札した銀貨は押さえられます。負けたら次に開いたとき戻ります', 'NPCの持ち主は、最低価格の何割か上まで自動で守ります',
    '競りは1日で締まります。勝つとそのギルドの長になります（持てるギルドは1人1つ）'];
  var CRAFT_NOTES = ['素材3つで1つ作ります。品質の上限は職業の階級まで。品質9・10は主の素材が要ります', '作った品には家の銘がつき、作るほど評判が上がります',
    'ログアウト中に作るのは方針「職人の仕事」です'];
  var MARKET_NOTES = ['今いる大陸の市場だけ見えます。売り手の名前は出ません', '売れた銀貨・期限切れで戻る品は、次に開いたとき受け取ります',
    '安い大陸で買って高い大陸で売るともうかります（両替はありません）'];
  var TRADE_NOTES = ['同じ大陸にいる人とだけ。申し込みは10分で消えます', '受けると、その場で持ち物が入れ替わります', '片方だけ出すときは贈り物になります'];
  var AUCTION_REASONS = { bid: '買収', rebirth: '持ち主の転生', demon_exposed: '魔王軍の正体が知られた' };
  var SHOP_KIND_NAMES = { npc: '大陸の世話役', merchant: '商人の店' };
  var TRADE_STATUS = { proposed: '返事待ち', done: '成立', declined: '断られた', cancelled: '取り消した', expired: '時間切れ' };
  var REP_NAMES_FALLBACK = '家の銘の評判';
  // 画面ごとのエラーの文（サーバーの文が英語のものだけ。日本語の文はそのまま出す）
  var S3B_ERRORS = {
    tower: { not_allowed: '塔の担当か、ギルド長だけができます', no_guild: 'ギルドに入っていません', no_money: '銀貨が足りません', bad_args: '入れたものを確かめてください',
      not_holder: 'この大陸の塔を持っていません', used: '今の期間はもう起こしました' },
    auction: { not_found: 'このギルドの競りはありません', bad_args: 'そのギルドはありません', not_enough: '銀貨が足りません', closed: '競りは終わっています',
      already_open: 'もう競りが開いています', protected: 'このギルドは今は競りに出せません', own_guild: '自分のギルドです', owns_guild: 'もうギルドを持っています',
      too_low: '入札の額が足りません' },
    craft: { not_crafter: '物を作れるのは鍛冶師・防具師・細工師・錬金術師です', no_action_points: '行動力が足りません。10分に1回戻ります',
      not_enough: '素材が足りません', not_enough_silver: '工房の代金が足りません', bag_full: '持ち物がいっぱいです', over_rank: '階級が足りません',
      need_boss: '品質9・10には主の素材が要ります', unknown_template: 'その装備の型はありません', wrong_slot: 'その職業では作れない型です', bad_args: '作るものを選んでください' },
    market: { no_shop: '店を開いていません', bad_args: '品を選んでください', no_listing: 'もう売れたか、取り下げられました', expired: '期限が切れています',
      own: '自分の品です', not_enough_silver: '銀貨が足りません', not_here: '今いる大陸の品ではありません', bag_full: '持ち物がいっぱいです',
      seller_limit: '出品の数の上限です', shop_full: 'この店の棚はいっぱいです', no_item: 'その品は持っていません', not_enough: '素材が足りません',
      not_merchant: '商人だけが店を開けます', limit: '店は1人1つです', not_owner: '自分の店ではありません' },
    trade: { not_found: '相手が見つかりません', bad_args: '相手を「名前#番号」で入れてください', blocked: 'この相手とはトレードできません',
      gone: '相手がもういません', not_receiver: '受けられるのは申し込まれた人だけです', closed: 'もう終わっています', expired: '期限が切れました',
      not_same_place: '同じ大陸の人とだけできます', too_many: '1回に渡せる品の数をこえています', empty: '出す物かほしい物を選んでください', bag_full: '持ち物がいっぱいです' }
  };
  var S3B_EVENT_FALLBACK = { market_sold: '市場で品が売れた。', listing_expired: '出品の期限が切れ、品が戻った。', shop_closed: '預けていた店が閉じ、品が戻った。',
    reputation_up: '家の銘の評判が上がった。', trade_offer: 'トレードの申し込みが来た。', trade_done: 'トレードが成立した。', trade_declined: 'トレードの申し込みが断られた。',
    auction_opened: 'ギルドが競りに出された。', auction_outbid: '競りで入札を抜かれた。', auction_auto_countered: '競りで持ち主が対抗した。',
    auction_over_limit: '競りで対抗の上限をこえる入札が来た。', auction_closed: '競りが締まった。', auction_won: '競りに勝った。', tower_won: '塔を手に入れた。' };
  // 段階③ まとまり②の返事か（重い返事に towerWar があるか）。古い返事なら新しい行を出さない
  function hasStage3B(open) { return !!open && open.towerWar !== undefined; }
  function areaErrorMessage(area, code, message, status) {
    var t = S3B_ERRORS[area] || {};
    if (hasJa(message) && (!status || status < 500)) return String(message).replace(/。$/, '');
    if (code && t[code]) return t[code];
    return null;
  }
  function ptsText(n) { return typeof n !== 'number' || !isFinite(n) ? '—' : (Math.abs(n) < 1e6 ? num1(n) : fmtShort(n)); }
  function silverShort(n) { return typeof n === 'number' && isFinite(n) ? '銀貨' + fmtShort(n) : '—'; }
  function silverFull(n) { return typeof n === 'number' && isFinite(n) ? '銀貨' + fmtInt(n) : '—'; }
  function parseSilverIn(raw) {
    var v = numIn(raw);
    return v === null ? null : Math.floor(v);
  }
  // 受け取り待ちを受け取ったとき（payoutsClaimed：{ count, silver, items, merit? }）
  function payoutsText(pc) {
    if (!pc || typeof pc !== 'object') return null;
    var parts = [];
    if (typeof pc.silver === 'number' && pc.silver > 0) parts.push('銀貨' + fmtInt(pc.silver));
    var n = Array.isArray(pc.items) ? pc.items.length : (typeof pc.items === 'number' ? pc.items : 0);
    if (n > 0) parts.push('品' + n + 'つ');
    if (typeof pc.merit === 'number' && pc.merit > 0) parts.push('功績' + num1(pc.merit));
    return '受け取り待ちを受け取りました' + (parts.length ? '（' + parts.join('・') + '）' : '');
  }
  // 新しい素材の名前（m:系統:等級[:希少]・b:主の素材）
  function materialKeyName(key) {
    var p = String(key || '').split(':');
    if (p[0] === 'b' && p[1]) return BOSS_PART_NAMES[p[1]] || '主の素材';
    if (p[0] === 'm' && FAMILY_NAMES[p[1]] && /^[1-5]$/.test(p[2] || '')) return FAMILY_NAMES[p[1]] + 'の素材（等級' + p[2] + (p[3] ? '・' + (RARE_ELEMENT_NAMES[p[3]] || p[3]) : '') + '）';
    return String(key || '素材');
  }
  function goodsText(g) {
    if (!g || typeof g !== 'object') return '品';
    if (g.type === 'material') return materialKeyName(g.key) + (g.count > 1 ? '×' + g.count : '');
    if (g.type === 'silver') return '銀貨' + fmtInt(g.amount);
    if (g.type === 'equipment') {
      var it = g.item || {}, t = CRAFT_TEMPLATES.filter(function (x) { return x.id === it.templateId; })[0];
      return (t ? t.name : '装備') + (typeof it.quality === 'number' ? '（品質' + it.quality + '）' : '');
    }
    return '品';
  }

  /* ---- 塔の争い ---- */
  function towerWarRowValue(open, nowMs) {
    var t = open && open.towerWar;
    if (!t || typeof t !== 'object') return null;
    if (Array.isArray(t.myTowers) && t.myTowers.length) return t.myTowers.length + 'つの塔';
    return typeof t.periodEndMs === 'number' && typeof nowMs === 'number' ? 'あと' + longLeftText(Math.max(0, t.periodEndMs - nowMs)) : '';
  }
  function towerRatesText(r, stall) {
    var a = [];
    if (r && typeof r.playerTax === 'number') a.push('税 ' + pctText(r.playerTax));
    if (r && typeof r.guildTax === 'number') a.push('ギルドの税 ' + pctText(r.guildTax));
    if (typeof stall === 'number') a.push('場所代 ' + pctText(stall));
    return a.join('・');
  }
  // 毎日の順位（daily：[{ day, periodIndex, standings: { 大陸: [{ guildId, total }] } }]）→ 自分のギルドの順位の動き「3→2→1位」
  function towerDailyText(daily, continent, guildId, periodIndex) {
    if (!guildId || !Array.isArray(daily)) return null;
    var ranks = daily.filter(function (d) { return d && d.standings && (periodIndex === undefined || d.periodIndex === periodIndex); }).slice(-7).map(function (d) {
      var list = d.standings[continent] || [];
      for (var i = 0; i < list.length; i++) if (list[i] && list[i].guildId === guildId) return i + 1;
      return null;
    }).filter(function (x) { return x !== null; });
    return ranks.length >= 2 ? '毎日の順位 ' + ranks.join('→') + '位' : null;
  }
  // tower_war の result → 画面
  function towerWarView(res, open, E, nowMs) {
    if (!res || typeof res !== 'object' || !res.towers || typeof res.towers !== 'object') return null;
    var here = open && open.character ? open.character.continent : null, my = res.myGuild || null;
    var per = res.period || {}, perks = res.perks && typeof res.perks === 'object' ? res.perks : null;
    var w = res.weights || {};
    var held = perks && Array.isArray(perks.towers) ? perks.towers : [];
    var canEv = perks && Array.isArray(perks.canTriggerEvent) ? perks.canTriggerEvent : [];
    var towers = Object.keys(res.towers).map(function (c) {
      var t = res.towers[c] || {}, st = Array.isArray(t.standings) ? t.standings.filter(Boolean) : [];
      var rows = st.map(function (r, i) {
        var parts = [['戦い', r.battle], ['依頼', r.quest], ['迷宮', r.maze], ['寄付', r.donate]].filter(function (x) { return typeof x[1] === 'number' && x[1] > 0; })
          .map(function (x) { return x[0] + ptsText(x[1]); }).join('・');
        return { rank: typeof r.rank === 'number' ? r.rank : i + 1, guildId: r.guildId, name: guildNameOf(r.guildId), totalText: ptsText(r.total) + '点', partsText: parts || '点なし', mine: !!my && r.guildId === my };
      });
      var top = rows.filter(function (r, i) { return typeof st[i].total === 'number' && st[i].total > 0; }).slice(0, 3), mineRow = rows.filter(function (r) { return r.mine; })[0]; // 点のないギルドは並べない（自分のギルドは出す）
      if (mineRow && top.indexOf(mineRow) < 0) top.push(mineRow);
      var hold = t.holder || null;
      return { continent: c, name: contName(E, c), holderName: t.holderName || (hold ? guildNameOf(hold) : 'なし'), ownerText: t.ownerDisplay ? '長 ' + t.ownerDisplay : null,
        sinceText: typeof t.sinceMs === 'number' ? dateTimeText(t.sinceMs, 540) + 'から' : null, ratesText: towerRatesText(t.rates, t.stallRate),
        mine: !!my && hold === my, here: c === here, target: !!res.myTarget && res.myTarget === c, eventUsed: !!t.eventUsed,
        canEvent: canEv.indexOf(c) >= 0, rows: top, myRankText: mineRow ? '自分のギルド ' + mineRow.rank + '位' : null, dailyText: towerDailyText(res.daily, c, my, per.index) };
    });
    towers.sort(function (a, b) { return (b.here ? 1 : 0) - (a.here ? 1 : 0); }); // 今いる大陸を先に（ほかはサーバーの順）
    var perkLines = [];
    if (held.length) perkLines.push('持っている塔 ' + held.map(function (c) { return contName(E, c); }).join('・'));
    if (perks && typeof perks.growthMult === 'number' && perks.growthMult > 1) perkLines.push('持っている塔の大陸で、修行の伸び ' + multText(perks.growthMult));
    if (perks && Array.isArray(perks.titles) && perks.titles.length) perkLines.push('称号 ' + perks.titles.map(function (x) { return x.title + '（' + contName(E, x.continent) + '）'; }).join('・'));
    if (held.length) perkLines.push('税率・通行料・市場の場所代はギルドの申し出で決めます（治め方）');
    var hist = Array.isArray(res.history) && res.history.length ? res.history[res.history.length - 1] : null;
    return {
      periodText: typeof per.endMs === 'number' ? '今の期間 ' + dateTimeText(per.endMs, 540) + 'まで' + (typeof nowMs === 'number' ? '（あと' + longLeftText(Math.max(0, per.endMs - nowMs)) + '）' : '') : null,
      myGuild: my, myGuildText: my ? guildNameOf(my) : 'ギルドに入っていません',
      targetText: my ? (res.myTarget ? contName(E, res.myTarget) + 'の塔' : '決めていない（今いる大陸の塔）') : null, myTarget: res.myTarget || null,
      canSetTarget: !!res.canSetTarget, canDonate: !!my,
      donateNote: typeof w.silverPerPoint === 'number' ? '銀貨' + fmtInt(w.silverPerPoint) + 'で1点。ねらう塔があればそこに、なければ今いる大陸の塔に入ります' : 'ねらう塔があればそこに、なければ今いる大陸の塔に入ります',
      weightsText: typeof w.quest === 'number' ? '点の重み：戦い1回' + num1(w.battle) + '点・依頼1回' + num1(w.quest) + '点・迷宮1階' + num1(w.mazePerFloor) + '点' +
        (typeof res.offlineRate === 'number' ? '・ログアウト中は' + Math.round(res.offlineRate * 100) + '%' : '') : null,
      perkLines: perkLines, towers: towers,
      eventTowers: towers.filter(function (t) { return t.canEvent; }).map(function (t) { return { continent: t.continent, name: t.name }; }),
      events: (Array.isArray(res.triggerable) ? res.triggerable : []).filter(function (e) { return e && e.id; }).map(function (e) { return { id: e.id, name: e.name || e.id, sizeName: SIZE_NAMES[e.size] || '' }; }),
      historyText: hist && hist.winners ? '前の期間の持ち主：' + Object.keys(hist.winners).map(function (c) { return contName(E, c) + ' ' + guildNameOf(hist.winners[c]); }).join('・') : null,
      targetOptions: [{ continent: null, label: '決めない（今いる大陸）' }].concat(Object.keys(res.towers).map(function (c) { return { continent: c, label: contName(E, c) + 'の塔' }; })),
      notes: TOWER_NOTES.slice()
    };
  }
  var SIZE_NAMES = { small: '小', medium: '中', large: '大' };
  function towerDonateDoneText(r) {
    if (!r || typeof r !== 'object') return '寄付しました';
    if (!(r.accepted > 0)) return r.message ? String(r.message).replace(/。$/, '') : '今は寄付の上限です';
    return '銀貨' + fmtInt(r.accepted) + 'を寄付しました（' + num1(r.points) + '点）';
  }
  function towerEventDoneText(r) {
    if (!r) return '良い出来事を起こしました';
    return r.message ? String(r.message).replace(/。$/, '') : ((r.event && r.event.name ? r.event.name : '良い出来事') + 'を起こしました');
  }

  /* ---- 競り ---- */
  function auctionRowValue(res) {
    if (!res || !Array.isArray(res.auctions)) return '';
    return res.auctions.length ? res.auctions.length + '件' : 'なし';
  }
  function highestText(h) {
    if (!h || typeof h.amount !== 'number') return 'まだ入札なし';
    var who = h.mine ? '自分' : (h.owner || h.by === 'owner' ? '持ち主（対抗）' : 'ほかの人');
    return silverShort(h.amount) + '（' + who + '）';
  }
  // auction_list の result → 画面
  function auctionsView(res, open, E, nowMs) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.auctions)) return null;
    var owned = res.myGuildOwned || null, money = open && open.character ? open.character.money : null;
    var list = res.auctions.filter(function (a) { return a && a.guildId; }).map(function (a) {
      return { guildId: a.guildId, name: a.guildName || guildNameOf(a.guildId), reasonText: AUCTION_REASONS[a.reason] || '競り',
        minText: '最低価格 ' + silverShort(a.minPrice), highestText: '今の一番 ' + highestText(a.highest),
        nextMin: typeof a.nextMin === 'number' ? a.nextMin : null, nextMinText: typeof a.nextMin === 'number' ? '次は' + silverShort(a.nextMin) + 'から' : null,
        leftText: typeof a.endMs === 'number' && typeof nowMs === 'number' ? 'あと' + longLeftText(Math.max(0, a.endMs - nowMs)) : null,
        myHold: typeof a.myHold === 'number' ? a.myHold : 0, myHoldText: a.myHold > 0 ? '自分が押さえている ' + silverShort(a.myHold) : null,
        leading: !!(a.highest && a.highest.mine), canBid: !owned && !(a.highest && a.highest.mine) && a.guildId !== owned };
    });
    var guilds = (Array.isArray(res.minimums) ? res.minimums : []).filter(function (g) { return g && g.guildId; }).map(function (g) {
      var prot = typeof g.protectedUntilMs === 'number' && typeof nowMs === 'number' && g.protectedUntilMs > nowMs;
      var fee = typeof g.minPrice === 'number' && typeof g.openFeeRatio === 'number' ? Math.round(g.minPrice * g.openFeeRatio) : null;
      return { guildId: g.guildId, name: g.guildName || guildNameOf(g.guildId), ownerText: g.owner ? '長 ' + g.owner : 'NPCの持ち主',
        minPrice: typeof g.minPrice === 'number' ? g.minPrice : null, minText: '最低価格 ' + silverShort(g.minPrice), fee: fee,
        feeText: fee !== null ? '始める手数料 ' + silverShort(fee) + '（' + pctText(g.openFeeRatio) + '）' : null,
        protectedText: prot ? '競りのあと守られている（あと' + longLeftText(g.protectedUntilMs - nowMs) + '）' : null, open: !!g.open, mine: !!owned && g.guildId === owned,
        canOpen: !owned && !g.open && !prot && typeof g.minPrice === 'number', poor: typeof money === 'number' && typeof g.minPrice === 'number' && money < g.minPrice + (fee || 0) };
    });
    return { auctions: list, guilds: guilds, ownedText: owned ? guildNameOf(owned) + 'を持っています。ほかのギルドは買えません' : null, notes: AUCTION_NOTES.slice() };
  }
  // 入札の額（入力の文字）→ { ok, amount } か { ok: false, error }（下限は返事の nextMin）
  function auctionBidParams(raw, nextMin, money, hold) {
    var a = parseSilverIn(raw);
    if (a === null || !(a > 0)) return { ok: false, error: '入札の額を数字で入れてください' };
    if (typeof nextMin === 'number' && a < nextMin) return { ok: false, error: 'いまは銀貨' + fmtInt(nextMin) + '以上で入札できます' };
    if (typeof money === 'number' && a > money + (hold || 0)) return { ok: false, error: '手持ちの銀貨が足りません' };
    return { ok: true, amount: a };
  }
  function auctionOpenConfirmText(g) {
    return g.name + 'を競りに出し、最低価格 ' + silverFull(g.minPrice) + 'で最初に入札します。' + (g.fee !== null ? '手数料 ' + silverFull(g.fee) + 'も押さえます。' : '') +
      '負けると入札した銀貨は戻ります（手数料は戻らないことがあります）。';
  }
  function auctionBidConfirmText(a, amount) {
    var add = Math.max(0, amount - (a.myHold || 0));
    return silverFull(amount) + 'で入札します。' + (a.myHold > 0 ? '今押さえている分との差 ' + silverFull(add) + 'を新たに押さえます。' : '銀貨を押さえます。') +
      '勝つと' + a.name + 'の長になります。負けたら次に開いたとき戻ります。';
  }

  /* ---- 作る（職人） ---- */
  // 作る職業（本業か副業の、鍛冶師・防具師・細工師・錬金術師）。重い返事の prof から
  function crafterOf(open) {
    var p = open && open.prof;
    if (!p) return null;
    var id = CRAFT_SLOT_OF[p.main] ? p.main : (CRAFT_SLOT_OF[p.side] ? p.side : null);
    if (!id) return null;
    return { profId: id, profName: PROF_NAMES[id] || id, slot: CRAFT_SLOT_OF[id], slotName: (SLOT_ORDER.filter(function (s) { return s.id === CRAFT_SLOT_OF[id]; })[0] || {}).name || '',
      rank: id === p.main ? p.mainRank : p.sideRank, takesElement: !!ELEMENT_SLOTS[CRAFT_SLOT_OF[id]] };
  }
  function isMerchant(open) { var p = open && open.prof; return !!p && (p.main === 'merchant' || p.side === 'merchant'); }
  function craftTemplatesFor(slot) { return CRAFT_TEMPLATES.filter(function (t) { return t.slot === slot; }); }
  function templateName(id) { var t = CRAFT_TEMPLATES.filter(function (x) { return x.id === id; })[0]; return t ? t.name : String(id || ''); }
  function continentElement(E, c) {
    var m = E && E.CONTINENT_ELEMENT ? E.CONTINENT_ELEMENT : CONTINENT_ELEMENTS;
    return m[c] || null;
  }
  // materials の result → 画面
  function materialsView(res) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.materials)) return null;
    var rep = res.reputation && typeof res.reputation === 'object' ? res.reputation : null;
    var items = res.materials.filter(function (m) { return m && m.key; }).map(function (m) {
      return { key: m.key, name: m.name || materialKeyName(m.key), count: typeof m.count === 'number' ? m.count : 0,
        gradeText: typeof m.grade === 'number' ? '等級' + m.grade : (String(m.key).indexOf('b:') === 0 ? '主の素材' : '') };
    });
    return { items: items, repText: rep ? (rep.name || REP_NAMES_FALLBACK) + (typeof rep.level === 'number' ? '（段' + (rep.level + 1) + '）' : '') : null,
      repLines: rep ? [typeof rep.points === 'number' ? '評判 ' + num1(rep.points) + '点' + (typeof rep.nextAt === 'number' ? '（次の段は' + num1(rep.nextAt) + '点）' : '（いちばん上の段）') : null,
        typeof rep.crafted === 'number' ? 'これまでに作った数 ' + rep.crafted : null,
        typeof rep.completionBonus === 'number' && rep.completionBonus > 0 ? '完成度 +' + Math.round(rep.completionBonus * 100) + '%' : null,
        typeof rep.priceMult === 'number' && rep.priceMult > 1 ? '市場の目安の値段 ' + multText(rep.priceMult) : null].filter(Boolean) : [] };
  }
  // craft_plan の result → 画面
  function craftPlanView(p) {
    if (!p || typeof p !== 'object' || typeof p.cap !== 'number') return null;
    var caps = p.caps || {}, use = p.use && typeof p.use === 'object' ? p.use : {};
    var capParts = [typeof caps.rank === 'number' ? '階級' + caps.rank : null, typeof caps.material === 'number' ? '素材' + caps.material : null,
      typeof caps.boss === 'number' && caps.boss < 10 ? '主の素材なし' + caps.boss : null].filter(Boolean);
    return { templateId: p.templateId || null, cap: p.cap, capText: '品質の上限 ' + p.cap + (capParts.length ? '（' + capParts.join('・') + '）' : ''),
      expectedText: typeof p.expectedQuality === 'number' ? 'できそうな品質 ' + p.expectedQuality : null,
      completionText: typeof p.completion === 'number' ? '完成度 ' + Math.round(p.completion * 100) + '%' : null,
      fee: typeof p.fee === 'number' ? p.fee : null, feeText: typeof p.fee === 'number' ? '工房の代金 ' + silverFull(p.fee) : null,
      useLines: Object.keys(use).map(function (k) { return materialKeyName(k) + ' ×' + use[k]; }), usesBoss: !!p.usesBoss,
      elementText: p.element ? '属性 ' + (ELEMENT_NAMES[p.element] || p.element) : null,
      maxPriceText: typeof p.maxPrice === 'number' ? '上限の品質の店の値段 ' + silverShort(p.maxPrice) : null };
  }
  // 作る送り物（draft：{ templateId, targetQuality, element }）
  function craftParams(d) {
    var p = { templateId: String(d && d.templateId || '') };
    if (d && typeof d.targetQuality === 'number') p.targetQuality = Math.floor(d.targetQuality);
    if (d && d.element) p.element = String(d.element);
    return p;
  }
  function craftConfirmText(v) {
    if (!v) return '';
    var use = [v.feeText ? v.feeText : null, v.useLines.length ? '素材 ' + v.useLines.join('・') : null].filter(Boolean).join('・');
    return (use ? use + 'を使います。' : '') +
      (v.expectedText ? v.expectedText + 'の見込み（少し上下します）。' : '');
  }
  function craftDoneText(r) {
    if (!r || typeof r !== 'object') return '作りました';
    if (r.success === false) return '作るのに失敗しました。素材の一部を失いました';
    var name = r.item && r.item.name ? '「' + r.item.name + '」' : '品';
    return name + 'を作りました' + (typeof r.quality === 'number' ? '（品質' + r.quality + '）' : '') + (r.reputationGain > 0 ? '。評判+' + num1(r.reputationGain) : '');
  }

  /* ---- 市場と店 ---- */
  function marketRowValue(res) {
    if (!res || !Array.isArray(res.myListings)) return '';
    return res.myListings.length ? '出品 ' + res.myListings.length + '件' : '';
  }
  function shopLabel(sh) {
    if (!sh) return '';
    return (sh.mine ? '自分の店' : (SHOP_KIND_NAMES[sh.kind] || '店')) + (typeof sh.commission === 'number' ? '（委託料' + pctText(sh.commission) + '）' : '');
  }
  function listingLine(l, shops, nowMs) {
    var sh = (shops || []).filter(function (s) { return s.id === l.shopId; })[0] || { kind: l.shopKind, mine: false };
    var sub = [];
    if (typeof l.quality === 'number') sub.push('品質' + l.quality);
    if (l.makerName) sub.push(l.makerName + '作' + (l.reputationLevel > 0 ? '・評判の段' + (l.reputationLevel + 1) : ''));
    if (typeof l.suggested === 'number') sub.push('目安 ' + fmtShort(l.suggested));
    if (typeof l.expiresMs === 'number' && typeof nowMs === 'number') sub.push('あと' + longLeftText(Math.max(0, l.expiresMs - nowMs)));
    sub.push(shopLabel(sh));
    return { id: l.id, name: l.name || goodsText(l.goods), quality: typeof l.quality === 'number' ? l.quality : 0, price: typeof l.price === 'number' ? l.price : null,
      priceText: silverShort(l.price), sub: sub.filter(Boolean).join('・'), mine: !!l.mine, goods: l.goods || null };
  }
  // market_browse の result → 画面（sort：'cheap' 安い順・'quality' 品質順）
  function marketView(res, open, nowMs, sort) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.listings)) return null;
    var shops = Array.isArray(res.shops) ? res.shops.filter(Boolean) : [];
    var list = res.listings.filter(function (l) { return l && l.id && !l.mine; }).map(function (l) { return listingLine(l, shops, nowMs); });
    list.sort(sort === 'quality' ? function (a, b) { return (b.quality - a.quality) || ((a.price || 0) - (b.price || 0)); } : function (a, b) { return (a.price || 0) - (b.price || 0); });
    var my = (Array.isArray(res.myListings) ? res.myListings : []).filter(function (l) { return l && l.id; }).map(function (l) { return listingLine(l, shops, nowMs); });
    var sf = res.stallFee && typeof res.stallFee === 'object' ? res.stallFee : null, lim = res.limits || {};
    var myShop = shops.filter(function (s) { return s.mine; })[0] || null;
    return { listings: list, my: my, shops: shops.map(function (s) {
        return { id: s.id, label: shopLabel(s), mine: !!s.mine, kind: s.kind, commission: s.commission,
          shelfText: typeof s.capacity === 'number' ? '棚 ' + (s.onShelf || 0) + '/' + s.capacity : (typeof s.onShelf === 'number' ? s.onShelf + '品' : '') };
      }),
      myShop: myShop ? { id: myShop.id, commission: myShop.commission, commissionText: pctText(myShop.commission),
        shelfText: typeof myShop.capacity === 'number' ? (myShop.onShelf || 0) + '/' + myShop.capacity : '—' } : null,
      stallText: sf ? '場所代 ' + pctText(sf.rate) + (sf.to ? '（' + sf.to + 'へ）' : '') : null,
      limitsText: typeof lim.perSeller === 'number' ? '出品は1人' + lim.perSeller + '件まで・期限' + (lim.days || '—') + '日' : null,
      perSeller: typeof lim.perSeller === 'number' ? lim.perSeller : null, notes: MARKET_NOTES.slice() };
  }
  // 出品できる物（持ち物の装備と、新しい名前の素材 gear.materialStacks）
  function listingSources(open, E) {
    var g = open && open.gear, out = [];
    var bag = g && g.equipment && Array.isArray(g.equipment.bag) ? g.equipment.bag : [];
    bag.forEach(function (it) { if (it && it.uid) out.push({ kind: 'item', id: it.uid, name: it.name || '装備', quality: it.quality || 0, sub: (itemLine(it, E) || {}).sub || '', count: 1, sellValue: it.sellValue }); });
    var st = g && g.materialStacks && typeof g.materialStacks === 'object' ? g.materialStacks : {};
    Object.keys(st).filter(function (k) { return st[k] > 0; }).sort().forEach(function (k) { out.push({ kind: 'material', id: k, name: materialKeyName(k), quality: 0, sub: '×' + fmtInt(st[k]), count: st[k] }); });
    return out;
  }
  // 出品の送り物。src は listingSources の1つ、raw = { price, count }、shopId は店（null なら大陸の世話役）
  function marketListParams(src, raw, shopId) {
    if (!src) return { ok: false, error: '出す品を選んでください' };
    var price = parseSilverIn(raw && raw.price);
    if (price === null || !(price > 0)) return { ok: false, error: '値段を数字で入れてください' };
    var p = { price: price };
    if (src.kind === 'item') p.uid = src.id;
    else {
      var n = raw && raw.count !== undefined && raw.count !== '' ? parseSilverIn(raw.count) : 1;
      if (n === null || !(n > 0)) return { ok: false, error: '数を入れてください' };
      if (n > src.count) return { ok: false, error: '持っている数（' + src.count + '）より多くは出せません' };
      p.materialKey = src.id; p.count = n;
    }
    if (shopId) p.shopId = String(shopId);
    return { ok: true, params: p };
  }
  function marketListConfirmText(src, params, shop, stallText) {
    var what = src.kind === 'item' ? '「' + src.name + '」' : src.name + '×' + params.count;
    return what + 'を' + silverFull(params.price) + 'で' + (shop ? shop.label.replace(/（.*$/, '') : '大陸の世話役') + 'に出します。売れると委託料' +
      (shop && typeof shop.commission === 'number' ? '（' + pctText(shop.commission) + '）' : '') + (stallText ? 'と' + stallText : 'と場所代') + 'が引かれます。期限が来ると品は戻ります。';
  }
  function marketListDoneText(r) {
    var l = r && r.listing;
    return l ? (l.name || goodsText(l.goods)) + 'を銀貨' + fmtInt(l.price) + 'で出しました' : '出品しました';
  }
  function marketBuyDoneText(r, name) {
    if (!r || typeof r.price !== 'number') return '買いました';
    return (r.goods ? goodsText(r.goods) : (name || '品')) + 'を銀貨' + fmtInt(r.price) + 'で買いました';
  }
  // 委託料（％で入れる）→ 割合
  function commissionParams(raw) {
    var v = numIn(raw);
    if (v === null || !(v > 0)) return { ok: false, error: '委託料を％で入れてください' };
    return { ok: true, params: { rate: Math.round(v * 10) / 1000 } };
  }

  /* ---- トレード ---- */
  function tradeRowPill(open, cached) {
    var n = open && typeof open.tradesWaiting === 'number' ? open.tradesWaiting : (typeof cached === 'number' ? cached : 0);
    return n > 0 ? String(n) : null;
  }
  function tradeSideLines(side, myItems) {
    var s = side && typeof side === 'object' ? side : {}, out = [];
    if (s.silver > 0) out.push('銀貨' + fmtInt(s.silver));
    (Array.isArray(s.items) ? s.items : []).forEach(function (u) {
      var it = myItems ? myItems[u] : null;
      out.push(it ? '「' + it.name + '」' : '装備1つ');
    });
    var m = s.materials && typeof s.materials === 'object' ? s.materials : {};
    Object.keys(m).forEach(function (k) { if (m[k] > 0) out.push(materialKeyName(k) + '×' + m[k]); });
    return out;
  }
  function myItemsByUid(open) {
    var g = open && open.gear && open.gear.equipment, by = {};
    if (!g) return by;
    (g.bag || []).forEach(function (it) { if (it && it.uid) by[it.uid] = it; });
    Object.keys(g.worn || {}).forEach(function (k) { var it = g.worn[k]; if (it && it.uid) by[it.uid] = it; });
    return by;
  }
  // trade_list の result → 画面
  function tradesView(res, open, nowMs) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.trades)) return null;
    var mine = myItemsByUid(open);
    var all = res.trades.filter(function (t) { return t && t.id; }).map(function (t) {
      var out = !!t.mine;
      // give は申し込んだ人が出す物、get はほしい物。自分の装備の名前は自分の持ち物から（相手の装備は uid だけなので名前が出ない）
      var giveLines = tradeSideLines(t.give, out ? mine : null), getLines = tradeSideLines(t.get, out ? null : mine);
      return { id: t.id, mine: out, who: out ? (t.to || '相手') : (t.from || '相手'), kindText: t.kind === 'gift' ? '贈り物' : 'トレード',
        giveTitle: out ? '自分が出す' : '相手が出す', getTitle: out ? '自分がほしい' : '相手がほしい',
        giveLines: giveLines.length ? giveLines : ['なし'], getLines: getLines.length ? getLines : ['なし'],
        leftText: typeof t.expiresMs === 'number' && typeof nowMs === 'number' ? 'あと' + fmtLeft(Math.max(0, t.expiresMs - nowMs)) : null,
        statusText: TRADE_STATUS[t.status] || '', open: t.status === 'proposed' };
    });
    return { incoming: all.filter(function (t) { return !t.mine; }), outgoing: all.filter(function (t) { return t.mine; }), notes: TRADE_NOTES.slice() };
  }
  // トレードの申し込み（draft：{ target, giveSilver, giveItems: [uid], giveMaterials: { かぎ: 数 }, wantSilver }）
  function tradeParams(d) {
    d = d || {};
    var t = parseFriendDisplay(d.target);
    if (!t.ok) return { ok: false, error: '相手を「名前#番号」で入れてください' };
    var gs = d.giveSilver === undefined || d.giveSilver === '' ? 0 : parseSilverIn(d.giveSilver), ws = d.wantSilver === undefined || d.wantSilver === '' ? 0 : parseSilverIn(d.wantSilver);
    if (gs === null || ws === null) return { ok: false, error: '銀貨は数字で入れてください' };
    var items = Array.isArray(d.giveItems) ? d.giveItems.slice() : [], mats = {};
    Object.keys(d.giveMaterials || {}).forEach(function (k) { var n = Math.floor(Number(d.giveMaterials[k]) || 0); if (n > 0) mats[k] = n; });
    if (!gs && !ws && !items.length && !Object.keys(mats).length) return { ok: false, error: '出す物かほしい物を選んでください' };
    var give = {}, want = {};
    if (gs > 0) give.silver = gs;
    if (items.length) give.items = items;
    if (Object.keys(mats).length) give.materials = mats;
    if (ws > 0) want.silver = ws;
    return { ok: true, params: { target: t.display, give: give, want: want } };
  }
  function tradeConfirmText(params, myItems) {
    var g = tradeSideLines(params.give, myItems), w = tradeSideLines(params.want, null);
    return params.target + 'に' + (w.length ? 'トレードを申し込みます。' : '贈り物をします。') + '出す物：' + (g.length ? g.join('・') : 'なし') + '。ほしい物：' + (w.length ? w.join('・') : 'なし') +
      '。相手が受けると、すぐ入れ替わります（10分で消えます）。';
  }

  // ページ・上の場所の文字・文のない知らせ（段階③ まとまり②）
  PAGES.towerWar = { tab: 'battle', title: '塔の争い' };
  PAGES.auctions = { tab: 'more', title: '競り' };
  PAGES.craft = { tab: 'battle', title: '作る' };
  PAGES.market = { tab: 'act', title: '市場' };
  PAGES.marketList = { tab: 'act', title: '市場に出す' };
  PAGES.trades = { tab: 'act', title: 'トレード' };
  S3_STAGE_LABELS.towerWar = '塔の場面が入る場所';
  S3_STAGE_LABELS.auctions = '競りの場面が入る場所';
  S3_STAGE_LABELS.craft = '工房の場面が入る場所';
  S3_STAGE_LABELS.market = S3_STAGE_LABELS.marketList = S3_STAGE_LABELS.trades = '市場の場面が入る場所';
  Object.keys(S3B_EVENT_FALLBACK).forEach(function (k) { if (!EVENT_FALLBACK[k]) EVENT_FALLBACK[k] = S3B_EVENT_FALLBACK[k]; });
  /* ---------- 段階③ まとまり② ここまで ---------- */
  /* ---------- 12-23 段階③ まとまり③④：勢力・懸賞金と手配書・襲撃・護衛・ギルドを奪う・戦争・総力戦・魔王・闘技大会 ----------
   * 値はすべてサーバーの返事（faction_status・wanted_list・bounty_hunt・raid_targets・raid・guard_offers・seize_check・war_status・
   * total_war_challenge・king_challenge・guild_king_challenge・tournament_status・tournament_results などの result と、
   * 重い操作の返事に毎回入る factions・war・tournament）。計算はサーバー。ここは見せ方だけ。
   * 銀貨の額（依頼の報酬・懸賞金・調査の代金・護衛の料金など）は、返事の値だけを出す（ここに数字を書かない）。
   */
  var FACTION_IDS3 = ['knight', 'bandit', 'demon'];
  var FACTION_NAMES3 = { knight: '騎士団', bandit: '盗賊ギルド', demon: '魔王軍' };
  var FACTION_NOTES = ['騎士団と盗賊ギルドには同時に入れません', '魔王軍は、ほかの勢力と重ねて入れます', '魔王軍に入っても、ふだんはだれにも分かりません',
    '抜けて入り直すと、2つ下の階級からです'];
  var WANTED_NOTES = ['懸賞金は時間とともに下がります（現実3日で半分）', '手配度2から騎士団に追われます', '手配度3から賞金稼ぎに狙われ、通行証が出ません。4から店に断られます',
    '懸賞金のある人と正体が知られた魔王軍を、捕まえに行けます', '捕まえに行けるのは同じ大陸の人だけです'];
  var RAID_NOTES = ['同じ大陸の人を襲えます。同じ相手は24時間に1回まで', '負けた相手は、しばらくだれからも襲われません', '襲われた人は死にません（瀕死になります）',
    '魔王軍として襲うと、正体が知られない限り相手に名前は出ません'];
  var GUARD_NOTES = ['護衛の約束は現実1日。料金は前払いで、途中でやめても戻りません', '襲われたとき、護衛が先に戦います'];
  var SEIZE_NOTES = ['持ち主（と、持ち主がギルド資産で出す護衛）に勝つと、そのギルドの長になります', '決闘と同じ戦いで、死にません。1日1回まで'];
  var WAR_NOTES = ['魔王軍の勢力値がいっぱいになると、次の昼12時から3日間 戦争になります', '戦争中は物価と魔物の強さが上がります', '戦争のあとは7日休み（勢力値が上がりません）'];
  var TOURN_NOTES = ['大会は時刻のあと、その大陸のだれかが最初に開いたときにまとめて行います', '開いていなくても出られます（最後に開いたときの姿で戦います）',
    '大会では死にません'];
  var WAR_PHASE_NAMES = { peace: '平和', soon: 'もうすぐ戦争', active: '戦争中', rest: '戦争のあとの休み' };
  var WAR_ROLE_NAMES = { king: '魔王', cadre: '幹部格' };
  var RAID_AS_NAMES = { bandit: '盗賊として', demon: '魔王軍として', hidden: '魔王軍として（名前を隠して）' };
  var RAID_OUTCOMES = { success: '成功', guard_stopped: '護衛に止められた', repelled: '返り討ちにあった', attacker_fled: '逃げた' };
  var HUNT_OUTCOMES = { caught: '捕まえた', escaped: '逃げられた', hunter_lost: '返り討ちにあった' };
  var HISTORY_KINDS = { raid: '襲撃', hunt: '捕まえる', seize: 'ギルドを奪う', investigate: '騎士団の調査' };
  var HISTORY_OUTCOMES = { success: '成功', guard_stopped: '護衛に止められた', repelled: '返り討ち', attacker_fled: '逃げた', caught: '捕まえた', escaped: '逃げられた',
    hunter_lost: '返り討ち', seized: '奪った', defended: '守られた', demon: '魔王軍だった', not_demon: '魔王軍ではなかった' };
  var TOURN_KIND_NAMES = { continental: '大陸大会', world: '世界大会' };
  // 画面ごとのエラーの文（0-4：画面の表 → 日本語の文 → いつもの文）
  var S3C_ERRORS = {
    common: { not_available: 'この機能はまだ使えません', no_action_points: '行動力が足りません。10分に1回戻ります', cannot_fight: '今は戦えません（瀕死・眠っているなど）',
      bad_strategy: '作戦の選び方が正しくありません', dead: 'キャラが亡くなっています', sleeping: '眠っている間はできません', near_death: '瀕死の間はできません',
      self: '自分は選べません', not_found: '相手が見つかりません', target_missing: '相手は今キャラがいません', bad_args: '入れたものを確かめてください',
      target_dead: '相手は亡くなっています', target_sleeping: '相手は眠っています', target_near_death: '相手は瀕死です', other_continent: '同じ大陸の人だけです',
      retry: '読み込めませんでした。もう一度押してください' },
    faction: { unknown_faction: 'その勢力はありません', already_member: 'もう入っています', exclusive: '騎士団と盗賊ギルドには同時に入れません。今の勢力を抜けると入れます', not_member: '入っていません',
      exposed: '正体が知られたので、この人生では抜けられません', level: 'その段はまだ受けられません', unknown_request: 'その依頼はありません', unknown_job: 'その依頼はありません' },
    wanted: { no_bounty: '懸賞金はかかっていません', not_enough: '銀貨が足りません', not_wanted: 'この人は手配されていません', target_protected: '捕まえに来られたばかりです',
      daily_limit: '今日はもう追える回数がありません' },
    raid: { not_member: '盗賊か魔王軍の人だけが襲えます', target_protected: '相手は襲われたばかりです', daily_limit: '今日はもう襲える回数がありません',
      same_target: '同じ相手は24時間に1回です', bad_as: '盗賊か魔王軍として襲ってください' },
    guard: { max_guards: 'これ以上雇えません', exposed: '正体が知られた魔王軍は護衛を雇えません', not_knight: '騎士団の人だけが引き受けられます',
      guard_busy: 'その騎士はほかの人を守っています', guard_sleeping: 'その騎士は眠っています', guard_near_death: 'その騎士は瀕死です', guard_dead: 'その騎士は亡くなっています',
      not_found: 'その騎士は今は引き受けていません', bad_rank: 'その階級はありません', not_enough: '銀貨が足りません', no_guard: '雇っている護衛はいません' },
    seize: { owner_sleeping: '持ち主は眠っています', owner_unavailable: '持ち主は今キャラがいません', own_guild: '自分のギルドです', owns_guild: 'もうギルドを持っています',
      daily_limit: '今日はもう挑みました', in_auction: '競りの最中です', protected: 'このギルドは今は守られています', bad_args: 'そのギルドはありません' },
    war: { not_war: '今は戦争中ではありません', not_demon: '魔王軍の人だけです', unknown_guild: 'そのギルドはありません', bad_args: 'そのギルドはありません',
      collapsed: 'このギルドは完全崩壊しています', daily_limit: '今日はもう挑める回数がありません', same_guild: 'このギルドには今日もう挑みました',
      rank: '魔王軍の階級8から挑めます', is_king: 'あなたが魔王です', king_protected: '魔王は挑まれたばかりです', cooldown: '今日はもう挑みました',
      not_member: 'このギルドの人ではありません', not_allowed: 'ギルドの長か戦いの担当だけができます', is_demon: '魔王軍の人はこの戦いを率いられません',
      cadre_exists: '幹部格が残っています' },
    tourn: { not_found: 'その回の結果はありません', bad_args: '選び方が正しくありません' }
  };
  // サーバーの日本語の文に、数字や理由が入っているもの（文をそのまま出す）
  var S3C_PASS = { wanted: 1, too_wanted: 1, use_shady: 1, not_enough: 1, level: 1, daily_limit: 1, max_guards: 1, protected: 1 };
  var S3C_EVENT_FALLBACK = { raided: '襲われた。', raid_defended: '襲われたが、護衛が食い止めた。', raid: '人を襲った。', exposed: '魔王軍だと正体が知られた。',
    hunted: '捕まって懸賞金が消えた。', hunt_escaped: '追われたが、逃げ切った。', bounty_cleared: '懸賞金が消えた。', investigated: '騎士団に調べられた。',
    guard_fought: '護衛として戦った。', guard_hired_you: '護衛を頼まれた。', guard_released: '護衛の約束が終わった。', guard_ended: '護衛の約束が終わった。',
    guild_seized: 'ギルドを奪われた。', guild_defended: 'ギルドを奪いに来た相手を退けた。', total_war: 'ギルドが総力戦を挑まれた。', total_war_stopped: '総力戦で魔王軍を止めた。',
    guild_collapsed: 'ギルドが完全崩壊した。', king_lost: '魔王の座を奪われた。', king_defended: '魔王の座を守った。', king_fallen: '魔王が倒れた。',
    war_role_lost: '魔王軍の役を失った。', tournament: '闘技大会で入賞した。' };
  // 報告の種類ごとの印（良い＝金、悪い＝赤、ふつう＝墨）
  var EVENT_TONES = { good: ['prof_rank_up', 'market_sold', 'reputation_up', 'trade_done', 'auction_won', 'tower_won', 'raid_defended', 'hunt_escaped', 'bounty_cleared',
      'guild_defended', 'total_war_stopped', 'king_defended', 'tournament', 'guard_hired_you'],
    bad: ['passport_expired', 'auction_outbid', 'trade_declined', 'raided', 'exposed', 'hunted', 'guild_seized', 'total_war', 'guild_collapsed', 'king_lost', 'king_fallen',
      'war_role_lost', 'shop_closed'] };
  function eventTone(type) {
    if (EVENT_TONES.good.indexOf(type) >= 0) return 'good';
    if (EVENT_TONES.bad.indexOf(type) >= 0) return 'bad';
    return null;
  }
  // 段階③ まとまり③の返事か（重い返事に factions があるか）・まとまり④か（war か tournament があるか）
  function hasStage3C(open) { return !!open && open.factions !== undefined && open.factions !== null; }
  function hasStage3D(open) { return !!open && ((open.war !== undefined && open.war !== null) || (open.tournament !== undefined && open.tournament !== null)); }
  // 段階③の画面（not_available のとき、その画面のボタンを消して「この機能はまだ使えません」だけ出す）
  var S3_PAGE_IDS = ['profs', 'travel', 'worldMap', 'worldGoal', 'chronicle', 'tax', 'guildGov', 'towerWar', 'auctions', 'craft', 'market', 'marketList', 'trades',
    'factions', 'wanted', 'raid', 'raidHistory', 'guards', 'seize', 'war', 'totalWar', 'tournament', 'tournamentResults'];
  function isStage3Page(page) { return S3_PAGE_IDS.indexOf(page) >= 0; }
  function s3cErrorMessage(area, code, message, status) {
    var t = S3C_ERRORS[area] || {};
    if (code === 'not_available') return S3C_ERRORS.common.not_available;
    if (code && S3C_PASS[code] && hasJa(message)) return String(message).replace(/。$/, '');
    if (code && t[code]) return t[code];
    if (code && S3C_ERRORS.common[code]) return S3C_ERRORS.common[code];
    if (hasJa(message) && (!status || status < 500)) return String(message).replace(/。$/, '');
    return apiErrorMessage2(code, message, status);
  }
  function chanceText(x) { return typeof x === 'number' && isFinite(x) ? Math.round(Math.max(0, Math.min(1, x)) * 100) + '%' : '—'; }
  function isRisky(x) { return typeof x === 'number' && isFinite(x) && x < 0.5; }
  function leftWord(ms, nowMs) { var t = leftOf(ms, nowMs); return t === 'まもなく' ? t : (t ? 'あと' + t : ''); }
  function leftOf(ms, nowMs) { return typeof ms === 'number' && typeof nowMs === 'number' ? longLeftText(Math.max(0, ms - nowMs)) : ''; }
  function factionsOf(open) { return open && open.factions && typeof open.factions === 'object' ? open.factions : null; }
  function memberOf(f, id) { return f && f.members && f.members[id] && typeof f.members[id] === 'object' ? f.members[id] : null; }
  function factionLabel(id, m) { var rn = m && m.rankName ? String(m.rankName) : ''; return rn.indexOf(FACTION_NAMES3[id]) === 0 ? rn : FACTION_NAMES3[id] + (rn ? ' ' + rn : ''); }
  // 行動タブの「勢力」の行の値
  function factionRowValue(open) {
    var f = factionsOf(open);
    if (!f) return null;
    var on = FACTION_IDS3.filter(function (id) { return memberOf(f, id); });
    if (!on.length) return 'なし';
    return on.map(function (id) { return factionLabel(id, memberOf(f, id)); }).join('・');
  }
  function wantedOf(f) { return f && f.wanted && typeof f.wanted === 'object' ? f.wanted : null; }
  function wantedRowValue(open) {
    var f = factionsOf(open);
    if (!f) return null;
    if (f.exposed) return '正体が知られた';
    var w = wantedOf(f);
    return w && w.level > 0 ? (w.name || '手配') : 'なし';
  }
  /* ---- 12-24 まだできないこと（本人「2 灰色でも出す」。仕組みは今のまま、理由と条件をはっきり） ----
   * 今の一覧の下に、灰色でまとめて並べる。W.lockedView(open, 画面) → [{ label, why }]。できるようになったら上の一覧に出て、ここからは消える
   * 画面：act 行動／battle 戦い／fam 家族／more その他／factions 勢力／travel 旅 */
  function lockedView(o, page) {
    var ch = o && o.character; if (!ch || ch.alive === false) return [];
    var out = [], f = factionsOf(o), age = ch.age || 0, s3 = hasStage3(o), t = o.travel || {}, prof = o.prof || {}, band = o.band;
    var add = function (label, why) { out.push({ label: label, why: why }); };
    var pass = !!(t.passport && t.valid !== false) || !!memberOf(f, 'bandit') || !!t.freeMoveLeft;
    if (page === 'act') {
      if (!ch.path) add('志ごとの修行・依頼', '12歳の成人の儀で志を選ぶとできます');
      if (s3 && !pass && t.passport !== undefined) add('別の大陸へ行く', '通行証がいります。職業か勢力の階級を上げるか、功績をためると出ます');
      if (s3 && !crafterOf(o)) add('物を作る', '職業で、鍛冶師・防具師・細工師・錬金術師のどれかに就くとできます');
      if (hasStage3B(o) && prof.main !== 'merchant' && prof.side !== 'merchant') add('市場に店を出す', '職業で商人に就くとできます。商人でない人は、商人の店に売り物を預けられます');
    }
    if (page === 'battle' && hasStage3C(o)) {
      if (!canRaidOf(o)) add('襲撃', '盗賊ギルドか魔王軍に入るとできます');
      if (!isKnight(o)) add('護衛を引き受ける', '騎士団に入るとできます');
    }
    if (page === 'battle' && s3 && !crafterOf(o)) add('装備を作る', '職業で、鍛冶師・防具師・細工師・錬金術師のどれかに就くとできます');
    if (page === 'battle' && o.schools && !((o.schools.martial || {}).stage >= 6 || (o.schools.magic || {}).stage >= 6)) add('弟子をとる', '流派の段位が「達人」になるとできます');
    if (page === 'factions' && f) {
      if (!isKnight(o)) add('騎士団の依頼と護衛', memberOf(f, 'bandit') ? '盗賊ギルドを抜けてから、騎士団に入るとできます' : '騎士団に入るとできます。手配されている間は入れません');
      if (!memberOf(f, 'bandit')) add('盗賊の依頼・通行証なしの旅', isKnight(o) ? '騎士団を抜けてから、盗賊ギルドに入るとできます' : '盗賊ギルドに入るとできます');
      if (isDemonOf(o) && f.exposed) add('魔王軍を抜ける', '正体が知られたので、この人生では抜けられません');
    }
    if (page === 'fam') {
      if (age < 16) add('結婚', '16歳になるとできます');
      var kids = Array.isArray(ch.children) ? ch.children : [];
      if (!kids.some(function (c) { return c && c.age >= 12 && !c.unavailable; })) add('子孫に移る', '12歳以上の子がいるとできます。いないと、亡くなったとき生まれ変わります');
    }
    if (page === 'more') {
      if (o.guild === null) add('ギルドの治め方', 'ギルドに入ると見られます。決められるのは長と役職の人です');
      if (band === null) add('団の財布とチャット', '団を作るか、誘いを受けて入るとできます');
      else if (band && !band.isLeader) add('団の名前と旗を変える・人を誘う', '団長だけができます');
    }
    return out;
  }
  function canRaidOf(open) {
    var f = factionsOf(open);
    return !!(f && (memberOf(f, 'bandit') || memberOf(f, 'demon')));
  }
  function isKnight(open) { return !!memberOf(factionsOf(open), 'knight'); }
  function isDemonOf(open) { return !!memberOf(factionsOf(open), 'demon'); }
  function wantedDots(level) { var n = Math.max(0, Math.min(5, Math.floor(level || 0))); return n ? new Array(n + 1).join('●') : ''; }
  function perkLines(p) {
    if (!p || typeof p !== 'object') return [];
    var out = [];
    if (p.canRaid) out.push('人を襲える');
    if (typeof p.stealShare === 'number' && p.stealShare > 0) out.push('襲うと、相手の銀貨の' + pctText(p.stealShare) + 'まで奪える');
    if (p.passFree) out.push('通行証も通行料もいらない（盗賊の道）');
    if (p.taxFree) out.push('税がかからない');
    if (typeof p.demonPvpBuff === 'number' && p.demonPvpBuff > 0) out.push('人との戦いで強さ +' + pctText(p.demonPvpBuff));
    if (typeof p.monsterEncounterMult === 'number' && p.monsterEncounterMult < 1) out.push('魔物に出会いにくい（' + multText(p.monsterEncounterMult) + '）');
    if (typeof p.escortFeeMult === 'number' && p.escortFeeMult > 0) out.push('護衛を引き受けられる（料金 ' + multText(p.escortFeeMult) + '）');
    if (p.canChallengeDemonKing) out.push('魔王に挑める');
    return out;
  }
  // 自分の懸賞金（factions.wanted）＋払って消す額（faction_status の payOff）
  function myWantedView(f, res) {
    var w = wantedOf(f);
    if (!w) return null;
    var lv = typeof w.level === 'number' ? w.level : 0;
    var effects = [];
    if (w.knightChase) effects.push('騎士団に追われています');
    if (lv >= 3) effects.push('賞金稼ぎに狙われ、通行証が出ません');
    if (w.shopRefused) effects.push('店に断られます');
    var cost = res && res.payOff && typeof res.payOff.cost === 'number' ? res.payOff.cost : null;
    return { level: lv, name: lv > 0 ? (w.name || '手配') : 'なし', dots: wantedDots(lv), bounty: typeof w.bounty === 'number' ? w.bounty : 0,
      bountyText: typeof w.bounty === 'number' && w.bounty > 0 ? '銀貨' + fmtInt(w.bounty) : 'なし',
      nextText: lv > 0 && typeof w.nextAt === 'number' ? '銀貨' + fmtInt(w.nextAt) + 'で次の段' : null, effects: effects,
      exposed: !!(f && f.exposed), payCost: cost, canPay: cost !== null && cost > 0 };
  }
  // 勢力の画面（faction_status の result）
  function factionsView(res, open, nowMs) {
    var f = res && res.members ? res : factionsOf(open);
    if (!f || !f.members) return null;
    var past = f.pastRanks && typeof f.pastRanks === 'object' ? f.pastRanks : {};
    var exposed = !!f.exposed;
    var factions = FACTION_IDS3.map(function (id) {
      var m = memberOf(f, id);
      var other = id === 'knight' ? memberOf(f, 'bandit') : (id === 'bandit' ? memberOf(f, 'knight') : null);
      var next = m && typeof m.next === 'number' ? m.next : null;
      return { id: id, name: FACTION_NAMES3[id], member: !!m, rank: m ? m.rank : 0, rankText: m ? '階級' + m.rank + '・' + (m.rankName || '') : '入っていない',
        pointsText: m ? (next !== null ? '功の点 ' + fmtInt(m.points) + '／次の階級 ' + fmtInt(next) : '功の点 ' + fmtInt(m.points) + '（いちばん上）') : null,
        ratio: m && next ? Math.max(0, Math.min(1, (m.points || 0) / next)) : (m ? 1 : 0),
        pastText: !m && typeof past[id] === 'number' ? '前は階級' + past[id] + '（入り直すと2つ下から）' : null,
        canJoin: !m && !other, blockedText: !m && other ? (id === 'knight' ? '盗賊ギルドに入っている間は入れません' : '騎士団に入っている間は入れません') : null,
        canLeave: !!m && !(id === 'demon' && exposed) };
    });
    var reqs = [];
    ['knight', 'demon'].forEach(function (id) {
      var r = res && res.requests && res.requests[id];
      if (!r || !Array.isArray(r.list)) return;
      var levels = (r.silverByLevel || []).map(function (s, i) { return { level: i + 1, silver: s, silverText: silverFull(s) }; });
      reqs.push({ factionId: id, factionName: FACTION_NAMES3[id], list: r.list.map(function (x) { return { id: x.id, name: x.name || x.id }; }), levels: levels,
        apCost: typeof r.actionPointCost === 'number' ? r.actionPointCost : 1 });
    });
    var sh = res && res.shady;
    var shady = sh && Array.isArray(sh.jobs) ? { maxLevel: sh.maxLevel, apCost: typeof sh.actionPointCost === 'number' ? sh.actionPointCost : 1,
      jobs: sh.jobs.map(function (j) {
        return { id: j.id, name: j.name || j.id, successText: chanceText(j.success),
          levels: (j.silverByLevel || []).map(function (s, i) { var b = (j.bountyByLevel || [])[i]; return { level: i + 1, silver: s, bounty: b, text: '段' + (i + 1) + '：銀貨' + fmtInt(s) + '・懸賞金+' + fmtInt(b) }; }) };
      }) } : null;
    var lim = res && res.limits;
    var limits = lim ? ['襲撃 今日あと' + fmtInt(lim.raidsLeft) + '回', '捕まえる 今日あと' + fmtInt(lim.huntsLeft) + '回', 'ギルドを奪う 今日あと' + fmtInt(lim.seizesLeft) + '回']
      .concat(lim.protectedUntilMs ? ['襲われない時間 ' + leftWord(lim.protectedUntilMs, nowMs)] : []) : [];
    return { exposed: exposed, exposedText: exposed ? '正体が知られた：すべてのギルドの敵' : null,
      exposeText: !exposed && typeof f.exposeChance === 'number' ? '魔王軍の正体が知られる見込み ' + pctText(f.exposeChance) + '（悪いことをするたび）' : null,
      factions: factions, perkLines: perkLines(f.perks), requests: reqs, shady: shady, wanted: myWantedView(f, res), limits: limits,
      investigateCost: res && typeof res.investigateCost === 'number' ? res.investigateCost : null, notes: FACTION_NOTES.slice() };
  }
  function factionJoinConfirmText(id) {
    if (id === 'demon') return '魔王軍に入ります。入ったことはだれにも分かりませんが、正体が知られると、すべてのギルドの敵になります。';
    if (id === 'bandit') return '盗賊ギルドに入ります。人を襲えるようになり、通行証も税もいらなくなります。騎士団には入れなくなります。';
    return '騎士団に入ります。護衛を引き受けられるようになります。盗賊ギルドには入れなくなります。';
  }
  function factionLeaveConfirmText(id) { return FACTION_NAMES3[id] + 'を抜けます。入り直すと、2つ下の階級からです。'; }
  function requestDoneText(r) {
    if (!r) return '';
    return (r.request && r.request.name ? '「' + r.request.name + '」' : '依頼') + 'を終えた。銀貨' + fmtInt(r.silver || 0) + (r.rankUp && r.rankUp.name ? '。' + r.rankUp.name + 'になった' : '');
  }
  function shadyConfirmText(job, lv) {
    return '「' + job.name + '」（段' + lv.level + '）を受けます。成功の見込み ' + job.successText + '。成功すると銀貨' + fmtInt(lv.silver) + '。受けると懸賞金が' + fmtInt(lv.bounty) +
      '上がります。騎士団の人は追い出されることがあります。';
  }
  function shadyDoneText(r) {
    if (!r) return '';
    if (r.message) return String(r.message).replace(/。$/, '') + (r.silver > 0 ? '（銀貨' + fmtInt(r.silver) + '）' : '');
    return r.success ? '裏の依頼に成功した' : '裏の依頼に失敗した';
  }
  /* ---- 懸賞金と手配書 ---- */
  function wantedListView(res, E) {
    if (!res || !Array.isArray(res.wanted)) return null;
    return { continent: res.continent, continentName: res.continent ? contName(E, res.continent) : 'この大陸',
      rows: res.wanted.map(function (x) {
        var lv = typeof x.level === 'number' ? x.level : 0;
        return { display: x.display || null, name: x.name || '', charId: x.charId || null, label: x.display || x.name || '—', mine: !!x.mine, exposedDemon: !!x.exposedDemon,
          level: lv, levelText: x.exposedDemon ? '正体が知られた魔王軍' : (x.levelName || ('手配度' + lv)), dots: wantedDots(lv),
          bountyText: typeof x.bounty === 'number' ? silverShort(x.bounty) : '—' };
      }) };
  }
  // 相手を選ぶ（名前#番号を先に。なければ charId）
  function targetParams(t, extra) {
    var p = {};
    if (t && t.display) p.target = t.display; else if (t && t.charId) p.targetCharId = t.charId;
    Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
    return p;
  }
  function huntPreviewView(r) {
    if (!r || typeof r !== 'object') return null;
    return { opponent: r.opponent || r.opponentName || '相手', percentText: chanceText(r.winChance), risky: isRisky(r.winChance),
      bountyText: typeof r.bounty === 'number' ? '銀貨' + fmtInt(r.bounty) : '—', exposedDemon: !!r.exposedDemon,
      todayLeft: typeof r.todayLeft === 'number' ? r.todayLeft : null, apCost: typeof r.actionPointCost === 'number' ? r.actionPointCost : 1 };
  }
  function huntConfirmText(pv) {
    return pv.opponent + 'を捕まえに行きます。勝つ見込み ' + pv.percentText + '。' +
      (pv.exposedDemon ? '正体が知られた魔王軍なので、倒すと相手は必ず死にます。' : '勝つと懸賞金' + pv.bountyText + 'を受け取ります。') + '負けると瀕死になります。';
  }
  // 戦いのカード（app の battleCard と同じ形）
  function fightCard(foe, outcomeText, good, lines, loot, kind) {
    return { foe: foe || '相手', outcomeText: outcomeText || '', good: !!good, bad: !good, lines: Array.isArray(lines) ? lines.map(String) : [], loot: loot || [], kind: kind };
  }
  function huntResultCard(h) {
    if (!h || typeof h !== 'object') return null;
    var loot = [];
    if (h.won && typeof h.bounty === 'number' && h.bounty > 0) loot.push('懸賞金 銀貨' + fmtInt(h.bounty));
    if (h.item) loot.push('「' + h.item + '」を手に入れた');
    if (h.targetDied) loot.push('相手は命を落とした');
    if (h.hunterDied) loot.push('命を落とした');
    return fightCard(h.opponent || h.opponentName, HUNT_OUTCOMES[h.outcome] || (h.won ? '勝ち' : '負け'), !!h.won, h.lines, loot, 'bounty');
  }
  function investigateConfirmText(target, cost) {
    return target + 'を騎士団に調べてもらいます。' + (typeof cost === 'number' ? '銀貨' + fmtInt(cost) + 'を払います。' : '') +
      '魔王軍なら銀貨は戻ります。魔王軍でなければ戻りません（騎士団へ3割、疑われた人へのおわび7割）。';
  }
  function investigateDoneText(r) { return r && r.message ? String(r.message).replace(/。$/, '') : (r && r.result === 'demon' ? '魔王軍だとわかった' : '魔王軍ではなかった'); }
  function bountyPayConfirmText(cost) { return '懸賞金を消します。銀貨' + fmtInt(cost) + 'を払います（今いる大陸の金庫に入ります）。戻りません。'; }
  /* ---- 襲撃 ---- */
  function raidTargetsView(res, E) {
    if (!res || !Array.isArray(res.targets)) return null;
    var t = S3C_ERRORS.raid;
    return { as: res.as || 'bandit', asText: RAID_AS_NAMES[res.as] || '', todayLeft: typeof res.todayLeft === 'number' ? res.todayLeft : null, canRaid: res.canRaid !== false,
      rows: res.targets.map(function (x) {
        return { display: x.display || null, charId: x.charId || null, label: x.display || x.name || '—', canRaid: !!x.canRaid,
          whyText: x.canRaid ? null : (t[x.why] || S3C_ERRORS.common[x.why] || '今は襲えません'), percentText: chanceText(x.winChance), risky: isRisky(x.winChance),
          guardText: x.guarded ? '護衛' + fmtInt(x.guards || 1) + '人' : null, wantedText: x.exposedDemon ? '正体が知られた魔王軍' : (x.wanted > 0 ? '手配度' + x.wanted : null) };
      }) };
  }
  function raidPreviewView(r) {
    if (!r || typeof r !== 'object') return null;
    return { opponent: r.opponent || r.opponentName || '相手', as: r.as || 'bandit', asText: RAID_AS_NAMES[r.as] || '', percentText: chanceText(r.winChance), risky: isRisky(r.winChance),
      guardsText: typeof r.guards === 'number' && r.guards > 0 ? '護衛' + r.guards + '人と先に戦います' : '護衛はいません',
      todayLeft: typeof r.todayLeft === 'number' ? r.todayLeft : null, apCost: typeof r.actionPointCost === 'number' ? r.actionPointCost : 1 };
  }
  function raidConfirmText(pv) {
    return pv.opponent + 'を' + pv.asText + '襲います。勝つ見込み ' + pv.percentText + '。' + pv.guardsText + '。' +
      (pv.as === 'demon' ? '魔王軍として襲うと、正体が知られることがあります。' : '懸賞金が上がります。');
  }
  function raidResultCard(r) {
    if (!r || typeof r !== 'object') return null;
    var loot = [];
    if (typeof r.stolen === 'number' && r.stolen > 0) loot.push('銀貨' + fmtInt(r.stolen) + 'を奪った');
    if (r.item) loot.push('「' + r.item + '」を奪った');
    if (typeof r.guardFought === 'number' && r.guardFought > 0) loot.push('護衛' + r.guardFought + '人と戦った（' + fmtInt(r.guardsBeaten || 0) + '人に勝った）');
    if (typeof r.bountyAdded === 'number' && r.bountyAdded > 0) loot.push('懸賞金 +' + fmtInt(r.bountyAdded));
    if (r.exposed) loot.push('正体が知られた');
    if (r.attackerDied) loot.push('命を落とした');
    return fightCard(r.opponent || r.opponentName, RAID_OUTCOMES[r.outcome] || (r.won ? '成功' : '失敗'), !!r.won, r.lines, loot, 'raid');
  }
  function raidHistoryView(res, nowMs) {
    if (!res || !Array.isArray(res.history)) return null;
    return res.history.map(function (x) {
      var who = x.opponent ? String(x.opponent) : (x.mine ? '相手' : '正体の分からない襲撃者');
      var title = x.mine ? who + 'へ' : who + 'から';
      var silver = typeof x.silver === 'number' && x.silver > 0 ? '銀貨' + fmtInt(x.silver) : null;
      return { when: typeof x.atMs === 'number' ? dateTimeText(x.atMs, 540) : '', kind: HISTORY_KINDS[x.kind] || String(x.kind || ''), title: title,
        outcomeText: HISTORY_OUTCOMES[x.outcome] || String(x.outcome || ''), silverText: silver, mine: !!x.mine, lines: Array.isArray(x.lines) ? x.lines.map(String) : [] };
    });
  }
  /* ---- 護衛 ---- */
  function guardRowValue(open, nowMs) {
    var f = factionsOf(open);
    if (!f) return null;
    var g = Array.isArray(f.guards) ? f.guards.filter(function (k) { return k && typeof k.endMs === 'number' && k.endMs > nowMs; }) : [];
    if (g.length) return leftWord(Math.max.apply(null, g.map(function (k) { return k.endMs; })), nowMs);
    return f.guardOffer ? '引き受け中' : 'なし';
  }
  function guardsView(res, open, nowMs) {
    if (!res || !Array.isArray(res.npc)) return null;
    var hours = typeof res.contractHours === 'number' ? res.contractHours : 24;
    var mine = (Array.isArray(res.mine) ? res.mine : []).filter(function (k) { return k && typeof k.endMs === 'number' && k.endMs > nowMs; }).map(function (k) {
      return { text: (k.kind === 'player' ? '騎士団のプレイヤー' : '騎士団の兵') + (k.rank ? '（階級' + k.rank + '）' : ''), leftText: leftWord(k.endMs, nowMs) };
    });
    var knight = memberOf(factionsOf(open), 'knight');
    return { hours: hours, hoursText: hours === 24 ? '現実1日' : '現実' + hours + '時間',
      npc: res.npc.map(function (x) { return { kind: 'npc', rank: x.rank, label: '階級' + x.rank + ' ' + (x.rankName || ''), fee: x.fee, feeText: silverFull(x.fee) }; }),
      players: (Array.isArray(res.players) ? res.players : []).map(function (x) {
        return { kind: 'player', guardCharId: x.guardCharId, label: (x.display || x.name || '騎士') + '・階級' + x.rank + ' ' + (x.rankName || ''), fee: x.fee, feeText: silverFull(x.fee) };
      }),
      mine: mine, hasGuard: mine.length > 0, isKnight: !!knight, offering: !!res.guardOffer, exposed: !!(factionsOf(open) && factionsOf(open).exposed), notes: GUARD_NOTES.slice() };
  }
  function guardHireParams(o) { return o.kind === 'player' ? { kind: 'player', guardCharId: o.guardCharId } : { kind: 'npc', rank: o.rank }; }
  function guardHireConfirmText(o, v) { return o.label + 'を雇います。銀貨' + fmtInt(o.fee) + '・' + v.hoursText + '。前払いで、途中でやめても戻りません。'; }
  /* ---- ギルドを奪う ---- */
  function seizeView(res, nowMs) {
    if (!res || typeof res !== 'object' || !res.guildId) return null;
    var guards = Array.isArray(res.guards) ? res.guards : [];
    var owner = res.owner && res.owner.kind === 'player' ? (res.owner.display || 'プレイヤー') : 'NPCの持ち主';
    return { guildId: res.guildId, guildName: res.guildName || GUILD_NAMES[res.guildId] || res.guildId, can: !!res.can,
      whyText: res.can ? null : (res.message && hasJa(res.message) ? String(res.message).replace(/。$/, '') : (S3C_ERRORS.seize[res.why] || '今は挑めません')),
      ownerText: owner, guardsCount: guards.length,
      guardLines: guards.map(function (g, i) { return (i + 1) + '人目：階級' + g.rank + ' ' + (g.rankName || ''); }),
      budgetText: typeof res.guardBudget === 'number' ? '護衛の予算 ' + silverShort(res.guardBudget) : null, percentText: chanceText(res.winChance), risky: isRisky(res.winChance),
      protectedText: res.protectedUntilMs ? '守られている：' + leftWord(res.protectedUntilMs, nowMs) : null, apCost: typeof res.actionPointCost === 'number' ? res.actionPointCost : 1,
      notes: SEIZE_NOTES.slice() };
  }
  function seizeConfirmText(v) {
    return v.guildName + 'に挑みます。' + (v.guardsCount ? '持ち主の護衛' + v.guardsCount + '人と戦ってから、' : '') + v.ownerText + 'と戦います。勝つ見込み ' + v.percentText +
      '。勝つと長になります。死にません。';
  }
  function seizeResultCard(s) {
    if (!s || typeof s !== 'object') return null;
    var loot = [];
    if (s.won) loot.push((s.guildName || 'ギルド') + 'の長になった');
    if (typeof s.guardsFought === 'number' && s.guardsFought > 0) loot.push('護衛' + s.guardsFought + '人と戦った');
    return fightCard(s.guildName, s.won ? '奪った' : '奪えなかった', !!s.won, s.lines, loot, 'seize');
  }
  /* ---- 戦争の様子 ---- */
  function warOf(open) { return open && open.war && typeof open.war === 'object' ? open.war : null; }
  function warTimeText(w, nowMs) {
    if (!w) return '';
    if (w.phase === 'active' && typeof w.endMs === 'number') return leftWord(w.endMs, nowMs);
    if (w.phase === 'soon' && typeof w.startMs === 'number') { var st = leftOf(w.startMs, nowMs); return st === 'まもなく' ? 'まもなく始まる' : 'あと' + st + 'で始まる'; }
    if (w.phase === 'rest' && typeof w.restUntilMs === 'number') return '休み ' + leftWord(w.restUntilMs, nowMs);
    return '';
  }
  function warRowValue(open, nowMs) {
    var w = warOf(open);
    if (!w) return null;
    var t = warTimeText(w, nowMs);
    return (WAR_PHASE_NAMES[w.phase] || '—') + (t && w.phase !== 'rest' ? '（' + t + '）' : '');
  }
  function warHomeRow(open) { var w = warOf(open); return !!w && (w.phase === 'active' || w.phase === 'soon'); }
  function canLeadGuildKing(open) {
    var gg = open && open.guildGov;
    if (!gg || !gg.guildId) return false;
    return (gg.owner && gg.owner.kind === 'npc') || gg.mySlot === 'leader' || gg.mySlot === 'battle';
  }
  function warView(res, open, E, nowMs) {
    var w = res && res.phase ? res : warOf(open);
    if (!w || !w.phase) return null;
    var cmd = res && res.command ? res.command : null;
    var me = open && open.player && open.player.display ? open.player.display : null;
    var isDemon = res && typeof res.isDemon === 'boolean' ? res.isDemon : isDemonOf(open);
    var demon = w.demon && typeof w.demon === 'object' ? w.demon : null;
    var lineup = res && Array.isArray(res.myGuildLineup) ? res.myGuildLineup.map(function (x) {
      return { order: x.order, label: x.name || (x.kind === 'npc' ? 'ギルドの守り手' : 'ギルドの人'), kindText: x.kind === 'npc' ? 'NPC' : 'プレイヤー', powerText: '強さ ' + num1(x.power),
        me: !!me && x.name === me };
    }) : null;
    var mineIn = lineup ? lineup.filter(function (x) { return x.me; })[0] : null;
    var role = res && res.myRole && typeof res.myRole === 'object' ? res.myRole.role || null : (typeof w.myRole === 'string' ? w.myRole : null);
    var myGuildId = open && open.guildGov && open.guildGov.guildId ? open.guildGov.guildId : (open && open.guild && open.guild.guildId ? open.guild.guildId : null);
    var guilds = res && Array.isArray(res.guilds) ? res.guilds.map(function (g) {
      var lost = typeof g.startAssets === 'number' && typeof g.assets === 'number' ? Math.max(0, g.startAssets - g.assets) : null;
      return { guildId: g.guildId, name: g.name || GUILD_NAMES[g.guildId] || g.guildId, continentName: g.continent ? contName(E, g.continent) : '', mine: g.guildId === myGuildId,
        assetsText: '資産 ' + silverShort(g.assets) + (lost ? '（奪われた ' + silverShort(lost) + '）' : ''),
        lossText: '勝ち抜かれた ' + fmtInt(g.losses || 0) + '回・止めた ' + fmtInt(g.stops || 0) + '回', collapsed: !!g.collapsed,
        collapsedText: g.collapsed ? '完全崩壊：毎日少しずつ立て直し中' : null,
        canChallenge: !!g.canChallenge && isDemon, whyText: g.canChallenge ? null : (S3C_ERRORS.war[g.why] || null) };
    }) : [];
    var cadre = cmd && Array.isArray(cmd.cadre) ? cmd.cadre.map(function (x) {
      return { name: x.name || contName(E, x.continent), text: x.filled ? (x.holder ? x.holder + (x.mine ? '（あなた）' : '') : 'だれかが就いている') : (x.open ? '空き' : '—'), mine: !!x.mine };
    }) : [];
    var king = cmd && cmd.king ? (cmd.king.kind === 'player' ? (cmd.king.name ? cmd.king.name + (cmd.king.mine ? '（あなた）' : '') : 'プレイヤー（名前は分からない）') : '魔王（NPC）') : null;
    var ch = res && res.challenges;
    var guildKing = !!(res && res.guildCanChallengeKing) && !isDemon && canLeadGuildKing(open);
    return { phase: w.phase, phaseText: WAR_PHASE_NAMES[w.phase] || '—', timeText: warTimeText(w, nowMs),
      demonText: demon ? '魔王軍の勢力値 ' + num1(demon.value) + '／' + fmtInt(demon.max) : null, demonRatio: demon && demon.max ? Math.max(0, Math.min(1, demon.value / demon.max)) : 0,
      kingText: king, weakText: cmd && cmd.weakened && cmd.weakUntilMs ? '魔王軍は弱まっている：' + leftWord(cmd.weakUntilMs, nowMs) : null,
      cadreText: cmd ? '幹部格 ' + fmtInt(cmd.cadreCount || 0) + '人' : null, cadre: cadre, guilds: guilds, lineup: lineup,
      myOrderText: mineIn ? 'あなたは守る' + lineup.length + '人の' + mineIn.order + '番目です' : null,
      lineupNote: lineup ? null : (myGuildId ? '守る5人をまだ読めていません（もう一度開いてください）' : 'ギルドに入ると、守る5人に入ることがあります'),
      roleText: role ? 'あなたは' + (WAR_ROLE_NAMES[role] || role) + 'です' : null, isDemon: !!isDemon, myGuildId: myGuildId,
      challengesText: isDemon && ch ? '総力戦 今日あと' + fmtInt(ch.left) + '回（1日' + fmtInt(ch.perDay) + '回）' : null,
      canTotalWar: !!isDemon && w.phase === 'active',
      canKing: !!(res && res.canChallengeKing), kingWhyText: isDemon && res && !res.canChallengeKing && res.kingWhy ? (S3C_ERRORS.war[res.kingWhy] || null) : null,
      canGuildKing: guildKing, guildKingWhyText: !guildKing && !isDemon && res && res.guildKingWhy && w.phase === 'active' ? (S3C_ERRORS.war[res.guildKingWhy] || null) : null,
      logLines: res && Array.isArray(res.log) ? res.log.slice().reverse().map(function (x) { return { when: typeof x.atMs === 'number' ? dateTimeText(x.atMs, 540) : '', text: String(x.text || '') }; }) : [],
      apCost: res && typeof res.actionPointCost === 'number' ? res.actionPointCost : 1, notes: WAR_NOTES.slice() };
  }
  function lineupRows(list) {
    return (Array.isArray(list) ? list : []).map(function (x) {
      return { order: x.order, label: x.name || (x.kind === 'npc' ? 'ギルドの守り手' : 'ギルドの人'), kindText: x.kind === 'npc' ? 'NPC' : 'プレイヤー', powerText: typeof x.power === 'number' ? '強さ ' + num1(x.power) : '' };
    });
  }
  function totalWarPreviewView(r) {
    if (!r || typeof r !== 'object') return null;
    return { guildId: r.guildId, guildName: r.guildName || GUILD_NAMES[r.guildId] || '', lineup: lineupRows(r.lineup), percentText: chanceText(r.winChance), risky: isRisky(r.winChance),
      multText: r.power && typeof r.power.mult === 'number' ? '魔王軍の力 ' + multText(r.power.mult) : null, warning: r.warning ? String(r.warning) : null,
      apCost: typeof r.actionPointCost === 'number' ? r.actionPointCost : 1 };
  }
  function totalWarConfirmText(pv) {
    return pv.guildName + 'に総力戦を挑みます。守る' + pv.lineup.length + '人と続けて戦います。勝ち抜く見込み ' + pv.percentText + '。挑むと正体が知られ、すべてのギルドの敵になります。' +
      '負けると必ず死にます。' + (pv.warning ? '（' + pv.warning.replace(/。$/, '') + '）' : '');
  }
  function boutLines(bouts, winnerSide) {
    return (Array.isArray(bouts) ? bouts : []).map(function (b) {
      var name = b.name || (b.kind === 'npc' ? 'ギルドの守り手' : 'ギルドの人');
      return b.order + '人目 ' + name + '：' + (b.winner === winnerSide ? '勝った' : '負けた');
    });
  }
  function totalWarResultCard(w) {
    if (!w || typeof w !== 'object') return null;
    var loot = [];
    if (w.loot && typeof w.loot.toWinner === 'number' && w.loot.toWinner > 0) loot.push('銀貨' + fmtInt(w.loot.toWinner) + 'を奪った');
    if (w.collapsed) loot.push((w.guildName || 'ギルド') + 'が完全崩壊した');
    if (w.becameRole) loot.push((WAR_ROLE_NAMES[w.becameRole] || w.becameRole) + 'になった');
    if (w.died) loot.push('命を落とした');
    return fightCard(w.guildName, w.won ? '勝ち抜いた（' + fmtInt(w.boutsWon) + '人）' : fmtInt((w.boutsWon || 0) + 1) + '人目に止められた', !!w.won,
      boutLines(w.bouts, 'runner').concat(Array.isArray(w.lines) ? w.lines : []), loot, 'war');
  }
  function kingResultCard(r) {
    if (!r || typeof r !== 'object') return null;
    return fightCard('魔王', r.won ? '勝った' : '負けた', !!r.won, r.lines, r.won ? ['新しい魔王になった'] : [], 'king');
  }
  function guildKingResultCard(r, guildName) {
    if (!r || typeof r !== 'object') return null;
    var loot = [];
    if (r.guildWon && r.kingDied) loot.push('魔王は命を落とした');
    if (r.guildWon && r.weakUntilMs) loot.push('魔王軍はしばらく弱まる');
    return fightCard((guildName || 'ギルド') + ' 対 魔王', r.guildWon ? 'ギルドが勝った' : '魔王が勝った', !!r.guildWon, boutLines(r.bouts, 'guild'), loot, 'king');
  }
  /* ---- 闘技大会 ---- */
  function tournOf(open) { return open && open.tournament && typeof open.tournament === 'object' ? open.tournament : null; }
  function tournRowValue(open, nowMs) {
    var t = tournOf(open);
    if (!t) return null;
    if (t.entered === false) return '出ない';
    return typeof t.nextContinentalMs === 'number' ? '次まで ' + leftWord(t.nextContinentalMs, nowMs) : '';
  }
  function strategyNameOf(s) {
    if (!s || typeof s !== 'object') return '決闘の作戦';
    var st = STRATEGY_STYLES.filter(function (x) { return x.id === s.style; })[0];
    return (st ? st.name : '自動') + (typeof s.fleeAt === 'number' ? '・' + fleeText(s.fleeAt) : '');
  }
  function topRows(list) {
    return (Array.isArray(list) ? list : []).map(function (x) { return { rank: x.rank, label: x.rank + '位 ' + (x.name || '—'), value: fmtInt(x.wins) + '勝' }; });
  }
  function tournView(res, open, E, nowMs) {
    if (!res || !res.next) return null;
    var n = res.next, s = res.settings || {};
    var lastC = res.last && res.last.continental, lastW = res.last && res.last.world;
    var champ = res.champions || {};
    var chLine = function (c, label) { return c ? label + ' ' + (c.name || '—') + (c.mine ? '（あなた）' : '') + (typeof c.untilMs === 'number' ? '・' + leftWord(c.untilMs, nowMs) : '') : label + ' まだいない'; };
    var rules = res.rules || {};
    var when = function (ms) { return typeof ms === 'number' ? dateTimeText(ms, 540) + '（' + leftWord(ms, nowMs) + '）' : '—'; };
    var shares = function (a) { return Array.isArray(a) ? a.map(function (x, i) { return (i + 1) + '位 ' + pctText(x); }).join('・') : ''; };
    return { entered: res.entered !== false, strategyText: s.strategy ? strategyNameOf(s.strategy) : '決闘の作戦のまま', hasOwnStrategy: !!s.strategy,
      strategyStyle: s.strategy && s.strategy.style ? s.strategy.style : null,
      nextLines: [{ label: '次の大陸大会（第' + fmtInt(n.continentalNumber) + '回）', value: when(n.continentalMs) },
        { label: '次の世界大会（第' + fmtInt(n.worldNumber) + '回）', value: when(n.worldMs) }],
      lastContinental: lastC && lastC.number ? { number: lastC.number, title: '前回の大陸大会（第' + lastC.number + '回・' + fmtInt(lastC.entrants) + '人）', rows: topRows(lastC.top) } : null,
      lastWorld: lastW && lastW.number && lastW.entrants ? { number: lastW.number, title: '前回の世界大会（第' + lastW.number + '回・' + fmtInt(lastW.entrants) + '人）', rows: topRows(lastW.top) } : null,
      championLines: [chLine(champ.continental, '大陸王者'), chLine(champ.world, '世界王者')],
      titleLines: (Array.isArray(res.myTitles) ? res.myTitles : []).map(function (t) { return t.title + (t.continent ? '（' + contName(E, t.continent) + '）' : '') + (typeof t.untilMs === 'number' ? '・' + leftWord(t.untilMs, nowMs) : ''); }),
      prizeLines: [rules.continentalShares ? '大陸大会の賞金：' + shares(rules.continentalShares) : null, rules.worldShares ? '世界大会の賞金：' + shares(rules.worldShares) : null,
        typeof rules.cardStaleDays === 'number' ? rules.cardStaleDays + '日開いていないと出られません' : null].filter(Boolean),
      notes: TOURN_NOTES.slice() };
  }
  function tournSettingsParams(enter, style) {
    var p = {};
    if (typeof enter === 'boolean') p.enter = enter;
    if (style === null) p.strategy = null; else if (style) p.strategy = { style: style };
    return p;
  }
  function tournResultsView(res, E) {
    if (!res || !res.result || typeof res.result !== 'object') return null;
    var r = res.result, kind = res.kind || r.kind;
    var rounds = (Array.isArray(r.rounds) ? r.rounds : []).map(function (rd, i) {
      return { no: i + 1, matches: (Array.isArray(rd) ? rd : []).map(function (m) {
        if (m && m.bye) return { text: m.bye + '：不戦勝', winner: null };
        if (m && m.rest) return { text: m.rest + '：休み', winner: null };
        if (!m || !m.a) return { text: '—', winner: null };
        var w = m.winner === 'a' ? m.a : (m.winner === 'b' ? m.b : null);
        return { text: m.a + ' 対 ' + (m.b || '—'), winner: w || null };
      }) };
    });
    var pz = r.prizes || {};
    var payouts = (Array.isArray(pz.payouts) ? pz.payouts : []).map(function (x) {
      return { label: x.rank + '位 ' + (x.name || '—'), value: [x.silver > 0 ? '銀貨' + fmtInt(x.silver) : null, typeof x.merit === 'number' && x.merit > 0 ? '功績' + num1(x.merit) : null].filter(Boolean).join('・') || '—' };
    });
    var num = typeof res.number === 'number' ? res.number : r.number;
    return { kind: kind, number: num, continent: res.continent || r.continent || null,
      title: (kind === 'world' ? '世界大会' : (res.continent ? contName(E, res.continent) + 'の大陸大会' : '大陸大会')) + ' 第' + fmtInt(num) + '回',
      when: typeof (res.atMs || r.atMs) === 'number' ? dateTimeText(res.atMs || r.atMs, 540) : '', entrantsText: fmtInt(r.entrants) + '人・' + fmtInt(r.roundsCount || rounds.length) + '回戦',
      rounds: rounds, standings: (Array.isArray(r.standings) ? r.standings : []).map(function (x) { return { label: x.rank + '位 ' + (x.name || '—'), value: fmtInt(x.wins) + '勝' + fmtInt(x.losses) + '敗' }; }),
      payouts: payouts, poolText: typeof pz.pool === 'number' ? '賞金の元 ' + silverShort(pz.pool) : null,
      championText: r.champion ? r.champion.title + '：' + (r.champion.name || '—') : null, prev: num > 1 ? num - 1 : null, next: num + 1 };
  }
  // ページ・上の場所の文字・文のない知らせ（段階③ まとまり③④）
  PAGES.factions = { tab: 'act', title: '勢力' };
  PAGES.wanted = { tab: 'act', title: '懸賞金と手配書' };
  PAGES.raid = { tab: 'battle', title: '襲撃' };
  PAGES.raidHistory = { tab: 'battle', title: '襲撃などの記録' };
  /* ---- 12-24 自由：仕掛ける・団・志のことば ---- */
  PAGES.deals = { tab: 'act', title: '仕掛ける' };
  PAGES.band = { tab: 'more', title: '団' };
  var DEAL_PLACES = [{ id: 'town', label: '町' }, { id: 'market', label: '市場' }, { id: 'shop', label: '店' }, { id: 'manor', label: '館' }, { id: 'road', label: '街道' }, { id: 'dojo', label: '道場' }];
  var DEAL_NAMES = { gift: '贈る', ask: '頼む', hire: '雇う' };
  var FLAG_MARKS = { sword: '剣', star: '星', wolf: '狼', bird: '鳥', flower: '花', book: '本', hammer: '槌', wave: '波', flame: '炎', moon: '月', crown: '冠', tree: '木' };
  var FLAG_COLORS = { red: '赤', blue: '青', green: '緑', yellow: '黄', purple: '紫', white: '白', black: '黒', brown: '茶' };
  function flagText(f) { return (FLAG_COLORS[f.ground] || '') + '地に' + (FLAG_COLORS[f.ink] || '') + 'の' + (FLAG_MARKS[f.symbol] || 'しるし'); }
  function dealMoodText(n) { return '性格 ' + n.temper + '・好感度' + fmtInt(n.affection) + (n.grudge >= 1 ? '・恨み' + fmtInt(n.grudge) : '') + (n.debt > 0 ? '・恩を貸している' : (n.debt < 0 ? '・恩を借りている' : '')); }
  function dealSubText(x) { return [x.cost > 0 ? '銀貨' + fmtInt(x.cost) + 'を払う' : null, x.maxSilver > 0 ? '銀貨は最大' + fmtInt(x.maxSilver) : null, x.risk && !(x.cost > 0 && /^(銀貨|給金|謝礼)/.test(x.risk)) ? String(x.risk).replace(/。$/, '') : null].filter(Boolean).join('・') || '失敗はありません'; }
  function dealConfirmText(x) { return (typeof x.percent === 'number' ? 'うまくいく見込みは' + x.percent + '%。' : '') + dealSubText(x) + '。'; }
  function dealResultText(r) { return String(r.message || (r.success ? 'うまくいきました' : 'うまくいきませんでした')).replace(/。$/, '') + (r.silver && !/銀貨/.test(r.message || '') ? '（銀貨' + (r.silver > 0 ? '＋' : '−') + fmtInt(Math.abs(r.silver)) + '）' : ''); }
  function pathTabs(E, own) { var short = { martial: '武', scholar: '学び', trade: '商い', mystic: '秘術', faith: '祈り', free: '自由' }; return E.PATHS.slice().sort(function (a, b) { return (b.id === own) - (a.id === own); }).map(function (p) { return { id: p.id, label: (short[p.id] || p.name) + (p.id === own ? '★' : '') }; }).concat([{ id: 'common', label: 'だれでも' }]); }
  PAGES.guards = { tab: 'battle', title: '護衛' };
  PAGES.seize = { tab: 'more', title: 'ギルドを奪う' };
  PAGES.war = { tab: 'battle', title: '戦争の様子' };
  PAGES.totalWar = { tab: 'battle', title: '総力戦' };
  PAGES.tournament = { tab: 'battle', title: '闘技大会' };
  PAGES.tournamentResults = { tab: 'battle', title: '大会の結果' };
  S3_STAGE_LABELS.factions = '勢力の場面が入る場所';
  S3_STAGE_LABELS.wanted = '手配書の場面が入る場所';
  S3_STAGE_LABELS.raid = S3_STAGE_LABELS.raidHistory = S3_STAGE_LABELS.seize = '戦いの場面が入る場所';
  S3_STAGE_LABELS.guards = '騎士団の場面が入る場所';
  S3_STAGE_LABELS.war = S3_STAGE_LABELS.totalWar = '戦争の場面が入る場所';
  S3_STAGE_LABELS.tournament = S3_STAGE_LABELS.tournamentResults = '闘技場の場面が入る場所';
  Object.keys(S3C_EVENT_FALLBACK).forEach(function (k) { if (!EVENT_FALLBACK[k]) EVENT_FALLBACK[k] = S3C_EVENT_FALLBACK[k]; });
  if (!EVENT_FALLBACK.auction_auction_opened) EVENT_FALLBACK.auction_auction_opened = 'ギルドが競りに出された。'; // ⚠2 サーバーの種類の名前（文はサーバーがつける）
  /* ---------- 段階③ まとまり③④ ここまで ---------- */
  /* ===== 12-24 見た目の強化（絵・地図・動き）ここから =====
   * 絵のまとめ（art/packs/manifest.js の globalThis.SeptinentArt）から、キーで絵を探す。なければ null（画面は何も出さない）
   * 画面ごとの上の演出・出来事の挿絵・地図の並び・数の動きの決まりごと。DOM なし（app.js の「12-24 見た目の強化」が使う）
   */
  var VIS_ART_FILE = /^art\/[A-Za-z0-9_\/.-]+\.(webp|jpg|jpeg|png)$/;
  var VIS_ART_CSS = /^--[A-Za-z0-9_-]+$/;
  function visNum(x) { return typeof x === 'number' && isFinite(x); }
  // キー → { key, item, pack, bg }（bg は background-image に入れる文字）。ないとき・形がおかしいとき null
  function visArtItem(man, key) {
    if (!man || typeof key !== 'string' || !man.items || !man.packs) return null;
    var it = Object.prototype.hasOwnProperty.call(man.items, key) ? man.items[key] : null;
    var pk = it && Object.prototype.hasOwnProperty.call(man.packs, it.pack) ? man.packs[it.pack] : null;
    if (!it || !pk || !visNum(it.x) || !visNum(it.y) || !(it.w > 0) || !(it.h > 0) || !(pk.w > 0) || !(pk.h > 0)) return null;
    var bg = null;
    if (pk.existing && typeof pk.css === 'string' && VIS_ART_CSS.test(pk.css)) bg = 'var(' + pk.css + ')';
    else if (!pk.existing && typeof pk.file === 'string' && VIS_ART_FILE.test(pk.file) && pk.file.indexOf('..') < 0) bg = 'url("' + pk.file + '")';
    if (!bg) return null;
    return { key: key, item: it, pack: pk, packId: it.pack, bg: bg, file: pk.existing ? null : pk.file };
  }
  // 候補のキーの中で、まとめにある最初のもの
  function visArtPick(man, keys) {
    var list = Array.isArray(keys) ? keys : [keys];
    for (var i = 0; i < list.length; i++) { var a = visArtItem(man, list[i]); if (a) return a; }
    return null;
  }
  // 12-24 小さな札用：同じ絵の小さな写しのまとめ（packs の thumbOf が元のまとめの名前）があれば、そちらの位置に直したものを返す。
  //   位置は元のキーの位置を（写しの幅 ÷ 元の幅）倍する。写しがない・形がおかしいときは元のまま
  function visThumbOf(man, a) {
    if (!a || !man || !man.packs || !a.pack || a.pack.existing) return a;
    var ids = Object.keys(man.packs);
    for (var i = 0; i < ids.length; i++) {
      var tp = man.packs[ids[i]];
      if (!tp || tp.thumbOf !== a.packId || tp.existing || !(tp.w > 0) || !(tp.h > 0) || typeof tp.file !== 'string' || !VIS_ART_FILE.test(tp.file) || tp.file.indexOf('..') >= 0) continue;
      var sx = tp.w / a.pack.w, sy = tp.h / a.pack.h, it = a.item;
      if (!(sx > 0 && sx < 1) || Math.abs(sx - sy) > 0.01) continue;
      var ti = { pack: ids[i], x: Math.round(it.x * sx), y: Math.round(it.y * sy), w: Math.round(it.w * sx), h: Math.round(it.h * sy), no: it.no, name: it.name };
      if (!(ti.w > 0) || !(ti.h > 0) || ti.x + ti.w > tp.w || ti.y + ti.h > tp.h) continue;
      return { key: a.key, item: ti, pack: tp, packId: ids[i], bg: 'url("' + tp.file + '")', file: tp.file, thumb: true };
    }
    return a;
  }
  // 候補のキーの中で最初にある絵の、小さな写し（なければ元の絵）
  function visArtPickSmall(man, keys) { return visThumbOf(man, visArtPick(man, keys)); }
  // 箱（boxW×boxH）を絵で埋める（はみ出した分は切る）。fy は縦のどこを見せるか（0 上・0.5 中・1 下）。
  // 箱の大きさがわからないときは、箱が絵と同じ縦横比として割合で出す
  function visArtFit(a, boxW, boxH, fy) {
    if (!a) return null;
    var it = a.item, pk = a.pack, f = visNum(fy) ? Math.max(0, Math.min(1, fy)) : 0.5;
    var r = function (x) { return Math.round(x * 10) / 10; };
    if (boxW > 0 && boxH > 0) {
      var s = Math.max(boxW / it.w, boxH / it.h);
      return { size: r(pk.w * s) + 'px ' + r(pk.h * s) + 'px',
        pos: r((boxW - it.w * s) / 2 - it.x * s) + 'px ' + r((boxH - it.h * s) * f - it.y * s) + 'px' };
    }
    var px = pk.w === it.w ? 0 : it.x / (pk.w - it.w) * 100, py = pk.h === it.h ? 0 : it.y / (pk.h - it.h) * 100;
    return { size: r(pk.w / it.w * 100) + '% ' + r(pk.h / it.h * 100) + '%', pos: r(px) + '% ' + r(py) + '%' };
  }
  var VIS_SEX = function (s) { return s === 'female' ? 'f' : 'm'; };
  // 出来事（留守のあいだ・報告）の種類 → 挿絵のキーの候補
  var VIS_EVENT_KEYS = {
    birth: ['life:birth'], marriage: ['life:marriage'], adoption: ['life:adoption'], adopt: ['life:adoption'], divorce: ['life:divorce'],
    coming_of_age: ['life:coming_of_age'], near_death: ['life:near_death'], death: ['life:death_age'],
    hunt: ['ev:after_battle'], loot: ['ev:after_battle'], injury: ['life:near_death', 'ev:after_battle'], duel: ['ev:after_battle'],
    illness: ['ev:epidemic', 'evc:daily'], status_up: ['evc:growth'], skill_rank: ['evc:growth'], auto_choice: ['evc:daily'],
    master_request: ['ev:master'], master_accepted: ['ev:master'], master_ended: ['ev:master'], evolution: ['evc:growth'], rare_offer: ['evc:growth'],
    tower_floor: ['evc:growth'], tower_top: ['evc:growth'], guild_left: ['evc:social'], prof_rank_up: ['evc:work'], market_sold: ['evc:work'],
    trade_done: ['evc:work'], auction_won: ['evc:work'], reputation_up: ['evc:social'], raided: ['ev:after_battle'], raid_defended: ['ev:after_battle'],
    guard_fought: ['ev:after_battle'], tournament: ['ev:after_battle'], world_event: [], hunted: ['ev:after_battle']
  };
  function visEventKeys(e) {
    if (!e || typeof e !== 'object') return [];
    var t = String(e.type || ''), out = [];
    if (t === 'death' && /battle|戦/.test(String(e.cause || ''))) out.push('life:death_battle');
    if (t === 'next_life') out.push(e.mode === 'rebirth' ? 'life:rebirth' : 'life:inherit');
    var wid = e.worldEvent || e.eventId || (t === 'world_event' && e.id);
    if (typeof wid === 'string' && /^[a-z_]+$/.test(wid)) out.push('ev:' + wid);
    return out.concat(VIS_EVENT_KEYS[t] || ['evc:daily']);
  }
  // 良い知らせの中でも、ちょっとした祝いの飾りを出すもの
  var VIS_FLOURISH = ['skill_rank', 'prof_rank_up', 'evolution', 'tower_top', 'tournament', 'auction_won', 'reputation_up'];
  function visEventFlourish(type) { return VIS_FLOURISH.indexOf(type) >= 0; }
  // 戦いの結果 → 敵の絵（魔物の系統・大陸の主・勢力の兵）
  var VIS_FIG_FACTION = { knight: 'knight', bandit: 'bandit', thief: 'bandit', demon: 'demon', demonlord: 'demon' };
  function visFoeKeys(foe, kind) {
    if (kind === 'spar') return ['fig:knight'];
    if (!foe || typeof foe !== 'object') return [];
    if (foe.type === 'boss' && foe.continent) return ['boss:' + foe.continent + '_lord'].concat(foe.family ? ['mon:' + foe.family] : []);
    if (foe.type === 'soldier') return foe.faction && VIS_FIG_FACTION[foe.faction] ? ['fig:' + VIS_FIG_FACTION[foe.faction]] : [];
    return foe.family ? ['mon:' + foe.family] : [];
  }
  function visBattleKeys(kind, r) {
    if (!r) return [];
    return visFoeKeys(kind === 'boss' ? r.boss : r.foe, kind);
  }
  // 人物（ネームドNPC）の立ち絵
  function visNpcKey(slot) { return typeof slot === 'string' && /^[a-z]+_\d+$/.test(slot) ? 'npc:' + slot : null; }
  var VIS_RARE_AGE = { 1: 'young', 2: 'adult', 3: 'old' };
  // 進化：今の姿と、2つの道の1段目・2段目の絵（自分の性別）
  function visEvoArt(open, E) {
    var ev = open && open.evolution, ch = open && open.character;
    if (!ev || !ch) return null;
    var sx = VIS_SEX(ch.sex), f = ev.form || {}, now = [];
    if (f.kind === 'form' && typeof f.id === 'string') {
      var m = /^(.+)_(\d+)$/.exec(f.id);
      if (m) now.push('evo:' + m[1] + ':' + m[2] + ':' + sx);
    } else if (f.kind === 'rare') {
      var rid = f.rare || f.id, age = VIS_RARE_AGE[f.artTier] || artAgeStage(E, ch.race, ch.age);
      if (rid) now.push('rare:' + rid + ':' + sx + ':' + age);
    }
    var paths = (Array.isArray(ev.paths) ? ev.paths : []).filter(function (p) { return p && typeof p.id === 'string'; }).map(function (p) {
      var info = PATH_INFO[p.id] || {}, forms = Array.isArray(p.forms) && p.forms.length ? p.forms : (info.forms || []);
      return { id: p.id, name: p.name || info.name || p.id, tiers: [1, 2].map(function (t) {
        return { tier: t, key: 'evo:' + p.id + ':' + t + ':' + sx, name: typeof forms[t - 1] === 'string' ? forms[t - 1] : (forms[t - 1] && forms[t - 1].name) || (t + '段目') };
      }) };
    });
    var ro = ev.rareOffer && (ev.rareOffer.rare || ev.rareOffer.id);
    return { now: now, paths: paths, rare: ro ? ['rare:' + ro + ':' + sx + ':' + artAgeStage(E, ch.race, ch.age)] : [] };
  }
  // 上の演出の場所：ページごとの背景（bg）・絵（fig）と、その形（figure 立ち絵・vignette 挿絵・emblem 紋章）
  //   ctx = { lastHunt: [キー], npcSlot, npcName, npcFirst, guildId, factionId }
  function visStageScene(ui, open, ctx) {
    ctx = ctx || {};
    var cur = uiCurrent(ui), page = cur ? cur.page : null, ch = open && open.character, c = ch ? ch.continent : null;
    var S = function (bg, fig, shape, caption) { return { bg: bg || [], fig: fig || [], shape: fig && fig.length ? shape || 'figure' : null, caption: caption || null }; };
    if (!page) {
      if (ui.tab === 'act') return S(null, ['evc:growth'], 'vignette', '修行と依頼');
      if (ui.tab === 'battle') return S(null, ctx.lastHunt && ctx.lastHunt.length ? ctx.lastHunt : ['ev:after_battle'], ctx.lastHunt && ctx.lastHunt.length ? 'figure' : 'vignette', '戦い');
      if (ui.tab === 'fam') return S(null, ['life:marriage'], 'vignette', '家族');
      return S(null, null, null, null);
    }
    switch (page) {
      case 'train': return S(['bg:dojo_martial'], ['evc:growth'], 'vignette', '修行');
      case 'request': case 'starter': return S(null, ['evc:work'], 'vignette', '依頼');
      case 'tower': case 'towerWar': return S(c ? ['bg:tower_' + c] : null, null, null, '塔');
      case 'hunt': return S(null, ctx.lastHunt && ctx.lastHunt.length ? ctx.lastHunt : ['mon:beast'], 'figure', '狩り場');
      case 'boss': return S(null, c ? ['boss:' + c + '_lord'] : null, 'figure', '大陸の主');
      case 'spar': case 'guards': return S(['bg:dojo_martial'], ['fig:knight'], 'figure', '騎士団');
      case 'duel': case 'duelSettings': case 'duelHistory': case 'tournament': case 'tournamentResults': return S(['bg:duel'], null, null, page.indexOf('tournament') === 0 ? '闘技場' : '決闘場');
      case 'schools': case 'techniques': return S(['bg:dojo_martial', 'bg:dojo_magic'], null, null, '道場');
      case 'masters': return S(['bg:dojo_magic', 'bg:dojo_martial'], ['ev:master'], 'vignette', '師匠と弟子');
      case 'evolution': { var ea = visEvoArt(open); return S(null, ea ? ea.now : null, 'figure', '姿'); }
      case 'spouse': return S(null, ['life:marriage'], 'vignette', '配偶者');
      case 'kids': return S(null, ['life:birth'], 'vignette', '子ども');
      case 'board': return S(['bg:board'], null, null, '相手募集中');
      case 'npcs': return S(null, ['evc:social'], 'vignette', '街の人々');
      case 'npc': return S(null, null, null, ctx.npcName || null); // 立ち絵は下の人物の札に大きく出す
      case 'guilds': case 'guildGov': return S(['bg:guildhall'], ctx.guildId ? ['guild:' + ctx.guildId] : null, 'emblem', 'ギルドの館');
      case 'auctions': return S(['bg:auction', 'bg:guildhall'], null, null, '競りの会場');
      case 'market': case 'marketList': case 'trades': case 'craft': case 'shop': case 'gear': case 'item': return S(['bg:market'], null, null, '市場');
      case 'travel': return S(['bg:port', 'bg:travel'], null, null, '港と関所');
      case 'profs': return S(['bg:profession', 'bg:market'], null, null, '職業の組合');
      case 'chronicle': return S(['bg:chronicle'], null, null, '年代記');
      case 'tax': return S(['bg:tax', 'bg:market'], null, null, '税と物価');
      case 'worldMap': case 'worldGoal': return S(['bg:map_room'], null, null, '世界情勢');
      case 'factions': case 'wanted': return S(null, ctx.factionId ? ['faction:' + ctx.factionId] : ['faction:knight'], 'emblem', '勢力');
      case 'raid': case 'raidHistory': case 'seize': return S(null, ['fig:bandit'], 'figure', '襲撃');
      case 'war': case 'totalWar': return S(null, ['fig:demon', 'ev:monster_horde'], 'figure', '戦争');
      case 'records': case 'offline': return S(['bg:summary'], null, null, page === 'offline' ? '留守のあいだ' : '記録');
      case 'pending': return S(['bg:coming_of_age'], null, null, '保留中の選択');
      default: return S(null, null, null, null);
    }
  }
  // 画面の行き来の向き：前へ（fwd）・戻る（back）・タブを変えた（tab）・同じ（null）
  function visNavDir(prev, ui) {
    if (!prev || !ui) return null;
    if (prev.tab !== ui.tab) return 'tab';
    var a = prev.stack || [], b = ui.stack || [];
    var key = function (s) { return s.map(function (x) { return x.page + ':' + x.arg; }).join('/'); };
    if (key(a) === key(b)) return null;
    return b.length >= a.length ? 'fwd' : 'back';
  }
  // 数の動き：t（0〜1）のときの値（はじめ速く、だんだんゆっくり）
  function visTween(from, to, t) {
    if (!visNum(from) || !visNum(to)) return to;
    var u = Math.max(0, Math.min(1, visNum(t) ? t : 1)), e = 1 - Math.pow(1 - u, 3);
    return u >= 1 ? to : from + (to - from) * e;
  }
  // 途中の値の並び（steps 回。最後は必ず to）
  function visTweenSteps(from, to, steps) {
    var n = Math.max(1, Math.min(60, Math.round(steps) || 1)), out = [];
    for (var i = 1; i <= n; i++) out.push(visTween(from, to, i / n));
    return out;
  }
  // 増えた・減った分の札（＋1,234／−5万）。0 や数でないときは null
  function visDeltaText(d) {
    if (!visNum(d) || Math.abs(d) < 0.05) return null;
    var a = Math.abs(d), s = a >= 1e6 ? fmtShort(a) : (a < 10 && a !== Math.round(a) ? String(Math.round(a * 10) / 10) : fmtInt(Math.round(a)));
    return (d > 0 ? '+' : '−') + s;
  }
  // 階級が上がった・姿が変わった（前の返事と今の返事のキャラ）→ 'rank' / 'evolve' / null
  function visFlourishOf(prev, ch, prevForm, form) {
    if (!prev || !ch || prev.charId !== ch.charId) return null;
    var pf = prevForm && prevForm.id, nf = form && form.id;
    if (prevForm && nf && pf !== nf) return 'evolve';
    var rk = function (x) { return x && x.rank ? (visNum(x.rank.stage) ? x.rank.stage : (visNum(x.rank.id) ? x.rank.id : null)) : null; };
    var pr = rk(prev), nr = rk(ch);
    return pr !== null && nr !== null && nr > pr ? 'rank' : null;
  }

  /* ---- 世界地図（7つの大陸を内海のまわりに輪にして並べる） ---- */
  var VIS_MAP_ORDER = ['aldia', 'silvan', 'grant', 'zarga', 'valka', 'necroa', 'celest'];
  var VIS_MAP_COLORS = { light: '#efe6d2', water: '#4f9f9a', earth: '#8d6a45', wind: '#62985a', fire: '#b9473c', dark: '#6f4b8f', thunder: '#d2a93c' };
  var VIS_MAP_INK = { light: '#8a7a5a', water: '#1f4f4c', earth: '#4a3420', wind: '#2c4a28', fire: '#5a1c16', dark: '#2e1c40', thunder: '#6a5016' };
  var VIS_MAP_W = 360, VIS_MAP_H = 320;
  // 決まった形のなめらかな島（種で形が決まる。同じ種なら毎回同じ）
  function visBlobPath(cx, cy, r, seed, n) {
    var k = Math.max(5, Math.min(14, n || 9)), s = 0;
    String(seed || '').split('').forEach(function (ch) { s = (s * 31 + ch.charCodeAt(0)) % 2147483647; });
    var rnd = function () { s = (s * 48271 + 11) % 2147483647; return s / 2147483647; };
    var pts = [];
    for (var i = 0; i < k; i++) {
      var a = i / k * Math.PI * 2, rr = r * (0.78 + rnd() * 0.36);
      pts.push([cx + Math.cos(a) * rr * 1.12, cy + Math.sin(a) * rr * 0.9]);
    }
    var f = function (x) { return Math.round(x * 10) / 10; }, d = '';
    for (var j = 0; j < k; j++) {
      var p0 = pts[(j - 1 + k) % k], p1 = pts[j], p2 = pts[(j + 1) % k], p3 = pts[(j + 2) % k];
      if (j === 0) d += 'M' + f(p1[0]) + ' ' + f(p1[1]);
      d += 'C' + f(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + f(p1[1] + (p2[1] - p0[1]) / 6) + ' ' + f(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + f(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + f(p2[0]) + ' ' + f(p2[1]);
    }
    return d + 'Z';
  }
  // world_map の result（＋今の返事・塔の争いの result があれば塔の持ち主）→ 地図の並び
  function visMapLayout(res, open, towerRes, E, nowMs) {
    var list = res && Array.isArray(res.continents) ? res.continents.filter(function (c) { return c && typeof c.continent === 'string'; }) : [];
    var byId = {};
    list.forEach(function (c) { byId[c.continent] = c; });
    var mine = open && open.character ? open.character.continent : null, elems = E && E.CONTINENT_ELEMENT ? E.CONTINENT_ELEMENT : CONTINENT_ELEMENTS;
    var towers = towerRes && towerRes.towers && typeof towerRes.towers === 'object' ? towerRes.towers : null;
    var warOn = !!(res && res.war && (res.war.phase === 'active' || res.war.phase === 'pending')) || !!(open && open.war && (open.war.phase === 'active' || open.war.phase === 'pending'));
    var cx = VIS_MAP_W / 2, cy = VIS_MAP_H / 2 + 4, rx = 122, ry = 104;
    var order = VIS_MAP_ORDER.filter(function (id) { return byId[id] || !list.length; });
    list.forEach(function (c) { if (order.indexOf(c.continent) < 0) order.push(c.continent); });
    var conts = order.map(function (id, i) {
      var c = byId[id] || { continent: id }, a = -Math.PI / 2 + i / order.length * Math.PI * 2;
      var x = Math.round(cx + Math.cos(a) * rx), y = Math.round(cy + Math.sin(a) * ry), el = elems[id] || 'light';
      var lv = stageLevelOf(c.stageId, c.level), ev = c.event && typeof c.event === 'object' ? c.event : null;
      var t = towers && towers[id] ? towers[id] : null;
      var raid = !!(ev && /raid|horde/.test(String(ev.id || ''))) || !!(open && open.world && open.world[id] && /raid|horde/.test(String(open.world[id].id || '')));
      return { id: id, name: c.name || contName(E, id), element: el, elementName: ELEMENT_NAMES[el] || '', color: VIS_MAP_COLORS[el] || '#999', ink: VIS_MAP_INK[el] || '#333',
        x: x, y: y, r: 34, path: visBlobPath(x, y, 34, id, 9), labelY: y + 4,
        stageName: c.stageName || STAGE_NAMES3[c.stageId] || '—', level: lv, tone: stageTone(lv),
        eventText: ev ? (eventLine(ev, nowMs) || ev.name || '') : '目立った出来事なし', eventTone: ev ? (ev.good === true ? 'good' : (ev.good === false ? 'bad' : null)) : null,
        hasEvent: !!(ev && ev.name), raid: raid, war: warOn && (id === mine || !!(res && res.war && Array.isArray(res.war.continents) && res.war.continents.indexOf(id) >= 0)),
        towerText: t ? (t.holderName || (t.holder ? guildNameOf(t.holder) : 'なし')) : null, mine: id === mine };
    });
    return { w: VIS_MAP_W, h: VIS_MAP_H, sea: { cx: cx, cy: cy, rx: 70, ry: 56, path: visBlobPath(cx, cy, 64, 'sea', 11) }, continents: conts, mine: mine };
  }
  // 大陸の札（地図で押したとき）
  function visMapCard(c) {
    if (!c) return null;
    var lines = ['情勢 ' + c.stageName + (c.elementName ? '・' + c.elementName + 'の属性' : ''), c.eventText,
      '塔の持ち主 ' + (c.towerText === null ? '（塔の争いの画面で見られます）' : c.towerText)];
    var marks = [];
    if (c.war) marks.push({ cls: 'bad', text: '戦争' });
    if (c.raid) marks.push({ cls: 'bad', text: '襲来' });
    if (c.mine) marks.push({ cls: 'mine', text: '今いる大陸' });
    var actions = [];
    if (!c.mine) actions.push({ id: 'travel', label: 'ここへ旅する', page: 'travel' });
    if (c.mine) actions.push({ id: 'goal', label: 'この大陸の目標', page: 'worldGoal' });
    actions.push({ id: 'tower', label: '塔の争い', page: 'towerWar' });
    if (c.mine) actions.push({ id: 'climb', label: '塔に登る', page: 'tower' });
    return { title: c.name, tone: c.tone, lines: lines.filter(Boolean), marks: marks, actions: actions };
  }
  var VIS_API = { artItem: visArtItem, artPick: visArtPick, artPickSmall: visArtPickSmall, thumbOf: visThumbOf, artFit: visArtFit, eventKeys: visEventKeys, eventFlourish: visEventFlourish,
    foeKeys: visFoeKeys, battleKeys: visBattleKeys, npcKey: visNpcKey, evoArt: visEvoArt, stageScene: visStageScene, navDir: visNavDir,
    tween: visTween, tweenSteps: visTweenSteps, deltaText: visDeltaText, flourishOf: visFlourishOf, blobPath: visBlobPath,
    mapLayout: visMapLayout, mapCard: visMapCard, MAP_ORDER: VIS_MAP_ORDER, MAP_COLORS: VIS_MAP_COLORS };
  /* ===== 12-24 見た目の強化 ここまで ===== */
  /* ===== 12-24 飾りの絵（画面の飾り・新しい背景と挿絵・絵の地図）ここから =====
   * 飾りの小さなまとめ（art/packs/ui.js の globalThis.SeptinentUi）→ CSS の変数。app.js が最初の表示のあとに読んで :root に入れる。
   * 絵が読めないときは何も変えない（今までの見た目のまま）。DOM なし（テストあり：web/tests/deco.test.mjs）
   */
  var DECO_NAME = /^[a-z0-9_]+$/;
  function decoFileOk(f) { return typeof f === 'string' && VIS_ART_FILE.test(f) && f.indexOf('..') < 0; }
  // → { file, vars: { '--d-ui': 'url(...)', '--dk-<名前>-p': 位置, '--dk-<名前>-s': 大きさ, '--dk-<名前>-r': 縦横比 }, names, frames: { 名前: { file, v, url, cls } } } / null
  function decoVars(ui) {
    if (!ui || typeof ui !== 'object' || !ui.items || typeof ui.items !== 'object' || !(ui.w > 0) || !(ui.h > 0) || !decoFileOk(ui.file)) return null;
    var vars = { '--d-ui': 'url("' + ui.file + '")' }, names = [], pk = { w: ui.w, h: ui.h };
    Object.keys(ui.items).sort().forEach(function (k) {
      var m = /^ui:([a-z0-9_]+)$/.exec(k), it = ui.items[k];
      if (!m || !it || !visNum(it.x) || !visNum(it.y) || !(it.w > 0) || !(it.h > 0) || it.x < 0 || it.y < 0 || it.x + it.w > ui.w || it.y + it.h > ui.h) return;
      var f = visArtFit({ item: it, pack: pk }, 0, 0);
      vars['--dk-' + m[1] + '-s'] = f.size; vars['--dk-' + m[1] + '-p'] = f.pos; vars['--dk-' + m[1] + '-r'] = it.w + ' / ' + it.h;
      names.push(m[1]);
    });
    if (!names.length) return null;
    var frames = {}, fr = ui.frames && typeof ui.frames === 'object' ? ui.frames : {};
    Object.keys(fr).sort().forEach(function (n) {
      var f = fr[n];
      if (!DECO_NAME.test(n) || !f || !decoFileOk(f.file)) return;
      frames[n] = { file: f.file, v: '--df-' + n, url: 'url("' + f.file + '")', cls: 'deco-f-' + n };
    });
    // 12-24 画面の改善の絵：あとで読む飾り（ui.extra＝art/packs/ui_more.webp：判子・銀貨・章の扉・リボン）。
    //   位置は extra の絵の中、絵の道は --dk-<名前>-u（style.css は var(--dk-<名前>-u, var(--d-ui))）。名前は late にも入れる（app.js が絵を読めてからクラスを付ける）
    var late = null, ex = ui.extra;
    if (ex && typeof ex === 'object' && ex.items && typeof ex.items === 'object' && ex.w > 0 && ex.h > 0 && decoFileOk(ex.file)) {
      var epk = { w: ex.w, h: ex.h }, eurl = 'url("' + ex.file + '")', en = [];
      Object.keys(ex.items).sort().forEach(function (k) {
        var m = /^ui:([a-z0-9_]+)$/.exec(k), it = ex.items[k];
        if (!m || names.indexOf(m[1]) >= 0 || !it || !visNum(it.x) || !visNum(it.y) || !(it.w > 0) || !(it.h > 0) || it.x < 0 || it.y < 0 || it.x + it.w > ex.w || it.y + it.h > ex.h) return;
        var f = visArtFit({ item: it, pack: epk }, 0, 0);
        vars['--dk-' + m[1] + '-s'] = f.size; vars['--dk-' + m[1] + '-p'] = f.pos; vars['--dk-' + m[1] + '-r'] = it.w + ' / ' + it.h; vars['--dk-' + m[1] + '-u'] = eurl;
        names.push(m[1]); en.push(m[1]);
      });
      if (en.length) late = { file: ex.file, names: en };
    }
    var out = { file: ui.file, vars: vars, names: names, frames: frames };
    if (late) out.late = late;
    return out;
  }
  // 新しい挿絵（表の 364〜367：闘技大会・襲撃・取り立て／階級・進化）を報告の種類にあてる（なければ今までの絵）
  [['tournament', ['ev:tournament', 'ev:after_battle']], ['raided', ['ev:raid', 'ev:after_battle']], ['raid_defended', ['ev:raid', 'ev:after_battle']],
    ['guard_fought', ['ev:raid', 'ev:after_battle']], ['prof_rank_up', ['ev:rank_up', 'evc:work']], ['promotion', ['ev:rank_up', 'evc:social']],
    ['rank_up', ['ev:rank_up', 'evc:growth']], ['evolution', ['ev:evolution', 'evc:growth']], ['rare_offer', ['ev:evolution', 'evc:growth']]
  ].forEach(function (p) { VIS_EVENT_KEYS[p[0]] = p[1]; });
  // 狩り場の背景（場所ごと：町はずれ〜街道＝街道、中間＝森、奥地＝奥地）
  var DECO_HUNT_BG = { outskirts: 'bg:hunt_road', town: 'bg:hunt_road', road: 'bg:hunt_road', middle: 'bg:hunt_forest', deep: 'bg:hunt_deep' };
  function decoHuntBg(area) { return [Object.prototype.hasOwnProperty.call(DECO_HUNT_BG, area) ? DECO_HUNT_BG[area] : 'bg:hunt_road']; }
  // 上の演出の場所に新しい背景を足す（行動＝修行の場、戦い・狩り＝狩り場、家族＝家、戦争＝戦場）。ctx.huntArea は選んでいる狩り場
  function decoStageScene(ui, open, ctx) {
    if (!ui || typeof ui !== 'object') return { bg: [], fig: [], shape: null, caption: null };
    var sc = visStageScene(ui, open, ctx);
    ctx = ctx || {};
    var cur = uiCurrent(ui), page = cur ? cur.page : null, add = null;
    if (!page) {
      if (ui.tab === 'act') add = ['bg:training_field'];
      else if (ui.tab === 'battle') add = decoHuntBg(ctx.huntArea);
      else if (ui.tab === 'fam') add = ['bg:family_home'];
    } else if (page === 'hunt') add = decoHuntBg(ctx.huntArea);
    else if (page === 'train') add = ['bg:training_field'];
    else if (page === 'war' || page === 'totalWar') add = ['bg:war'];
    else if (page === 'spouse' || page === 'kids') add = ['bg:family_home'];
    if (add) sc.bg = add.concat(sc.bg.filter(function (k) { return add.indexOf(k) < 0; }));
    return sc;
  }
  // 絵の世界地図（表の 349）の大陸の場所（360×360。絵の色＝属性の順に輪になっている：光の白から時計回り）
  var DECO_MAP_ART = { w: 360, h: 360, sea: [181, 173],
    pos: { aldia: [117, 94], silvan: [203, 81], grant: [269, 132], zarga: [271, 219], valka: [206, 274], necroa: [116, 247], celest: [87, 165] } };
  // art が真なら、絵の地図に大陸の押せる所を合わせる（ほかは今まで通りの輪）
  function decoMapLayout(res, open, towerRes, E, nowMs, art) {
    var L = visMapLayout(res, open, towerRes, E, nowMs);
    if (!art) return L;
    var A = DECO_MAP_ART, dy = (A.h - L.h) / 2;
    L.w = A.w; L.h = A.h; L.art = true;
    L.sea = { cx: A.sea[0], cy: A.sea[1], rx: 70, ry: 56, path: visBlobPath(A.sea[0], A.sea[1], 60, 'sea', 11) };
    L.continents.forEach(function (c) {
      var p = Object.prototype.hasOwnProperty.call(A.pos, c.id) ? A.pos[c.id] : null;
      if (p) { c.x = p[0]; c.y = p[1]; } else c.y = Math.round(c.y + dy);
      c.path = visBlobPath(c.x, c.y, c.r, c.id, 9); c.labelY = c.y + 4;
    });
    return L;
  }
  VIS_API.decoVars = decoVars; VIS_API.stageScene = decoStageScene; VIS_API.mapLayout = decoMapLayout; VIS_API.huntBg = decoHuntBg; VIS_API.MAP_ART = DECO_MAP_ART;
  /* ===== 12-24 飾りの絵 ここまで ===== */
  /* ===== 12-24 段階④（称号・アルバム・年代記・ランキング）ここから =====
   * 値はすべてサーバーの返事（重い返事の stage4、title_list・title_equip・album_get・album_visibility・ranking_get・chronicle_list の result）。
   * 称号・順位・一番乗りの計算はサーバー。ここは見せ方だけ（proposals/stage4/screens-needed.md）。DOM なし（app.js の「12-24 段階④」が使う）
   * 帯の「戦力」はサーバーが character.power（＝stage4.strength）を返すので、combatPowerOf のまま（ここでは計算しない）
   */
  function s4Num(x) { return typeof x === 'number' && isFinite(x); }
  function hasStage4(open) { return !!open && !!open.stage4 && typeof open.stage4 === 'object'; }
  function s4Brief(open) { return hasStage4(open) ? open.stage4 : null; }
  // 称号を全角10文字で切る（半角は0.5文字、「…」も1文字）。サーバーの short があればそれを使う
  function s4CharW(c) { var x = c.codePointAt ? c.codePointAt(0) : c.charCodeAt(0); return x <= 0x7e || (x >= 0xff61 && x <= 0xff9f) ? 0.5 : 1; } // src/stage4/titles.js の charWidth と同じ
  function titleShort(name) {
    var s = typeof name === 'string' ? name : '', chars = Array.from ? Array.from(s) : s.split(''), w = 0;
    chars.forEach(function (c) { w += s4CharW(c); });
    if (w <= 10) return s;
    var out = '', ww = 0;
    for (var i = 0; i < chars.length; i++) { var cw = s4CharW(chars[i]); if (ww + cw > 9) break; out += chars[i]; ww += cw; }
    return out + '…';
  }
  function titleShortOf(t) { return t ? (typeof t.short === 'string' && t.short ? t.short : titleShort(t.name)) : ''; }
  // 名前の横の形：「称号 名前#番号」
  function titleDisplay(short, display) { return short ? short + ' ' + (display || '') : (display || ''); }
  var TITLE_KIND_NAMES = { first: '一番乗り', position: '立場', condition: '条件' };
  var TITLE_KIND_ORDER = ['first', 'position', 'condition'];
  var TITLE_CATEGORY_NAMES = { tower: '塔', skill: '技能', profession: '職業', faction: '勢力', school: '流派', evolution: '進化', family: '家族',
    life: '暮らし', tournament: '大会', duel: '決闘', world: '世界の目標', rank: 'ランク', silver: '銀貨' };
  var TITLE_RARITY_NAMES = { common: 'ふつう', uncommon: 'やや珍しい', rare: '珍しい', epic: 'とても珍しい', legendary: '伝説' };
  var TITLE_BLOCK_TEXT = { demon_secret: '魔王軍の正体が知られるまで（または抜けるまで）付けられません', position_lost: 'その立場を失ったので付けられません' };
  var TITLE_NOTES = ['付けた称号は、名前の横に出ます（ランキング・家系図・自分の帯）', '立場の称号（ランキングの順位・塔の持ち主・王者など）は、その立場を失うと外れます',
    '長い称号は、名前の横では全角10文字で切ります'];
  function s4EffectText(eff) {
    if (!eff || typeof eff !== 'object') return '';
    var out = [];
    if (s4Num(eff.shopDiscount) && eff.shopDiscount > 0) out.push('店で' + Math.round(eff.shopDiscount * 100) + '%引き');
    if (s4Num(eff.affinityMult) && eff.affinityMult > 1) out.push('好感度の上がり+' + Math.round((eff.affinityMult - 1) * 100) + '%');
    return out.join('・');
  }
  function lifeNumberText(n) { return s4Num(n) ? '第' + n + 'の人生' : ''; }
  // ホームの「称号」の行の値・表紙の札
  function titleRowValue(open) {
    var b = s4Brief(open);
    if (!b) return null;
    if (b.equippedTitle) return titleShortOf(b.equippedTitle);
    return s4Num(b.titleCount) && b.titleCount > 0 ? b.titleCount + '個（つけていない）' : 'まだない';
  }
  function titlePill(open) {
    var b = s4Brief(open);
    return b && b.equippedTitle ? titleShortOf(b.equippedTitle) : null;
  }
  // 称号の一覧（title_list の result）
  function titlesView(res, open) {
    if (!res || typeof res !== 'object') return null;
    var owned = Array.isArray(res.owned) ? res.owned.filter(function (t) { return t && typeof t.id === 'string'; }) : [];
    var locked = Array.isArray(res.locked) ? res.locked.filter(function (t) { return t && typeof t.id === 'string'; }) : [];
    var disp = open && open.player ? open.player.display : '';
    var eq = owned.filter(function (t) { return t.id === res.equipped || t.equipped === true; })[0] || null;
    var rowOf = function (t) {
      var eff = s4EffectText(t.effect), subs = [lifeNumberText(t.lifeNumber), eff].filter(Boolean);
      if (t.kind === 'position') subs.push('失うと外れる');
      return { id: t.id, kind: t.kind, name: t.name || '—', short: titleShortOf(t), sub: subs.join('・'), effText: eff, equipped: !!eq && eq.id === t.id,
        blocked: t.blocked || null, blockedText: t.blocked ? (TITLE_BLOCK_TEXT[t.blocked] || '今は付けられません') : null };
    };
    var groups = TITLE_KIND_ORDER.map(function (k) {
      var list = owned.filter(function (t) { return t.kind === k; }).sort(function (a, b) { return (s4Num(b.atMs) ? b.atMs : 0) - (s4Num(a.atMs) ? a.atMs : 0); });
      return { kind: k, head: TITLE_KIND_NAMES[k] + '（' + list.length + '）', rows: list.map(rowOf) };
    }).filter(function (g) { return g.rows.length; });
    var other = owned.filter(function (t) { return TITLE_KIND_ORDER.indexOf(t.kind) < 0; });
    if (other.length) groups.push({ kind: 'other', head: 'そのほか（' + other.length + '）', rows: other.map(rowOf) });
    return { equipped: eq ? { id: eq.id, name: eq.name, short: titleShortOf(eq), sample: titleDisplay(titleShortOf(eq), disp) } : null,
      sample: titleDisplay(eq ? titleShortOf(eq) : '', disp), ownedCount: owned.length, groups: groups,
      locked: locked.map(function (t) {
        return { id: t.id, name: t.name || '？？？', cond: t.cond || '', categoryName: TITLE_CATEGORY_NAMES[t.category] || '', rarityName: TITLE_RARITY_NAMES[t.rarity] || '',
          effText: s4EffectText(t.effect), secret: t.name === '？？？' };
      }),
      effectsText: s4EffectText(res.effects), empty: !owned.length,
      emptyText: 'まだ称号がありません。塔の25階・職業の昇格などで手に入ります', notes: TITLE_NOTES.slice() };
  }
  function findTitle(res, id) {
    var owned = res && Array.isArray(res.owned) ? res.owned : [];
    return owned.filter(function (t) { return t && t.id === id; })[0] || null;
  }
  // 1つの称号の説明と決定ボタン
  function titleInfoView(res, id, open) {
    var t = findTitle(res, id);
    if (!t) return null;
    var eqId = res.equipped || null, on = eqId === t.id || t.equipped === true, disp = open && open.player ? open.player.display : '';
    var lines = [TITLE_KIND_NAMES[t.kind] ? TITLE_KIND_NAMES[t.kind] + 'の称号' + (TITLE_CATEGORY_NAMES[t.category] ? '（' + TITLE_CATEGORY_NAMES[t.category] + '）' : '') : null,
      s4Num(t.atMs) || lifeNumberText(t.lifeNumber) ? (s4Num(t.atMs) ? dateTimeText(t.atMs, 540) + 'に' : '') + (lifeNumberText(t.lifeNumber) ? lifeNumberText(t.lifeNumber) + 'で' : '') + '手に入れた' : null,
      s4EffectText(t.effect) ? '付けている間：' + s4EffectText(t.effect) : '暮らしの効果はありません',
      t.kind === 'position' ? 'その立場を失うと外れます' : null,
      t.name && titleShortOf(t) && titleShortOf(t) !== t.name ? '名前の横では「' + titleShortOf(t) + '」と出ます' : null];
    var blocked = !on && t.blocked ? (TITLE_BLOCK_TEXT[t.blocked] || '今は付けられません') : null;
    return { id: t.id, name: t.name, kind: t.kind, sample: titleDisplay(titleShortOf(t), disp), lines: lines.filter(Boolean), equipped: on,
      buttonLabel: on ? '外す' : 'この称号をつける', canPress: !blocked, blockedText: blocked, params: { titleId: on ? null : t.id } };
  }
  function titleEquipParams(id, equipped) { return { titleId: equipped ? null : (id || null) }; }
  function titleEquipDoneText(r, wasOn) {
    if (r && r.equipped && r.name) return '称号「' + r.name + '」をつけました';
    return wasOn ? '称号を外しました' : '称号をつけました';
  }
  // title_equip の返事を手元の写しに入れる（title_list の result・重い返事の stage4）
  function applyTitleEquip(res, brief, r) {
    var eq = r && typeof r.equipped === 'string' ? r.equipped : null;
    var nres = res ? JSON.parse(JSON.stringify(res)) : null;
    if (nres) { nres.equipped = eq; (nres.owned || []).forEach(function (t) { if (t) t.equipped = t.id === eq; }); }
    var t = nres ? findTitle(nres, eq) : null, nb = brief ? JSON.parse(JSON.stringify(brief)) : null;
    if (nb) nb.equippedTitle = eq ? { id: eq, name: (r && r.name) || (t && t.name) || '', short: t ? titleShortOf(t) : titleShort((r && r.name) || '') } : null;
    return { res: nres, brief: nb };
  }
  // 画面ごとのエラーの文（画面の表 → 日本語の文 → いつもの文）
  var S4_ERRORS = {
    common: { not_available: 'この機能はまだ使えません', bad_args: '選び方が正しくありません', retry: '読み込めませんでした。もう一度押してください' },
    title: { demon_secret: TITLE_BLOCK_TEXT.demon_secret, not_owned: 'その称号は持っていません', position_lost: TITLE_BLOCK_TEXT.position_lost,
      unknown_title: 'その称号はありません', no_titles: 'まだ称号がありません', cannot_equip: 'その称号は今は付けられません' },
    album: { not_owner: '自分のアルバムだけ変えられます', bad_visibility: '公開の選び方が正しくありません', not_found: 'アルバムが見つかりません',
      blocked: 'この人のアルバムは見られません' },
    chronicle: {},
    ranking: { bad_args: 'その部門か範囲はありません' }
  };
  function s4ErrorMessage(area, code, message, status) {
    var t = S4_ERRORS[area] || {};
    if (code === 'not_available') return S4_ERRORS.common.not_available;
    if (code && t[code]) return t[code];
    if (code && S4_ERRORS.common[code]) return S4_ERRORS.common[code];
    if (hasJa(message) && (!status || status < 500)) return String(message).replace(/。$/, '');
    return apiErrorMessage2(code, message, status);
  }

  /* ---- アルバム ---- */
  var ALBUM_VIS = [{ id: 'public', label: '公開' }, { id: 'friends', label: 'フレンドだけ' }, { id: 'private', label: '非公開' }];
  var ALBUM_VIS_NAMES = { public: '公開', friends: 'フレンドだけ', private: '非公開' };
  var ALBUM_BIG = ['born', 'marriage', 'first', 'death', 'next_life'];
  var ALBUM_NOTES = ['大きな出来事だけを残します（1つの人生で50件まで。誕生・結婚・一番乗り・死は必ず残ります）', '公開の設定は人生ごとです。はじめは非公開です',
    '一番乗りは、公開の設定にかかわらず年代記に載ります'];
  // 挿絵のキー（W.vis.eventKeys の出来事の種類にあてる）
  var ALBUM_EVENT_TYPE = { born: 'birth', child_birth: 'birth', marriage: 'marriage', adoption: 'adoption', divorce: 'divorce', coming_of_age: 'coming_of_age',
    evolution: 'evolution', rare_race: 'rare_offer', school_rank: 'skill_rank', skill_rank: 'skill_rank', profession_rank: 'prof_rank_up', faction_rank: 'reputation_up',
    status_up: 'status_up', tower_floor: 'tower_floor', tower_top: 'tower_top', tournament_place: 'tournament', title: 'status_up', first: 'tower_top', death: 'death' };
  function albumVisEvent(e) {
    if (!e || typeof e.kind !== 'string') return null;
    if (e.kind === 'next_life') return { type: 'next_life', mode: /転生/.test(String(e.text || '')) ? 'rebirth' : 'inherit' };
    return { type: ALBUM_EVENT_TYPE[e.kind] || 'auto_choice' };
  }
  // 出来事の「塔暦◯年・◯歳」（塔暦は時刻と今の calendar から。年代記と同じ数え方 ⚠ 返事の year は使わない）
  function albumWhen(e, calendar) {
    var y = s4Num(e.atMs) ? chronicleYear(e.atMs, calendar) : null;
    return [y === null ? (s4Num(e.atMs) ? dateTimeText(e.atMs, 540) : '') : yearText(y), s4Num(e.age) ? Math.floor(e.age) + '歳' : ''].filter(Boolean).join('・');
  }
  // 1つの人生（album_get の result か、家系の lives の1つ）
  function albumLifeView(res, calendar, myDisplay) {
    if (!res || typeof res !== 'object') return null;
    var life = res.life && typeof res.life === 'object' ? res.life : null;
    var visible = res.visible !== false && !!life;
    var owner = res.ownerDisplay || null;
    var mine = !!owner && !!myDisplay && owner === myDisplay && res.ownerKind !== 'npc';
    if (!visible) return { visible: false, mine: mine, owner: owner, items: [], emptyText: 'このアルバムは見られません（非公開か、まだ記録がありません）' };
    var entries = (Array.isArray(res.entries) ? res.entries : []).filter(function (e) { return e && e.text; }).slice()
      .sort(function (a, b) { return (s4Num(a.atMs) ? a.atMs : 0) - (s4Num(b.atMs) ? b.atMs : 0) || (a.n || 0) - (b.n || 0); });
    var vis = ALBUM_VIS_NAMES[life.visibility] ? life.visibility : 'private';
    return { visible: true, mine: mine, owner: owner, name: life.name || owner || '—', lifeText: lifeNumberText(life.lifeNumber), lifeNumber: life.lifeNumber,
      charId: life.charId || null, visibility: vis, visName: ALBUM_VIS_NAMES[vis],
      items: entries.map(function (e) { return { n: e.n, kind: e.kind, label: e.label || '', when: albumWhen(e, calendar), text: String(e.text), big: ALBUM_BIG.indexOf(e.kind) >= 0, vis: albumVisEvent(e) }; }),
      droppedText: s4Num(life.dropped) && life.dropped > 0 ? 'ほかに' + life.dropped + '件の小さな出来事' : null,
      emptyText: 'まだ大きな出来事はありません' };
  }
  // 家系ごと（album_get { lineageId } の result）
  function albumLineageView(res, myDisplay) {
    if (!res || typeof res !== 'object' || !Array.isArray(res.lives)) return null;
    var lives = res.lives.filter(function (x) { return x && x.life; }).map(function (x, i) {
      var n = Array.isArray(x.entries) ? x.entries.length : 0;
      return { idx: i, name: x.life.name || x.ownerDisplay || '—', owner: x.ownerDisplay || (x.ownerKind === 'npc' ? '街の人' : ''), lifeText: lifeNumberText(x.life.lifeNumber),
        sub: [x.ownerDisplay || null, lifeNumberText(x.life.lifeNumber), n + '件', ALBUM_VIS_NAMES[x.life.visibility] || null].filter(Boolean).join('・'),
        mine: !!myDisplay && x.ownerDisplay === myDisplay, gen: i + 1 };
    });
    return { lineageId: res.lineageId || null, lives: lives, hiddenText: s4Num(res.hidden) && res.hidden > 0 ? '非公開の人生が' + res.hidden + 'つ' : null,
      emptyText: '見られる人生はまだありません' };
  }
  function albumVisParams(charId, visibility, lifeNumber) {
    if (ALBUM_VIS_NAMES[visibility] === undefined) return null;
    var p = { visibility: visibility };
    if (typeof charId === 'string' && charId) p.charId = charId; else if (s4Num(lifeNumber)) p.lifeNumber = lifeNumber;
    return p;
  }
  function albumVisDoneText(r) { return r && ALBUM_VIS_NAMES[r.visibility] ? 'アルバムを「' + ALBUM_VIS_NAMES[r.visibility] + '」にしました' : 'アルバムの公開を変えました'; }
  function familyRowValue(open) { var b = s4Brief(open); return b ? (b.lineageId ? '家系と人生' : '今の人生') : null; }

  /* ---- 年代記（段階④：時刻の順・beforeMs で前を読む） ---- */
  var CHRON_FILTERS = [{ id: 'all', label: 'すべて' }, { id: 'first', label: '一番乗り' }, { id: 'ranking', label: 'ランキング' }];
  var CHRON_KIND_CLS = { first: 'chron-first', ranking: 'chron-rank' };
  // 段階④の返事か（firsts か hasMore がある）
  function isChronicle4(res) { return !!res && (Array.isArray(res.firsts) || typeof res.hasMore === 'boolean'); }
  // 前の分を読む引数：beforeMs（段階④のサーバー。いちばん古い行の時刻＋1。同じ時刻の行を落とさないため、2回目は時刻ちょうど）と
  //   before（段階③だけのサーバーの通し番号。段階④のサーバーは見ない）。どちらも送る
  function chroniclePageParams(list, tie) {
    var ms = null, n = null;
    (list || []).forEach(function (e) {
      if (!e) return;
      if (s4Num(e.atMs) && (ms === null || e.atMs < ms)) ms = e.atMs;
      if (s4Num(e.n) && (n === null || e.n < n)) n = e.n;
    });
    var p = {};
    if (ms !== null) p.beforeMs = Math.floor(ms) + (tie ? 0 : 1);
    if (n !== null && n < 1e12) p.before = n; // 段階④の行の通し番号（1兆から）は段階③のサーバーにない
    return p;
  }
  // 前の分を読んだあと：{ list, added, done（もう前がない）, retryTie（同じ時刻の行しか来なかった：時刻ちょうどで読み直す） }
  function chronicleAfterPage(prev, res, tie) {
    var add = res && Array.isArray(res.entries) ? res.entries : [], before = (prev || []).length;
    var list = mergeChronicle(prev, add), added = list.length - before;
    var more = res && typeof res.hasMore === 'boolean' ? res.hasMore : null;
    if (added > 0) return { list: list, added: added, done: more === false, retryTie: false };
    if (more === true && !tie) return { list: list, added: 0, done: false, retryTie: true };
    return { list: list, added: 0, done: true, retryTie: false };
  }
  function chronicle4View(entries, calendar, filter, E) {
    var f = CHRON_FILTERS.filter(function (x) { return x.id === filter; })[0] ? filter : 'all';
    var list = (entries || []).filter(function (e) { return e && e.text; });
    var counts = { all: list.length, first: 0, ranking: 0 };
    list.forEach(function (e) { if (counts[e.kind] !== undefined && e.kind !== 'all') counts[e.kind]++; });
    var shown = list.filter(function (e) { return f === 'all' || e.kind === f; });
    return { filter: f, filters: CHRON_FILTERS.map(function (x) { return { id: x.id, label: x.label + (x.id === 'all' ? '' : '（' + counts[x.id] + '）'), on: x.id === f }; }),
      items: shown.map(function (e) {
        var y = s4Num(e.atMs) ? chronicleYear(e.atMs, calendar) : null;
        return { n: e.n, kind: e.kind || null, cls: CHRON_KIND_CLS[e.kind] || null, when: [y === null ? dateTimeText(e.atMs, 540) : yearText(y), e.continent ? contName(E, e.continent) : null].filter(Boolean).join('・'),
          text: String(e.text), mine: e.mineHidden === true, mineText: e.mineHidden === true ? 'あなただけが知っている記録' : null };
      }),
      emptyText: f === 'all' ? 'まだ年代記に記されたことはありません' : 'この中には、読み込んだ分の中で当てはまる記録がありません' };
  }
  var FIRST_KIND_NAMES = { tower: '塔', evolution: '進化', rare: '希少種族', rare_race: '希少種族', skill: '技能', legend: '伝説', profession: '職業', faction: '勢力', demon_king: '魔王', king: '魔王' };
  // 一番乗りの一覧（chronicle_list の firsts）
  function firstsView(firsts, calendar) {
    if (!Array.isArray(firsts)) return null;
    var rows = firsts.filter(function (f) { return f && f.name; }).map(function (f) {
      var h = f.holder, who = !h ? 'まだだれも' : (h.kind === 'hidden' ? '？？？' : (h.name || '—'));
      var y = s4Num(f.gameYear) ? yearText(f.gameYear) : (s4Num(f.recordedMs) ? dateTimeText(f.recordedMs, 540) : '');
      return { key: f.key, name: f.name, kindName: FIRST_KIND_NAMES[f.kind] || '', holderText: who, taken: !!h, when: h ? y : '', hidden: !!h && h.kind === 'hidden' };
    });
    var taken = rows.filter(function (r) { return r.taken; }).length;
    return { rows: rows, takenText: '記録された一番乗り ' + taken + (rows.length > taken ? ' / ' + rows.length : ''),
      openListed: rows.length > taken, emptyText: 'まだ一番乗りの記録はありません',
      notes: ['一番乗りは世界で1人だけ。最初に届いた人の名前が年代記に残ります', '魔王軍の一番乗りは、正体が知られるまで「？？？」です'] };
  }

  /* ---- ランキング ---- */
  // 期間（現実2週間。区切りは塔の争いと同じ 2026-12-27 22:00 日本時間から。src/stage4/lineage.js の TUNING と同じ。テストで照らす）
  var S4_PERIOD = { anchorMs: Date.UTC(2026, 11, 27, 13, 0, 0), lengthMs: 14 * 24 * 3600 * 1000 };
  function periodIdOf(ms) { return Math.floor((ms - S4_PERIOD.anchorMs) / S4_PERIOD.lengthMs); }
  function periodEndMs(id) { return S4_PERIOD.anchorMs + (id + 1) * S4_PERIOD.lengthMs; }
  var RANK_CATEGORIES = [
    { id: 'merit', name: '功績', personal: true, unit: '期間の中で得た功績' }, { id: 'silver', name: '銀貨', personal: true, unit: '今の所持金' },
    { id: 'strength', name: '強さ', personal: true, unit: '装備・技・進化まで入れた強さ（帯の戦力と同じ数）' }, { id: 'lineage', name: '家系', personal: false, unit: '家系のキャラが期間の中で得た功績の合計' },
    { id: 'guild_assets', name: 'ギルド資産', personal: false, unit: 'ギルド資産' }, { id: 'guild_tower', name: '塔の保持', personal: false, unit: '期間の中で塔を持っていた日数' }];
  var RANK_RACES = ['human', 'elf', 'dwarf', 'beast', 'dragon', 'demon', 'winged'];
  var RANK_NOTES = ['順位は2週間ごと（日本時間の日曜22時ごろ）に締めて決めます。今の期間の途中の順位はありません', '眠っている人・亡くなった人・値が0の人は並びません',
    '上位の人には、その期間の立場の称号が付きます（強さの部門の称号はプレイヤーだけ）'];
  function rankCategory(id) { return RANK_CATEGORIES.filter(function (c) { return c.id === id; })[0] || null; }
  function rankScopes(category, E) {
    var c = rankCategory(category), out = [{ id: 'all', label: '全体', group: 'all' }];
    if (!c || !c.personal) return out;
    var conts = E && Array.isArray(E.CONTINENTS) ? E.CONTINENTS.map(function (x) { return x.id; }) : VIS_MAP_ORDER;
    conts.forEach(function (id) { out.push({ id: id, label: contName(E, id), group: 'continent' }); });
    RANK_RACES.forEach(function (id) { var r = E && typeof E.getRace === 'function' ? E.getRace(id) : null; out.push({ id: id, label: r ? r.name : id, group: 'race' }); });
    return out;
  }
  function rankScopeName(category, scope, E) { var s = rankScopes(category, E).filter(function (x) { return x.id === scope; })[0]; return s ? s.label : '全体'; }
  function rankingParams(category, scope, periodId) {
    var c = rankCategory(category) || rankCategory('merit');
    var sc = c.personal && typeof scope === 'string' && /^[a-z_]{1,32}$/.test(scope) ? scope : 'all';
    var p = { category: c.id, scope: sc };
    if (s4Num(periodId) && periodId >= 0) p.periodId = Math.floor(periodId);
    return p;
  }
  function rankValueText(category, v, E) {
    if (!s4Num(v)) return '—';
    if (category === 'merit' || category === 'lineage') return num1(v);
    if (category === 'silver' || category === 'guild_assets') return fmtShort(v);
    if (category === 'strength') return fmtShort(Math.round(dPower(E, v))); // 帯の戦力と同じ物差し（combatPowerOf と同じ）
    if (category === 'guild_tower') return num1(v) + '日';
    return fmtShort(v);
  }
  function rankValueFull(category, v, E) {
    if (!s4Num(v)) return '';
    if (category === 'silver' || category === 'guild_assets') return '銀貨' + fmtInt(v);
    if (category === 'strength') return '強さ' + fmtInt(Math.round(dPower(E, v)));
    return rankValueText(category, v, E);
  }
  function periodName(id) { return s4Num(id) && id >= 0 ? '第' + (id + 1) + '期' : ''; }
  // ranking_get の result → 一覧
  function rankingView(res, E, nowMs, myDisplay, scopeIn) {
    if (!res || typeof res !== 'object') return null;
    var cat = rankCategory(res.category) ? res.category : 'merit', c = rankCategory(cat), scope = typeof res.scope === 'string' ? res.scope : (scopeIn || 'all');
    var asked = s4Num(res.periodId) ? res.periodId : (s4Num(res.requestedPeriodId) ? res.requestedPeriodId : null);
    var nowP = s4Num(nowMs) ? periodIdOf(nowMs) : null;
    var rows = (Array.isArray(res.rows) ? res.rows : []).filter(function (r) { return r && s4Num(r.place); }).map(function (r) {
      var mine = r.kind === 'player' && !!myDisplay && r.name === myDisplay;
      return { place: r.place, placeText: r.place + '位', name: r.name || '—', kind: r.kind === 'npc' ? 'npc' : 'player', npcId: r.npcId || null,
        titleText: r.title || null, value: r.value, valueText: rankValueText(cat, r.value, E), valueFull: rankValueFull(cat, r.value, E), mine: mine, top: r.place <= 3 };
    });
    var me = res.me && s4Num(res.me.place) ? res.me : null;
    var meShown = !!me && rows.some(function (r) { return r.mine; });
    var closed = s4Num(res.closedMs) ? res.closedMs : (asked !== null && asked >= 0 ? periodEndMs(asked) : null);
    var title = (periodName(asked) ? periodName(asked) + '・' : '') + (res.categoryName || c.name) + '・' + rankScopeName(cat, scope, E);
    var nextClose = nowP === null ? null : (nowP < 0 ? periodEndMs(0) : periodEndMs(nowP));
    var empty = !rows.length;
    var emptyText = empty ? (asked === null || asked < 0 ? '最初の集計は' + dateTimeText(periodEndMs(0), 540) + 'です' : (periodName(asked) + 'の集計はありません')) : null;
    return { category: cat, categoryName: res.categoryName || c.name, scope: scope, periodId: asked, title: title, unitText: c.unit,
      closedText: closed !== null && asked !== null && asked >= 0 ? periodName(asked) + '（' + dateTimeText(closed, 540) + 'に締めた）' : null,
      nextText: nextClose !== null ? '今の期間は' + dateTimeText(nextClose, 540) + 'に締めます' : null,
      countText: s4Num(res.count) && res.count > rows.length ? fmtInt(res.count) + '人のうち上位' + rows.length + '人' : (s4Num(res.count) ? fmtInt(res.count) + (c.personal ? '人' : '') : null),
      rows: rows, meText: me && !meShown ? 'あなたは' + fmtInt(me.place) + '位（' + rankValueText(cat, me.value, E) + '）' : null, mineIn: meShown,
      prev: asked !== null && asked > 0 ? asked - 1 : null, next: asked !== null && nowP !== null && asked + 1 < nowP ? asked + 1 : null,
      empty: empty, emptyText: emptyText, notes: RANK_NOTES.slice() };
  }
  function rankingRowValue(open) { return hasStage4(open) ? '6つの部門' : null; }

  /* ---- ページ・上の演出・not_available ---- */
  PAGES.titles = { tab: 'home', title: '称号' };
  PAGES.titleInfo = { tab: 'home', title: '称号' };
  PAGES.album = { tab: 'fam', title: 'アルバム' };
  PAGES.albumLife = { tab: 'fam', title: 'アルバム' };
  PAGES.albumView = { tab: 'more', title: 'アルバム' };
  PAGES.firsts = { tab: 'home', title: '一番乗りの一覧' };
  PAGES.rankings = { tab: 'more', title: 'ランキング' };
  PAGES.rankingBoard = { tab: 'more', title: 'ランキング' };
  var S4_PAGE_IDS = ['titles', 'titleInfo', 'album', 'albumLife', 'albumView', 'firsts', 'rankings', 'rankingBoard'];
  S4_PAGE_IDS.forEach(function (p) { if (S3_PAGE_IDS.indexOf(p) < 0) S3_PAGE_IDS.push(p); }); // not_available のときボタンを消す（段階③と同じしくみ）
  S3_STAGE_LABELS.titles = S3_STAGE_LABELS.titleInfo = '称号の場面が入る場所';
  S3_STAGE_LABELS.album = S3_STAGE_LABELS.albumLife = S3_STAGE_LABELS.albumView = 'アルバムの場面が入る場所';
  S3_STAGE_LABELS.firsts = '年代記の場面が入る場所';
  S3_STAGE_LABELS.rankings = S3_STAGE_LABELS.rankingBoard = '掲示板の場面が入る場所';
  var S4_SCENES = { titles: [['bg:title', 'bg:summary'], '称号'], titleInfo: [['bg:title', 'bg:summary'], '称号'], album: [['bg:family_tree', 'bg:summary'], 'アルバム'],
    albumLife: [['bg:family_tree', 'bg:summary'], 'アルバム'], albumView: [['bg:family_tree', 'bg:summary'], 'アルバム'], firsts: [['bg:chronicle', 'bg:summary'], '一番乗り'],
    rankings: [['bg:board'], 'ランキング'], rankingBoard: [['bg:board'], 'ランキング'] };
  var visSceneBase4 = VIS_API.stageScene;
  VIS_API.stageScene = function (ui, open, ctx) {
    var cur = uiCurrent(ui), sc = cur ? S4_SCENES[cur.page] : null;
    if (sc) return { bg: sc[0].slice(), fig: [], shape: null, caption: sc[1] };
    return visSceneBase4(ui, open, ctx);
  };
  // 知らせ（open の report.events の first・title）：良い知らせの印・挿絵・祝いの飾り・文のないときの文
  ['first', 'title'].forEach(function (t) { if (EVENT_TONES.good.indexOf(t) < 0) EVENT_TONES.good.push(t); });
  if (!VIS_EVENT_KEYS.first) VIS_EVENT_KEYS.first = ['evc:growth'];
  if (!VIS_EVENT_KEYS.title) VIS_EVENT_KEYS.title = ['evc:growth'];
  if (VIS_FLOURISH.indexOf('first') < 0) VIS_FLOURISH.push('first');
  if (!EVENT_FALLBACK.first) EVENT_FALLBACK.first = '世界で最初に届いた（一番乗り）。';
  if (!EVENT_FALLBACK.title) EVENT_FALLBACK.title = '称号を得た。';
  var S4_API = { hasStage4: hasStage4, brief: s4Brief, titleShort: titleShort, titleShortOf: titleShortOf, titleDisplay: titleDisplay, effectText: s4EffectText,
    titleRowValue: titleRowValue, titlePill: titlePill, titlesView: titlesView, findTitle: findTitle, titleInfoView: titleInfoView, titleEquipParams: titleEquipParams,
    titleEquipDoneText: titleEquipDoneText, applyTitleEquip: applyTitleEquip, S4_ERRORS: S4_ERRORS, errorMessage: s4ErrorMessage,
    ALBUM_VIS: ALBUM_VIS, ALBUM_NOTES: ALBUM_NOTES, albumVisEvent: albumVisEvent, albumWhen: albumWhen, albumLifeView: albumLifeView, albumLineageView: albumLineageView,
    albumVisParams: albumVisParams, albumVisDoneText: albumVisDoneText, familyRowValue: familyRowValue,
    CHRON_FILTERS: CHRON_FILTERS, isChronicle4: isChronicle4, chroniclePageParams: chroniclePageParams, chronicleAfterPage: chronicleAfterPage, chronicle4View: chronicle4View,
    firstsView: firstsView, PERIOD: S4_PERIOD, periodIdOf: periodIdOf, periodEndMs: periodEndMs, RANK_CATEGORIES: RANK_CATEGORIES, rankCategory: rankCategory,
    rankScopes: rankScopes, rankScopeName: rankScopeName, rankingParams: rankingParams, rankValueText: rankValueText, rankingView: rankingView, rankingRowValue: rankingRowValue,
    PAGE_IDS: S4_PAGE_IDS };
  /* ===== 12-24 段階④ ここまで ===== */
  /* ===== 12-24 画面の質感と結果の窓（案D・A）ここから =====
   * 案D：画面全体に紙の目と端の暗さを重ね、体調が悪い・手配中・戦争中は画面のふちを赤くゆっくり脈打たせる（決まりは fxEdge）。
   * 案A：修行・依頼・塔・戦い・職業の昇格・階級が上がった・姿が変わったあとに結果を出す（中身は rw*）。
   *   12-24 結果の帯（本人「2」）：大きい窓はやめ、全部の行動で上の帯のすぐ下に細い帯を1本（数字だけ・押せない・自分で消える。rwStrip）。
   * 値はすべて今までのサーバーの返事（character.health・hunt.blockedBy・status.tower.blockedBy・factions・war・各操作の result）。新しいサーバーの値は使わない。
   * DOM なし（テスト：web/tests/ui-d.test.mjs・ui-a.test.mjs）。画面は app.js の「12-24 画面の質感と結果の窓」、見た目は style.css の同じ名前の節
   */
  // ★仮：体調がこれより低いと「体調が悪い」（瀕死はサーバーの blockedBy: 'near_death' で見る）
  var FX_HEALTH_LOW = 30, FX_HEALTH_DANGER = 15;
  var FX_REASON_TEXT = { near_death: '瀕死', health: '体調が悪い', wanted: '手配中', exposed: '正体が知られた', war: '戦争中' };
  // どの状態 → どのふちの効果か。level 0＝なし／1＝弱く遅い／2＝はっきり／3＝強く速い（瀕死）
  function fxEdge(open, nowMs) {
    var ch = open && open.character;
    var none = { on: false, level: 0, reasons: [], cls: '', label: '' };
    if (!ch || typeof ch !== 'object' || ch.alive === false) return none;
    var reasons = [], level = 0;
    var up = function (r, lv) { reasons.push(r); if (lv > level) level = lv; };
    var hp = typeof ch.health === 'number' && isFinite(ch.health) ? ch.health : null;
    var nd = (open.hunt && open.hunt.blockedBy === 'near_death') || (open.status && open.status.tower && open.status.tower.blockedBy === 'near_death');
    if (nd) up('near_death', 3);
    else if (hp !== null && hp < FX_HEALTH_DANGER) up('health', 2);
    else if (hp !== null && hp < FX_HEALTH_LOW) up('health', 1);
    var m = hudMarks(open, nowMs);
    if (m.wanted) up('wanted', m.wanted.level >= 3 ? 2 : 1);
    if (m.exposed) up('exposed', 2);
    if (m.war && m.war.phase === 'active') up('war', 2); // もうすぐ戦争（soon）は帯の細い帯だけ
    if (!level) return none;
    return { on: true, level: level, reasons: reasons, cls: 'fx-lv' + level,
      label: reasons.map(function (r) { return FX_REASON_TEXT[r]; }).join('・') };
  }
  // 飾りの写しに新しい絵（Gemini があとで描く）があれば使う印。なければ今までどおり（CSS の代わりの見た目）
  var DECO_OPT_KEYS = ['paper_grain', 'edge_thorns', 'crest_win', 'crest_lose', 'crest_great', 'coins_scatter'];
  var DECO_TILE_KEYS = ['paper_grain']; // 敷き詰める絵：まとめ絵から1枚を切り出してくり返す（app.js が canvas で切り出す）
  var decoVarsBase = decoVars;
  // → 今までの decoVars に keys（あるときだけ deco-k-<名前> のクラス）と tiles（切り出す位置）を足す。frames の rankup は今までの決まりで deco-f-rankup
  function decoVarsFx(ui) {
    var d = decoVarsBase(ui);
    if (!d) return d;
    d.keys = []; d.tiles = {};
    DECO_OPT_KEYS.forEach(function (n) {
      if (d.names.indexOf(n) < 0) return;
      d.keys.push({ name: n, cls: 'deco-k-' + n });
      if (DECO_TILE_KEYS.indexOf(n) >= 0) {
        var it = ui.items['ui:' + n];
        d.tiles[n] = { x: it.x, y: it.y, w: it.w, h: it.h, v: '--dt-' + n, cls: 'deco-t-' + n };
      }
    });
    return d;
  }
  VIS_API.decoVars = decoVarsFx;

  // ---- 案A 結果の窓 ----
  var RW_TITLES = { great: '大成功', good: '成功', bad: '失敗', win: '勝利', lose: '敗北', rank: '階級が上がった', evolve: '姿が変わった' };
  // 題 → 判子（絵があれば ui:crest_<crest>）・判子の字・色の向き（great/good＝金・bad＝赤）
  var RW_SEALS = { great: ['great', '極', 'great'], good: ['win', '成', 'good'], bad: ['lose', '失', 'bad'], win: ['win', '勝', 'good'],
    lose: ['lose', '敗', 'bad'], rank: ['great', '昇', 'great'], evolve: ['great', '化', 'great'] };
  var RW_LINE_MAX = 46; // ★仮：ひとことの長さ（越えたら…）
  var RW_ABILITY_MAX = 4; // ★仮：数え上げる能力は増え減りの大きい順に4つまで
  // 12-24 結果の帯（本人「2」）：大きい版・短い版はやめ、1回目から全部の行動で上の細い帯に数字だけ
  var RW_STRIP_MS = 2200; // ★仮：帯はこの時間で自分で消える（次の結果が来たらすぐ入れ替え）
  var RW_STRIP_PARTS = 4; // ★仮：帯に並べる数は4つまで（銀貨・名声が先、能力は大きい順。手に入れた物も1つに数える）
  var RW_STRIP_LEAD_MAX = 22, RW_STRIP_ITEM_MAX = 14; // ★仮：帯の頭の言葉・手に入れた物の長さ（越えたら…）
  var RW_MERGE_MS = 400; // 階級・姿の知らせと行動の結果がこの間に続いたら1本の帯にまとめる
  function rwShort(t, max) {
    var s = typeof t === 'string' ? t.replace(/[ \t\r\n\f\v]+/g, ' ').trim() : ''; // 全角の空白（決闘の「　」）は残す
    var n = max || RW_LINE_MAX;
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  // 12-24 結果の帯（本人「2」）：lead＝帯の頭に出す短い言葉（戦いは勝ち負け・塔は階・昇格や階級や姿は新しい名前。修行・依頼はふつうは空で数字だけ）
  function rwLeadOf(kind, key, line) {
    if (['hunt', 'boss', 'spar', 'duel'].indexOf(kind) >= 0) return RW_TITLES[key];
    if (kind === 'tower') return ''; // 塔は rwFromAction が階を入れる
    if (kind === 'train' || kind === 'request') return key === 'lose' ? '亡くなった' : (key === 'bad' ? '戦いに敗れた' : '');
    return rwShort(String(line || '').replace(/。$/, ''), RW_STRIP_LEAD_MAX);
  }
  function rwMake(kind, key, line, gains, items, lead) {
    var seal = RW_SEALS[key];
    return { kind: kind, key: key, title: RW_TITLES[key], crest: seal[0], glyph: seal[1], tone: seal[2], line: rwShort(line),
      gains: gains || [], items: items || [], lead: typeof lead === 'string' ? lead : rwLeadOf(kind, key, line) };
  }
  function rwNum(x) { return typeof x === 'number' && isFinite(x); }
  // 数え上げる行：{ id, label, value（数）, digits, text（最後に出す文字） }
  function rwGain(id, label, v, digits) {
    return { id: id, label: label, value: v, digits: digits, text: fmtSigned(v, digits), up: v > 0 };
  }
  function rwAbilityGains(E, gains) {
    if (!gains || typeof gains !== 'object' || !E || !E.ABILITIES) return [];
    var list = [];
    E.ABILITIES.forEach(function (a) {
      var g = gains[a.id];
      if (rwNum(g) && Math.abs(g) >= 0.005) list.push(rwGain(a.id, a.name, g, 2));
    });
    list.sort(function (x, y) { return Math.abs(y.value) - Math.abs(x.value); });
    return list.slice(0, RW_ABILITY_MAX);
  }
  function rwMoneyGains(res) {
    var out = [];
    if (res && rwNum(res.money) && Math.abs(res.money) >= 0.5) out.push(rwGain('silver', '銀貨', Math.round(res.money), 0));
    if (res && rwNum(res.fame) && Math.abs(res.fame) >= 0.05) out.push(rwGain('fame', '名声', res.fame, 1));
    return out;
  }
  function rwNotSilver(t) { return typeof t === 'string' && t.indexOf('銀貨') !== 0; }
  // 行動（spend_action・hunt の result.action）→ 窓。kind は方針の種類（train／request／tower／hunt）
  function rwFromAction(E, res) {
    if (!res || typeof res !== 'object') return null;
    var kind = ['train', 'request', 'tower', 'hunt'].indexOf(res.kind) >= 0 ? res.kind : (res.tower ? 'tower' : (res.hunts ? 'hunt' : 'train'));
    var gains = rwMoneyGains(res).concat(rwAbilityGains(E, res.gains)), items = [], key = 'good', line = '', lead;
    var pname = policyName(E, res.policy);
    if (res.items) items.push('成長の秘薬');
    if (kind === 'tower') {
      var t = (res.tower || []).filter(function (x) { return x && !x.blocked && !x.atTop; })[0] || null;
      if (!t) key = 'good';
      else if (t.lost) key = 'lose';
      else if (t.reachedTop || t.newRecord) key = 'great';
      else if (t.fled) key = 'bad';
      else key = t.to > t.from ? 'good' : 'bad';
      line = t ? (t.lost ? t.lostFloor + '階で敗れ、瀕死で戻った' : (t.fled ? (t.fledFloor || t.to + 1) + '階で逃げ帰った'
        : (t.reachedTop ? '最上階に着いた' : t.from + '階から' + t.to + '階まで登った' + (t.newRecord ? '（自己最高）' : '')))) : pname;
      lead = t ? (t.lost ? t.lostFloor + '階で敗北' : (t.fled ? (t.fledFloor || t.to + 1) + '階で逃げ帰った'
        : (t.reachedTop ? '最上階' : t.from + '→' + t.to + '階' + (t.newRecord ? '（自己最高）' : '')))) : ''; // 12-24 結果の帯
    } else if (kind === 'hunt') {
      var h = (res.hunts || [])[0], b = h ? battleResultLines('hunt', h, E) : null, hb = huntBatchView(res, E);
      if (hb) { // 12-24 まとめて：合計を1回で出す
        key = hb.outcome === 'near_death' || hb.outcome === 'died' ? 'lose' : (hb.wins ? 'win' : 'bad');
        line = lead = hb.title + (hb.outcome === 'near_death' ? '・瀕死' : (hb.outcome === 'fled' ? '・逃げ帰った' : ''));
        var got = [hb.materialCount ? '素材' + hb.materialCount : null, hb.gearCount ? '装備' + hb.gearCount : null].filter(Boolean).join('・');
        if (got) items.push(got + '個');
        return rwMake(kind, key, line, gains, items, lead);
      }
      key = !b ? 'good' : (b.good ? 'win' : (b.bad ? 'lose' : 'bad'));
      line = b ? b.foe + 'と戦い' + b.outcomeText : pname;
      if (b) b.loot.filter(rwNotSilver).forEach(function (x) { items.push(x); });
    } else {
      var qr = res.quest || null; // 12-24 段の修行・依頼
      key = res.died ? 'lose' : (res.defeated ? 'bad' : (res.items || (qr && qr.great && !qr.fail && !qr.ok) ? 'great' : (qr && !qr.great && !qr.ok ? 'bad' : 'good')));
      line = pname + batchText(res) + (res.died ? '：亡くなった' : (res.defeated ? '：戦いに敗れた' : (res.items ? '：成長の秘薬を手に入れた' : '')));
      if (qr && !res.died && !res.defeated) lead = questResultText(res);
      else if (res.asked > 1) lead = res.count + '回' + (res.died ? 'で亡くなった' : (res.defeated ? 'で戦いに敗れた' : '')); // 12-24 まとめて：合計を1回で出す
    }
    if (res.died && key !== 'lose') key = 'lose';
    return rwMake(kind, key, line, gains, items, lead);
  }
  // 戦い（battleResultLines の boss／spar、duelResultView）→ 窓。raw は返事そのもの（銀貨の数）
  function rwFromBattle(b, raw) {
    if (!b || typeof b !== 'object') return null;
    var kind = b.kind === 'duel' || b.kind === 'boss' || b.kind === 'spar' ? b.kind : 'hunt';
    var key = b.good ? (kind === 'boss' && b.outcome === 'won' ? 'great' : 'win') : (b.bad ? 'lose' : 'bad');
    var gains = [], items = (b.loot || []).filter(rwNotSilver).slice();
    var sv = raw && rwNum(raw.silver) && raw.silver > 0 ? raw.silver : 0;
    if (sv) gains.push(rwGain('silver', '銀貨', kind === 'duel' && !b.good ? -sv : sv, 0));
    if (kind === 'duel') items = items.filter(function (x) { return x.indexOf('銀貨') < 0; });
    var line = (b.lines && b.lines[0]) || (b.foe ? b.foe + (kind === 'duel' ? 'との決闘　' : '　') + b.outcomeText : b.summary);
    return rwMake(kind, key, line, gains, items);
  }
  // 職業の昇格の依頼（prof_quest の result）。見送ったときは窓を出さない
  function rwFromProfQuest(res, accept) {
    if (accept === false || !res || typeof res !== 'object') return null;
    var t = res.result && typeof res.result.text === 'string' ? res.result.text : '';
    var key = /失敗/.test(t) ? 'bad' : (/上がった/.test(t) ? 'rank' : 'good');
    return rwMake('prof', key, t || '昇格の依頼を受けた', [], []);
  }
  // 階級が上がった（'rank'）・姿が変わった（'evolve'）。visFlourishOf の答えと今のキャラ
  function rwFromFlourish(fl, ch, formName) {
    if (fl !== 'rank' && fl !== 'evolve') return null;
    var line = fl === 'rank' ? (ch && ch.rank && typeof ch.rank.name === 'string' ? '階級「' + ch.rank.name + '」になった' : '階級が上がった')
      : (typeof formName === 'string' && formName ? '「' + formName + '」の姿になった' : '新しい姿になった');
    return rwMake(fl, fl, line, [], []);
  }
  // 12-24 結果の帯（本人「2」）：出す（strip）か出さない（off）か。1回目も2回目も同じ細い帯（大きい版・短い版の区別はやめた）
  function rwMode(kind, enabled) { return enabled === false || !kind ? 'off' : 'strip'; }
  // 帯の中身（1行）：lead（頭の言葉）・parts（{ id, label, text, value, digits, up }。数え上げるのは value があるものだけ）・coin（銀貨が増えた）・text（1行の文）・aria
  function rwStrip(win) {
    if (!win || typeof win !== 'object' || !RW_SEALS[win.key]) return null;
    var items = win.items || [], gains = (win.gains || []).slice(0, RW_STRIP_PARTS - (items.length ? 1 : 0));
    var parts = gains.map(function (g) { return { id: g.id, label: g.label, text: g.text, value: g.value, digits: g.digits, up: g.up }; });
    if (items.length) {
      var lost = items.some(function (t) { return /奪われ/.test(t); });
      parts.push({ id: 'items', label: '', text: items.length > 1 ? items.length + '品を手に入れた' : rwShort(items[0], RW_STRIP_ITEM_MAX), up: !lost });
    }
    var lead = typeof win.lead === 'string' ? win.lead : rwLeadOf(win.kind, win.key, win.line);
    if (!lead && !parts.length) lead = win.title;
    return rwStripOut(win, lead, parts);
  }
  function rwStripOut(w, lead, parts) {
    var text = (lead || '') + (lead && parts.length ? ' ' : '') + parts.map(function (p) { return (p.label ? p.label + ' ' : '') + p.text; }).join('・');
    return { kind: w.kind, key: w.key, tone: w.tone, crest: w.crest, glyph: w.glyph, title: w.title, lead: lead || '', parts: parts,
      coin: parts.some(function (p) { return p.id === 'silver' && p.up; }), text: text, aria: w.title + '。' + text };
  }
  function rwIsFl(s) { return !!s && (s.kind === 'rank' || s.kind === 'evolve'); }
  // 階級・姿の知らせと行動の結果が続いたとき（どちらが先でも）、行動の帯の後ろに新しい階級・姿を足す。それ以外は新しい方に入れ替え
  function rwMerge(a, b) {
    if (!a || !b) return b || a || null;
    if (rwIsFl(a) === rwIsFl(b)) return b;
    var base = rwIsFl(a) ? b : a, fl = rwIsFl(a) ? a : b;
    var parts = base.parts.filter(function (p) { return p.id !== 'flourish'; }).concat([{ id: 'flourish', label: '', text: fl.lead || fl.title, up: true }]);
    var m = rwStripOut(base, base.lead, parts);
    m.aria = base.title + '。' + fl.title + '。' + m.text;
    return m;
  }
  // 設定の保存の値（prefs.js が文字で持つ）。'0' のときだけ出さない（はじめは出す）
  var RW_PREF_KEY = 'septinent.resultWindow';
  function rwPrefOn(raw) { return raw !== '0'; }
  function rwPrefRaw(on) { return on ? '1' : '0'; }
  var FX_API = { edge: fxEdge, HEALTH_LOW: FX_HEALTH_LOW, HEALTH_DANGER: FX_HEALTH_DANGER, OPT_KEYS: DECO_OPT_KEYS };
  var RW_API = { fromAction: rwFromAction, fromBattle: rwFromBattle, fromProfQuest: rwFromProfQuest, fromFlourish: rwFromFlourish,
    mode: rwMode, strip: rwStrip, merge: rwMerge, prefOn: rwPrefOn, prefRaw: rwPrefRaw, PREF_KEY: RW_PREF_KEY, STRIP_MS: RW_STRIP_MS, MERGE_MS: RW_MERGE_MS,
    TITLES: RW_TITLES, short: rwShort }; // 12-24 結果の帯（本人「2」）
  /* ===== 12-24 画面の質感と結果の窓 ここまで ===== */
  /* ===== 12-24 案E・B 強さで見た目が変わる・章と墓碑 ここから =====
   * 案E：階級（character.rank.stage。0〜9＝見習い〜伝説。サーバーの playerRank＝一番高い技能の段階）を5つの縁にまとめる（★仮：2段階で1つ）。
   *   1＝木・2＝青銅と革・3＝銀・4＝金と薔薇・5＝金と紅玉と黒い翼。絵（ui:frame_tier1〜5）があれば絵、なければ CSS の輪。
   * 案B：人生の区切り（前の返事と今の返事のキャラを比べて分かるものだけ）に章の札、亡くなったあとの画面に墓碑。
   *   絵（ui:chapter_door・ui:ribbon_bronze/silver/gold・frames.tombstone）があれば絵、なければ CSS の代わりの見た目。DOM なし（テスト：web/tests/ui-eb.test.mjs）
   */
  var TIER_COUNT = 5;
  var TIER_NAMES = ['木の縁', '青銅の縁', '銀の縁', '金の縁', '紅玉の縁'];
  // 階級（{ stage } か数）→ 縁の段 1〜5。分からないときは 1（木）
  function tierOfRank(rank) {
    var st = rank && typeof rank === 'object' ? rank.stage : rank;
    if (typeof st !== 'number' || !isFinite(st)) return 1;
    return Math.max(1, Math.min(TIER_COUNT, Math.floor(st / 2) + 1));
  }
  // 帯の丸い顔：自分の種族・性別・年齢の立ち絵と、縁の段
  function tierView(E, ch) {
    if (!ch) return null;
    var t = tierOfRank(ch.rank), rn = ch.rank && typeof ch.rank.name === 'string' ? ch.rank.name : null;
    return { tier: t, cls: 'tier-' + t, artKey: 'ui:frame_tier' + t, name: TIER_NAMES[t - 1], rankName: rn,
      label: (rn ? '階級 ' + rn + '・' : '') + TIER_NAMES[t - 1], sprite: portraitSprite(E, ch), charId: ch.charId || null };
  }
  // 縁の段が上がったか（同じキャラのときだけ。別のキャラに移ったときは上がったとしない）
  function tierRose(prev, cur) {
    return !!(prev && cur && prev.charId && prev.charId === cur.charId && cur.tier > prev.tier);
  }

  // ---- 章の札 ----
  // ★仮：章の番号は人生の区切りごとに決める（序章＝家を継ぐ・生まれ変わる、第一章＝成人の儀、第二章＝結婚、第三章＝最初の子、終章＝死）
  var CHAP_ORDER = ['heir', 'rebirth', 'adult', 'marriage', 'birth', 'death'];
  var CHAP_NUMS = { heir: '序章', rebirth: '序章', adult: '第一章', marriage: '第二章', birth: '第三章', death: '終章' };
  var CHAP_TITLES = { heir: '家を継ぐ', rebirth: '新たな命', adult: '成人の儀', marriage: '伴侶', birth: '親になる', death: '生涯を終えて' };
  function chapKids(ch) { return Array.isArray(ch && ch.children) ? ch.children.filter(function (c) { return c && !c.adopted; }).length : 0; }
  // 前の返事のキャラ（prev）と今の返事のキャラ（ch）→ 起きた区切りの種類の一覧（CHAP_ORDER の順）。前がないときは何も出さない（開き直しで出し直さない）
  function chapterEvents(prev, ch) {
    if (!prev || !ch || typeof ch !== 'object' || typeof prev !== 'object') return [];
    var out = [];
    if (prev.charId !== ch.charId) {
      // 次の人生：亡くなったキャラ → 生きている新しいキャラ
      if (prev.alive === false && ch.alive !== false && typeof ch.generation === 'number') {
        var heir = ch.generation > 1 && typeof prev.generation === 'number' && ch.generation === prev.generation + 1;
        out.push(heir ? 'heir' : 'rebirth');
      }
      return out;
    }
    if (!prev.path && ch.path && ch.alive !== false) out.push('adult');
    if (prev.married === false && ch.married === true) out.push('marriage');
    if (chapKids(prev) === 0 && chapKids(ch) > 0) out.push('birth');
    if (prev.alive !== false && ch.alive === false) out.push('death');
    return out;
  }
  function chapKey(ch, kind) { return (ch && ch.charId ? ch.charId : '?') + ':' + kind; }
  // 章の札の中身。kind は chapterEvents の答えの1つ
  function chapterCard(E, kind, ch, prev) {
    if (!ch || !CHAP_NUMS[kind]) return null;
    var line = '';
    if (kind === 'heir') line = (ch.generation || 2) + '代目として' + (ch.familyName ? ch.familyName + 'の' : '') + '家を継いだ';
    else if (kind === 'rebirth') line = continentNameOf(E, ch.continent) + 'の' + raceNameOf(E, ch.race) + 'として生まれ変わった';
    else if (kind === 'adult') {
      var p = E && Array.isArray(E.PATHS) ? E.PATHS.filter(function (x) { return x.id === ch.path; })[0] : null;
      line = '志「' + (p && p.name ? p.name : '—') + '」を胸に、大人の道を歩みはじめた';
    } else if (kind === 'marriage') line = ch.spouse && ch.spouse.name ? ch.spouse.name + 'と結ばれた' : '伴侶と結ばれた';
    else if (kind === 'birth') {
      var kid = (ch.children || []).filter(function (c) { return c && !c.adopted; })[0];
      line = kid ? (kid.name ? kid.name + 'が' : (kid.sex === 'female' ? '娘が' : '息子が')) + '生まれた' : '子が生まれた';
    } else if (kind === 'death') line = fmtInt(ch.age) + '歳で' + causeText(ch.deathCause) + 'により世を去った';
    var y = towerYear(ch);
    return { kind: kind, key: chapKey(ch, kind), num: CHAP_NUMS[kind], title: CHAP_TITLES[kind], head: CHAP_NUMS[kind] + '　' + CHAP_TITLES[kind],
      line: line, when: y === null ? '' : yearText(y), name: fullName(ch), artKey: 'ui:chapter_door' };
  }
  // 出していない章だけを並べる（seen：出したことのある key の集まり。{ key: true }）
  function chapterQueue(E, prev, ch, seen) {
    var s = seen || {};
    return chapterEvents(prev, ch).map(function (k) { return chapterCard(E, k, ch, prev); })
      .filter(function (c) { return c && !s[c.key]; });
  }
  // 返事のキャラから、比べるのに要る分だけ写す
  function chapSnap(ch) {
    if (!ch) return null;
    return { charId: ch.charId, alive: ch.alive, path: ch.path || null, married: !!ch.married, generation: ch.generation,
      children: (ch.children || []).map(function (c) { return { adopted: !!(c && c.adopted) }; }) };
  }

  // ---- 墓碑 ----
  // 称号 → 飾りのリボン（★仮：一番乗りと塔の最上階・伝説の珍しさ＝金、立場（順位・持ち主・王者）＝銀、条件＝銅）
  function ribbonOf(t) {
    if (!t || typeof t !== 'object') return 'bronze';
    if (t.kind === 'first' || /^tower_top:/.test(String(t.id || '')) || t.rarity === 'legendary') return 'gold';
    if (t.kind === 'position') return 'silver';
    return 'bronze';
  }
  var RIBBON_ORDER = { gold: 0, silver: 1, bronze: 2 };
  var RIBBON_NAMES = { gold: '金', silver: '銀', bronze: '銅' };
  // 墓碑に出す称号：title_list の返事（読んであれば）からこの人生で手に入れたもの。なければ open の titles（塔の称号。アカウントのもの）
  function tombTitles(ch, openTitles, listRes) {
    var out = [], seen = {}, fromList = !!(listRes && Array.isArray(listRes.owned));
    var add = function (t) {
      if (!t || typeof t.id !== 'string' || seen[t.id]) return;
      seen[t.id] = true;
      var rb = ribbonOf(t);
      out.push({ id: t.id, name: t.name || '—', short: titleShortOf(t), ribbon: rb, cls: 'rb-' + rb, artKey: 'ui:ribbon_' + rb, ribbonName: RIBBON_NAMES[rb] });
    };
    if (fromList) listRes.owned.forEach(function (t) { if (t && (t.lifeNumber === undefined || t.lifeNumber === (ch && ch.lifeNumber))) add(t); });
    else (Array.isArray(openTitles) ? openTitles : []).forEach(add);
    out.sort(function (a, b) { return RIBBON_ORDER[a.ribbon] - RIBBON_ORDER[b.ribbon]; });
    return { list: out, scope: fromList ? 'life' : 'account',
      note: fromList ? null : '称号はこの人生のものだけを分けられないので、アカウントの塔の称号を出しています' };
  }
  // 墓碑の中身。open は今の返事（status.tower・titles を使う）、listRes は title_list の result（読んでいなければ null）
  function tombstoneView(E, ch, open, listRes) {
    if (!ch) return null;
    var died = towerYear(ch), born = typeof ch.birthYear === 'number' && isFinite(ch.birthYear) ? ch.birthYear : null;
    var span = born !== null && died !== null ? yearText(born) + ' 〜 ' + yearText(died) : '';
    var sk = ch.skills && typeof ch.skills === 'object' ? ch.skills : {};
    var top = Object.keys(ABILITY_NAMES).filter(function (id) { return sk[id] && typeof sk[id].value === 'number'; })
      .map(function (id, i) { return { id: id, i: i, value: sk[id].value, stageName: sk[id].name || '' }; })
      .sort(function (a, b) { return b.value - a.value || a.i - b.i; }).slice(0, 3)
      .map(function (x) { return { id: x.id, name: ABILITY_NAMES[x.id], stageName: x.stageName, icon: abilityIconClass(x.id), text: ABILITY_NAMES[x.id] + '　' + x.stageName }; });
    var feats = [];
    var tw = open && open.status && open.status.tower;
    if (tw && typeof tw.highestFloor === 'number' && tw.highestFloor > 0) feats.push((tw.towerName || '塔') + 'の' + fmtInt(tw.highestFloor) + '階' + (tw.reachedTop ? '（最上階）' : '') + 'まで登った');
    if (typeof ch.fame === 'number' && ch.fame > 0) feats.push('名声 ' + (Math.round(ch.fame * 10) / 10));
    if (ch.married && ch.spouse && ch.spouse.name) feats.push(ch.spouse.name + 'と連れ添った');
    var kids = Array.isArray(ch.children) ? ch.children.length : 0;
    if (kids > 0) feats.push('子 ' + kids + '人');
    if (typeof ch.generation === 'number' && ch.generation > 1) feats.push(ch.generation + '代目');
    var t = tierOfRank(ch.rank), tt = tombTitles(ch, open ? open.titles : null, listRes);
    var ln = ch.alive === false && ch.lifeName && ch.lifeName.name ? ch.lifeName : null; // 12-24 人生の名前
    return { name: fullName(ch), lifeName: ln ? ln.name : '', lifeText: ln ? ln.text || '' : '', who: [raceNameOf(E, ch.race), sexName(ch.sex)].join('・'), spanText: span,
      ageText: typeof ch.age === 'number' ? '享年 ' + fmtInt(ch.age) + '歳' : '', causeText: ch.alive === false ? causeText(ch.deathCause) + 'により' : '',
      rankText: ch.rank && ch.rank.name ? '階級 ' + ch.rank.name : '', tier: t, tierCls: 'tier-' + t,
      abilities: top, feats: feats, titles: tt.list, titleScope: tt.scope, titleNote: tt.note,
      chapter: chapterCard(E, 'death', ch, null), sprite: portraitSprite(E, ch), frame: 'tombstone' };
  }
  // 新しい絵の名前（あれば deco-k-<名前> のクラス。案D の決まりにのせる）
  var EB_OPT_KEYS = ['frame_tier1', 'frame_tier2', 'frame_tier3', 'frame_tier4', 'frame_tier5', 'chapter_door', 'ribbon_bronze', 'ribbon_silver', 'ribbon_gold'];
  var decoVarsD = VIS_API.decoVars; // 案D の decoVarsFx を包む（案D の OPT_KEYS はそのまま）
  function decoVarsEB(ui) {
    var d = decoVarsD(ui);
    if (!d || !d.keys) return d;
    EB_OPT_KEYS.forEach(function (n) { if (d.names.indexOf(n) >= 0) d.keys.push({ name: n, cls: 'deco-k-' + n }); });
    return d;
  }
  VIS_API.decoVars = decoVarsEB;
  var CHAP_SHOW_MS = 3200; // 章の札を出しておく時間（押せばすぐ閉じる）
  var TIER_API = { of: tierOfRank, view: tierView, rose: tierRose, NAMES: TIER_NAMES, COUNT: TIER_COUNT };
  var CHAP_API = { events: chapterEvents, card: chapterCard, queue: chapterQueue, snap: chapSnap, key: chapKey, ORDER: CHAP_ORDER, SHOW_MS: CHAP_SHOW_MS };
  var TOMB_API = { view: tombstoneView, titles: tombTitles, ribbonOf: ribbonOf, OPT_KEYS: EB_OPT_KEYS };
  /* ===== 12-24 案E・B ここまで ===== */
  /* ===== 12-24 案C 一覧を札に ここから =====
   * 一覧の行の左に小さな絵（28px ★仮）を出す決まりと、修行・依頼の行に「何が伸びるか・銀貨が入るか」の小さなアイコンを出す決まり。DOM なし（テスト：web/tests/ui-c.test.mjs）
   * 絵の選び方：① 今ある小さな絵（icons.webp の ic-* クラス。いつも読めている）→ ② 絵のまとめ（manifest）の今ある絵（通行証・手配書・職業・ギルド・勢力・装備）
   *   → ③ これから描く行の絵 row:<名前>（art/packs/rowicons.webp。まとめに入れば自動で使う）。③ がまだないときは CSS の代わりの丸（row-ph）
   * 伸びるもの：方針の focus（伸びやすい能力）と、依頼なら銀貨。わからないもの（基礎鍛錬の「全体が少しずつ」など）は出さない
   */
  var ROWC_NAME = /^[a-z0-9_]+$/;
  // 行の名前 → { cls：今ある ic-* / keys：まとめのキー（前から順に探す） }。ctx で中身が変わるものは関数
  var ROWC_MAP = {
    // 行動
    'act.train': function (c) { return pathIconClass(c.path) ? { cls: pathIconClass(c.path) } : { keys: ['row:train'] }; },
    'act.request': { keys: ['row:request'] },
    'act.starter': { keys: ['row:request'] },
    'act.profs': function (c) { return { keys: rowcIdKey('job:', c.profId, PROF_NAMES).concat(['row:profs']) }; },
    'act.travel': { keys: ['icon:pass'] },
    'act.market': { keys: ['row:market'] },
    'act.trades': { keys: ['row:trade'] },
    'act.factions': function (c) { return { keys: rowcIdKey('faction:', c.factionId).concat(['row:factions']) }; },
    'act.wanted': { keys: ['icon:wanted'] },
    'act.policy': { keys: ['row:policy'] },
    // 家族
    'fam.spouse': { keys: ['row:spouse'] },
    'fam.kids': { keys: ['row:kids'] },
    'fam.album': { keys: ['row:album'] },
    'fam.board': { keys: ['row:board'] },
    'fam.npcs': { keys: ['row:npcs'] },
    'fam.settings': { keys: ['row:settings'] },
    // その他
    'more.name': { keys: ['row:profile'] },
    'more.notify': { keys: ['row:notify'] },
    'more.afterDeath': { keys: ['row:afterlife'] },
    'more.guilds': function (c) { return { keys: rowcIdKey('guild:', c.guildId).concat(['row:guild']) }; },
    'more.guildGov': function (c) { return { keys: rowcIdKey('guild:', c.guildId).concat(['row:guild']) }; },
    'more.auctions': { keys: ['row:auction'] },
    'more.rankings': { keys: ['row:ranking'] },
    'more.chronicle': { keys: ['row:chronicle'] },
    'more.blocks': { keys: ['row:block'] },
    'more.resultWindow': { keys: ['row:settings'] },
    // 戦い
    'battle.hunt': { keys: ['row:hunt'] },
    'battle.boss': { keys: ['row:boss'] },
    'battle.spar': { keys: ['faction:knight'] },
    'battle.tower': { keys: ['row:tower'] },
    'battle.towerWar': { keys: ['row:tower'] },
    'battle.raid': { keys: ['row:raid'] },
    'battle.war': { keys: ['row:war'] },
    'battle.tournament': { keys: ['row:tournament'] },
    'battle.duel': { keys: ['row:duel'] },
    'battle.strategy': { keys: ['row:strategy'] },
    'battle.gear': { keys: ['slot:weapon'] },
    'battle.craft': function (c) { return { keys: rowcIdKey('job:', c.crafterId, PROF_NAMES).concat(['row:profs']) }; },
    'battle.guards': { keys: ['job:guard'] },
    'battle.schools': { keys: ['row:schools'] },
    'battle.masters': { keys: ['row:masters'] },
    'battle.duelHistory': { keys: ['row:records'] },
    'battle.raidHistory': { keys: ['row:records'] }
  };
  // サーバーの id からまとめのキー（形がおかしい id・知らない職業は使わない）
  function rowcIdKey(prefix, id, known) {
    if (typeof id !== 'string' || !ROWC_NAME.test(id)) return [];
    if (known && !Object.prototype.hasOwnProperty.call(known, id)) return [];
    return [prefix + id];
  }
  // 行の名前 → { cls, keys, ph（まとめの絵が来るまで代わりの丸を出す） } / null（絵を出さない行）
  function rowcIcon(id, ctx) {
    var m = Object.prototype.hasOwnProperty.call(ROWC_MAP, id) ? ROWC_MAP[id] : null;
    if (!m) return null;
    var s = typeof m === 'function' ? m(ctx || {}) : m;
    if (s.cls) return { cls: s.cls, keys: null, ph: false };
    return { cls: null, keys: s.keys.slice(), ph: true };
  }
  // 修行・依頼の1つずつ（actionLists の item）→ 左の絵：志の道の絵。志のないもの（基礎鍛錬・町の手伝い）は row:train／row:request
  function rowcItemIcon(E, item) {
    var p = item && getPolicy(E, item.id);
    if (!p) return null;
    var pc = pathIconClass(p.path);
    if (pc) return { cls: pc, keys: null, ph: false };
    if (p.action === 'train') return { cls: null, keys: ['row:train'], ph: true };
    if (p.action === 'request') return { cls: null, keys: ['row:request'], ph: true };
    return null;
  }
  // 修行・依頼で動くもの → [{ kind: 'stat'|'silver', id, cls, label }]。わからないときは []
  function rowcEffects(E, item) {
    var p = item && getPolicy(E, item.id), out = [];
    if (!p) return out;
    (Array.isArray(p.focus) ? p.focus : []).forEach(function (a) {
      if (ART_ABILITIES.indexOf(a) < 0 || out.some(function (x) { return x.id === a; })) return;
      out.push({ kind: 'stat', id: a, cls: abilityIconClass(a), label: ABILITY_NAMES[a] });
    });
    if (p.action === 'request') out.push({ kind: 'silver', id: 'silver', cls: 'ic ic-silver', label: '銀貨' });
    return out;
  }
  // 読み上げ：「伸びる：筋力・敏捷／銀貨が入る」
  function rowcEffectsLabel(fx) {
    var st = (fx || []).filter(function (x) { return x.kind === 'stat'; }).map(function (x) { return x.label; });
    var parts = [];
    if (st.length) parts.push('伸びる：' + st.join('・'));
    if ((fx || []).some(function (x) { return x.kind === 'silver'; })) parts.push('銀貨が入る');
    return parts.join('／');
  }
  // 絵師に頼む行の絵の一覧（コードが使う row: のキー。重ねて使うものは1つ）
  function rowcRowKeys() {
    var seen = {}, out = [];
    var add = function (s) { (s && s.keys || []).forEach(function (k) { if (/^row:/.test(k) && !seen[k]) { seen[k] = true; out.push(k); } }); };
    Object.keys(ROWC_MAP).forEach(function (id) { add(rowcIcon(id, {})); });
    add({ keys: ['row:train', 'row:request'] });
    return out.sort();
  }
  // 飾りの写し：ui:row_frame（720×120 の横長の枠）があれば札の枠に使う（案D の紙の目と同じく切り出して --dt-row_frame）
  var C_OPT_KEYS = ['row_frame'];
  var decoVarsE = VIS_API.decoVars; // 案E・B の decoVarsEB を包む
  function decoVarsC(ui) {
    var d = decoVarsE(ui);
    if (!d || !d.keys) return d;
    C_OPT_KEYS.forEach(function (n) {
      if (d.names.indexOf(n) < 0) return;
      var it = ui.items['ui:' + n];
      d.keys.push({ name: n, cls: 'deco-k-' + n });
      d.tiles[n] = { x: it.x, y: it.y, w: it.w, h: it.h, v: '--dt-' + n, cls: 'deco-t-' + n };
    });
    return d;
  }
  VIS_API.decoVars = decoVarsC;
  var ROWC_API = { icon: rowcIcon, itemIcon: rowcItemIcon, effects: rowcEffects, effectsLabel: rowcEffectsLabel, rowKeys: rowcRowKeys, MAP_IDS: Object.keys(ROWC_MAP), OPT_KEYS: C_OPT_KEYS };
  /* ===== 12-24 案C 一覧を札に ここまで ===== */
  /* ===== 12-24 画面の改善の絵 ここから =====
   * decoVars の keys を、すぐ付けるもの（ui.webp の絵）と、あとで読む絵（ui_more.webp）が読めてから付けるものに分ける。DOM なし（テスト：web/tests/ui-art.test.mjs）
   */
  function decoSplit(d) {
    var now = [], late = [], ln = d && d.late && Array.isArray(d.late.names) ? d.late.names : [];
    (d && Array.isArray(d.keys) ? d.keys : []).forEach(function (k) { (ln.indexOf(k.name) >= 0 ? late : now).push(k); });
    return { now: now, late: late, file: ln.length && d.late.file ? d.late.file : null };
  }
  VIS_API.decoSplit = decoSplit;
  /* ===== 12-24 画面の改善の絵 ここまで ===== */
  /* ===== 12-24 首都と領地 ここから =====
   * 値はサーバーの返事（domain_map・domain_detail・domain_declare と、毎回の返事の domains）。domains がない古い返事では何も出さない */
  PAGES.domains = { tab: 'battle', title: '首都と領地' };
  PAGES.domain = { tab: 'battle', title: '領地' };
  PAGES.domainWar = { tab: 'battle', title: '宣戦' };
  /* 12-24 首都と領地の絵：art/dom/<名前>.webp（背景なしの正方形、足元が下。proposals/domain-icons/build_domains.py が作る） */
  var DOM_KINDS = ['farm', 'mine', 'port', 'fort', 'town', 'study', 'shrine'];
  function domArt(key) { return DOM_KINDS.indexOf(key) >= 0 || /^(cap|flag|mark)_[a-z]+$/.test(key || '') ? 'art/dom/' + key + '.webp' : null; }
  var DOM_SIDES = [['mine', 'flag_mine', 'あなた'], ['b-guild', 'flag_guild', 'ギルドの領主'], ['b-solo', 'flag_solo', '単独の領主'], ['b-bandit', 'flag_bandit', '盗賊の領主'], ['b-demon', 'flag_demon', '魔王軍の領主'], ['npc', null, 'NPCの領主'], ['vacant', 'flag_vacant', '空き']];
  /* 地図の並べ方：場所は動かさず、近すぎる絵を少し小さくし、名前を重ならない所へ少しずらす（単位は地図の 0〜100） */
  var DOM_CAP_W = 25;
  function domLayout(cap, nodes) {
    var all = nodes.concat([cap]);
    nodes.forEach(function (a) { // 台の円どうしがぶつかる分だけ縮める（元の75%まで）
      a.w0 = a.w; var k = 1;
      all.forEach(function (b) { if (b === a) return; var bw = b.w0 || b.w, d = Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow((a.y - b.y) * 1.85, 2)); k = Math.min(k, d / (0.55 * (a.w0 + bw))); });
      a.w = Math.round(a.w0 * Math.max(0.75, k) * 10) / 10;
    });
    all.forEach(function (a) { a.foot = a === cap ? a.y + 10 : a.y + a.w * 0.42; a.fs = a === cap ? 4 : 3.35; a.tw = a.name.length * a.fs + 0.8; });
    function box(a, x, y) { return [x - a.tw / 2, y - a.fs * 0.95, x + a.tw / 2, y + a.fs * 0.25]; }
    function hit(p, q) { return Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1])); }
    var pics = all.map(function (a) { return [a.x - a.w * 0.4, a.foot - a.w * 0.85, a.x + a.w * 0.4, a.foot - a.w * 0.06]; });
    all.forEach(function (a) { a.lx = Math.max(a.tw / 2 + 1, Math.min(99 - a.tw / 2, a.x)); a.ly = a.foot + a.fs * 0.95; });
    for (var pass = 0; pass < 3; pass++) all.forEach(function (a) {
      var best = null;
      [0, 1.6, 3.2, -1.6].forEach(function (dy) { [0, -2, 2, -4, 4, -6, 6, -8, 8].forEach(function (dx) {
        var x = Math.max(a.tw / 2 + 1, Math.min(99 - a.tw / 2, a.x + dx)), y = a.foot + a.fs * 0.95 + dy, b = box(a, x, y), s = Math.abs(dx) * 0.25 + Math.abs(dy) * 0.6;
        all.forEach(function (o, i) { if (o === a) return; s += hit(b, box(o, o.lx, o.ly)) * 6 + hit(b, pics[i]) * 0.8; });
        if (!best || s < best[0] - 1e-9) best = [s, x, y];
      }); });
      a.lx = Math.round(best[1] * 10) / 10; a.ly = Math.round(best[2] * 10) / 10;
    });
    all.forEach(function (a) { a.box = box(a, a.lx, a.ly); });
  }
  function domSide(cls) { for (var i = 0; i < DOM_SIDES.length; i++) if (DOM_SIDES[i][0] === cls) return DOM_SIDES[i]; return null; }
  var DOM_SIZE = ['', '小', '中', '大'], DOM_TAX = { low: '軽い', normal: 'ふつう', high: '重い' };
  function domStage(v) { // world-state.js の区切り（10・25・40・60・75・90）と同じ
    var n = [[90, '天恵'], [75, '豊穣'], [60, '繁栄'], [40, '平穏'], [25, '不穏'], [10, '混乱']];
    for (var i = 0; i < n.length; i++) if (v >= n[i][0]) return n[i][1];
    return '荒廃';
  }
  function hasDomains(open) { return !!(open && open.domains && typeof open.domains === 'object'); }
  function domainRowValue(open, nowMs) {
    var d = open && open.domains; if (!d) return '';
    var w = (d.wars || [])[0];
    if (w) return (w.defending ? '攻められている' : '決戦') + ' ' + (w.battleMs > nowMs ? 'あと' + leftOf(w.battleMs, nowMs) : 'まもなく');
    if (!d.count) return '領主になれる';
    return d.count + 'か所' + (d.idle ? '・改革できる ' + d.idle : '');
  }
  function domOwnerText(o) {
    if (!o) return '—';
    if (o.kind === 'vacant') return '空いた領地';
    if (o.kind === 'npc') return 'NPCの領主';
    return (o.mine ? 'あなた' : o.name) + '（' + (o.bannerName || '単独') + '）' + (o.asleep ? '・長く留守' : '');
  }
  function domCls(o) { return !o ? '' : o.kind !== 'player' ? o.kind : (o.mine ? 'mine' : 'b-' + (o.banner || 'solo')); }
  function domWarText(w, nowMs) {
    return (w.attacking ? w.name + 'に宣戦中' : w.defending ? w.name + 'が' + w.attacker + 'に攻められている' : w.attacker + 'が' + w.name + 'に宣戦中') + '・決戦は' + dateTimeText(w.battleMs) + (w.battleMs > nowMs ? '（あと' + leftOf(w.battleMs, nowMs) + '）' : '（まもなく）');
  }
  function domainMapView(r, nowMs) {
    if (!r || !Array.isArray(r.domains)) return null;
    var by = {}, lines = [], done = {};
    r.domains.forEach(function (d) { by[d.id] = d; });
    r.domains.forEach(function (d) {
      if (d.cap) lines.push({ x1: r.capital.x, y1: r.capital.y, x2: d.x, y2: d.y, cap: true });
      (d.links || []).forEach(function (x) { var k = d.id < x ? d.id + '|' + x : x + '|' + d.id; if (!done[k] && by[x]) { done[k] = 1; lines.push({ x1: d.x, y1: d.y, x2: by[x].x, y2: by[x].y, mine: !!(d.owner && d.owner.mine && by[x].owner && by[x].owner.mine) }); } });
    });
    var nodes = r.domains.map(function (d) { var cl = domCls(d.owner), sd = domSide(cl); return { id: d.id, x: d.x, y: d.y, w: [0, 14.5, 17, 20][d.size] || 14.5, art: domArt(d.trait), flag: sd && sd[1] ? domArt(sd[1]) : null, name: d.name, cls: cl, war: !!d.war, shield: !!d.protected,
        label: d.name + '（' + DOM_SIZE[d.size] + '・' + d.traitName + '）・' + domOwnerText(d.owner) }; }), cap = Object.assign({ w: DOM_CAP_W }, r.capital);
    domLayout(cap, nodes);
    return { continent: r.continent, here: r.continent === r.here, capital: cap, lines: lines, nodes: nodes,
      card: function (id) { var d = by[id]; return d ? { id: d.id, title: d.name, art: d.trait, pills: ['大きさ ' + DOM_SIZE[d.size], d.traitName], lines: ['領主 ' + domOwnerText(d.owner), '情勢 ' + domStage(d.mood) + '（' + d.mood + '）', d.war ? '戦争の準備中' : d.protected ? '今は守られている' : null].filter(Boolean) } : null; },
      capArt: domArt('cap_' + r.continent),
      kinds: DOM_KINDS.filter(function (k) { return r.domains.some(function (d) { return d.trait === k; }); }).map(function (k) { return { key: k, name: r.domains.filter(function (d) { return d.trait === k; })[0].traitName }; }),
      sides: DOM_SIDES.filter(function (s) { return s[0] === 'mine' || r.domains.some(function (d) { return domCls(d.owner) === s[0]; }); }).map(function (s) { return { cls: s[0], art: s[1], name: s[2] }; }), // 凡例は、この大陸にいる持ち主だけ
      mine: (r.mine || []).map(function (d) { return { id: d.id, label: d.name, sub: CONTINENT_NAMES[d.continent] + '・情勢 ' + domStage(d.mood) + '・' + (d.job ? '改革中：' + d.job : '改革は空き'), value: '蔵 ' + fmtShort(d.coffer), idle: !d.job }; }), countText: (r.mine || []).length + 'か所', overText: (r.mine || []).length >= (r.overFrom || 3) ? '領地がふえるほど維持費が上がり、' + ((r.overFrom || 3) + 1) + 'つ目からは、すべての領地の情勢が下がりやすくなります。' : null,
      banners: r.banners, exposed: !!r.exposed, wars: (r.wars || []).map(function (w) { return { id: w.domainId, text: domWarText(w, nowMs), bad: !!w.defending }; }), rest: r.restWar ? '魔王軍との戦争の間は、領地の戦争は休みです。' : null,
      log: (r.log || []).map(function (x) { return { when: dateTimeText(x.atMs), text: x.text }; }) };
  }
  function domainDetailView(r, nowMs) {
    if (!r || !r.id) return null;
    var L = r.lord, v = { id: r.id, name: r.name, art: r.trait, side: domSide(domCls(r.owner)), mine: !!(r.owner && r.owner.mine), sizeText: '大きさ ' + (DOM_SIZE[r.size] || '—'), traitText: r.traitName + '：' + r.traitText, ownerText: domOwnerText(r.owner), mood: r.mood, stage: domStage(r.mood), fortText: '砦 ' + r.fort + '段', continent: r.continent,
      dev: r.dev || [], neighborText: '隣 ' + (r.neighbors || []).map(function (n) { return n.name; }).join('・'), war: r.war ? domWarText(r.war, nowMs) : null, protectText: r.protectMs ? dateTimeText(r.protectMs) + 'まで攻められない' : null,
      buy: r.buy, claim: r.claim, declare: r.declare, vacant: r.owner && r.owner.kind === 'vacant', npc: r.owner && r.owner.kind === 'npc', log: (r.log || []).map(function (x) { return { when: dateTimeText(x.atMs), text: x.text }; }), lord: null };
    if (L) v.lord = { coffer: L.coffer, cofferText: '蔵の銀貨 ' + fmtInt(L.coffer), incomeText: '1年（現実8時間）の上がり ' + fmtInt(L.income) + '・維持費 ' + fmtInt(L.upkeep), driftText: '情勢の動き 1年で ' + (L.drift > 0 ? '+' : '') + L.drift,
      tax: ['low', 'normal', 'high'].map(function (k) { return { id: k, label: '税 ' + DOM_TAX[k], on: L.tax === k }; }), patrol: !!L.patrol, patrolCost: L.patrolCost, festival: L.festival, jobText: L.job ? '改革中：' + L.job.name + '（' + dateTimeText(L.job.endMs) + 'ごろ終わる）' : null,
      reforms: L.reforms.map(function (x) { return { key: x.key, label: x.name + ' ' + x.level + '段', can: !L.job && x.cost !== null && L.coffer >= x.cost, sub: x.cost === null ? '一番上の段' : '銀貨' + fmtInt(x.cost) + '・現実 約' + x.years * 8 + '時間', name: x.name, cost: x.cost }; }),
      army: [{ id: 'units', label: '兵の数 ' + L.army.units + ' / ' + L.army.unitsMax + '隊', cost: L.army.addUnit, to: L.army.units + 1 }, { id: 'rank', label: '兵の強さ ' + L.army.rank + ' / ' + L.army.rankMax, cost: L.army.addRank, to: Math.max(1, L.army.rank) + 1 }, { id: 'fort', label: '砦 ' + L.army.fort + ' / ' + L.army.fortMax + '段', cost: L.army.addFort, to: L.army.fort + 1 }]
        .map(function (x) { x.can = x.cost !== null && L.coffer >= x.cost; x.sub = x.cost === null ? 'これ以上は上げられない' : x.cost === 0 ? '無料' : '銀貨' + fmtInt(x.cost); return x; }), count: L.count };
    return v;
  }
  var DOM_REFORM_TEXT = { farm: '上がりが増える', trade: '上がりが増え、情勢がよいほど伸びる', learn: 'この大陸で、あなたの修行と依頼の伸びが上がる', order: '情勢が上がりやすくなる', health: '情勢が上がり、兵の維持費が下がる' };
  var DOM_BANNER_TEXT = { guild: 'ギルドの仲間2人が加勢。上がりの1割をギルドに納める', demon: '攻めが1.1倍で兵が1隊加わる。攻めるたびに正体が知られることがある', bandit: '兵が1隊加わり、勝つと相手の蔵の半分を奪う。情勢が下がりやすい', solo: '上がりは全部自分のもの。加勢はない' };
  var DOM_NOTES = ['領主になる道は3つ：NPCの領地か空いた領地を買う・功績50で空いた領地の任命を受ける・宣戦して奪う', '宣戦の24時間後に決戦。勝ち抜き戦で、負けても死にません', '広げるときは自分の領地の隣から。港どうしは大陸をこえて攻められます', '領地が増えるほど維持費が上がり、4か所めから情勢が下がりやすくなります', '情勢が10まで下がると反乱で領地を失います', '子孫に移ると領地も引き継ぎ、転生すると売りに出されます'];
  function domainPreviewView(r) {
    if (!r || !r.preview) return null;
    return { chance: chanceText(r.winChance), risky: isRisky(r.winChance), costText: '払う銀貨 ' + fmtInt(r.cost), mineText: '出る順 ' + r.mine.join(' → '), foeText: '相手 ' + (typeof r.foes === 'number' ? r.foes + '人（中身はわからない）' : r.foes.join(' → ')), whenText: '決戦は' + dateTimeText(r.battleMs) + 'のあと' };
  }
  function domainAmount(text, max) {
    var n = Number(String(text || '').replace(/[,，\s]/g, '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); }));
    if (!isFinite(n) || n <= 0 || n !== Math.floor(n)) return { ok: false, error: '銀貨の額を数字で入れてください' };
    if (n > max) return { ok: false, error: '銀貨が足りません' };
    return { ok: true, amount: n };
  }
  /* ===== 12-24 首都と領地 ここまで ===== */
  return {
    // 12-24 首都と領地
    hasDomains: hasDomains, domainRowValue: domainRowValue, domainMapView: domainMapView, domainDetailView: domainDetailView, domainPreviewView: domainPreviewView, domainAmount: domainAmount, domStage: domStage,
    domArt: domArt, DOM_KINDS: DOM_KINDS,
    DOM_REFORM_TEXT: DOM_REFORM_TEXT, DOM_BANNER_TEXT: DOM_BANNER_TEXT, DOM_NOTES: DOM_NOTES,
    tier: TIER_API, chap: CHAP_API, tomb: TOMB_API, // 12-24 案E・B
    rowc: ROWC_API, // 12-24 案C 一覧を札に
    vis: VIS_API, // 12-24 見た目の強化
    fx: FX_API, rw: RW_API, // 12-24 画面の質感と結果の窓（案D・A）
    s4: S4_API, // 12-24 段階④
    ART_AGE_YOUNG: ART_AGE_YOUNG,
    // 12-23 段階③ まとまり③④（S3C）
    FACTION_NOTES: FACTION_NOTES, WANTED_NOTES: WANTED_NOTES, RAID_NOTES: RAID_NOTES, GUARD_NOTES: GUARD_NOTES, SEIZE_NOTES: SEIZE_NOTES, WAR_NOTES: WAR_NOTES,
    TOURN_NOTES: TOURN_NOTES, S3C_ERRORS: S3C_ERRORS, S3_PAGE_IDS: S3_PAGE_IDS, eventTone: eventTone, hasStage3C: hasStage3C, hasStage3D: hasStage3D,
    isStage3Page: isStage3Page, s3cErrorMessage: s3cErrorMessage, factionRowValue: factionRowValue, wantedRowValue: wantedRowValue, canRaidOf: canRaidOf, lockedView: lockedView, DEAL_PLACES: DEAL_PLACES, DEAL_NAMES: DEAL_NAMES, FLAG_MARKS: FLAG_MARKS, flagText: flagText, dealMoodText: dealMoodText, dealSubText: dealSubText, dealConfirmText: dealConfirmText, dealResultText: dealResultText, pathTabs: pathTabs,
    isKnight: isKnight, isDemonOf: isDemonOf, wantedDots: wantedDots, perkLines: perkLines, myWantedView: myWantedView, factionsView: factionsView,
    factionJoinConfirmText: factionJoinConfirmText, factionLeaveConfirmText: factionLeaveConfirmText, requestDoneText: requestDoneText,
    shadyConfirmText: shadyConfirmText, shadyDoneText: shadyDoneText, wantedListView: wantedListView, targetParams: targetParams,
    huntPreviewView: huntPreviewView, huntConfirmText: huntConfirmText, huntResultCard: huntResultCard, investigateConfirmText: investigateConfirmText,
    investigateDoneText: investigateDoneText, bountyPayConfirmText: bountyPayConfirmText, raidTargetsView: raidTargetsView, raidPreviewView: raidPreviewView,
    raidConfirmText: raidConfirmText, raidResultCard: raidResultCard, raidHistoryView: raidHistoryView, guardRowValue: guardRowValue, guardsView: guardsView,
    guardHireParams: guardHireParams, guardHireConfirmText: guardHireConfirmText, seizeView: seizeView, seizeConfirmText: seizeConfirmText,
    seizeResultCard: seizeResultCard, warRowValue: warRowValue, warHomeRow: warHomeRow, canLeadGuildKing: canLeadGuildKing, warView: warView,
    totalWarPreviewView: totalWarPreviewView, totalWarConfirmText: totalWarConfirmText, totalWarResultCard: totalWarResultCard, kingResultCard: kingResultCard,
    guildKingResultCard: guildKingResultCard, tournRowValue: tournRowValue, tournView: tournView, tournSettingsParams: tournSettingsParams,
    tournResultsView: tournResultsView,
    // 12-23 段階③ まとまり②（S3B）
    CRAFT_TEMPLATES: CRAFT_TEMPLATES, CRAFT_SLOT_OF: CRAFT_SLOT_OF, TOWER_NOTES: TOWER_NOTES, AUCTION_NOTES: AUCTION_NOTES, CRAFT_NOTES: CRAFT_NOTES,
    MARKET_NOTES: MARKET_NOTES, TRADE_NOTES: TRADE_NOTES, S3B_ERRORS: S3B_ERRORS, hasStage3B: hasStage3B, payoutsText: payoutsText, materialKeyName: materialKeyName,
    goodsText: goodsText, towerWarRowValue: towerWarRowValue, towerDailyText: towerDailyText, towerWarView: towerWarView, towerDonateDoneText: towerDonateDoneText,
    towerEventDoneText: towerEventDoneText, auctionRowValue: auctionRowValue, auctionsView: auctionsView, auctionBidParams: auctionBidParams,
    auctionOpenConfirmText: auctionOpenConfirmText, auctionBidConfirmText: auctionBidConfirmText, crafterOf: crafterOf, isMerchant: isMerchant,
    craftTemplatesFor: craftTemplatesFor, templateName: templateName, continentElement: continentElement, materialsView: materialsView, craftPlanView: craftPlanView,
    craftParams: craftParams, craftConfirmText: craftConfirmText, craftDoneText: craftDoneText, marketRowValue: marketRowValue, marketView: marketView,
    listingSources: listingSources, marketListParams: marketListParams, marketListConfirmText: marketListConfirmText, marketListDoneText: marketListDoneText,
    marketBuyDoneText: marketBuyDoneText, commissionParams: commissionParams, tradeRowPill: tradeRowPill, tradesView: tradesView, tradeParams: tradeParams,
    tradeConfirmText: tradeConfirmText,
    // 12-20 段階③ まとまり①（S3A）
    STAGE_LEVELS: STAGE_LEVELS, STAGE_NOTES: STAGE_NOTES, PROF_NOTES: PROF_NOTES, TRAVEL_NOTES: TRAVEL_NOTES, GOV_NOTES: GOV_NOTES, TAX_NOTES: TAX_NOTES,
    GOV_SLOTS: GOV_SLOTS, POLICY_AREAS: POLICY_AREAS, PROPOSAL_FORMS: PROPOSAL_FORMS, S3_ERRORS: S3_ERRORS, s3ErrorMessage: s3ErrorMessage, hasStage3: hasStage3,
    multText: multText, pctText: pctText, priceText: priceText, stageTone: stageTone, longLeftText: longLeftText, realOfYears: realOfYears, payToText: payToText,
    profRowValue: profRowValue, profQuestPending: profQuestPending, profNextText: profNextText, professionsView: professionsView,
    travelRowValue: travelRowValue, travelView: travelView, travelConfirmText: travelConfirmText, travelParams: travelParams, travelDoneText: travelDoneText,
    eventLine: eventLine, warText: warText, worldMapView: worldMapView, worldStateRowValue: worldStateRowValue, worldGoalView: worldGoalView,
    donateParams: donateParams, donateDoneText: donateDoneText, chronicleYear: chronicleYear, mergeChronicle: mergeChronicle, chronicleView: chronicleView,
    govRowValue: govRowValue, govPerms: govPerms, proposalPayloadText: proposalPayloadText, govView: govView, proposeParams: proposeParams, appointParams: appointParams,
    taxView: taxView, ART_AGE_OLD: ART_AGE_OLD, artAgeStage: artAgeStage, portraitSprite: portraitSprite,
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
    uiCurrent: uiCurrent, pageTitle: pageTitle, barInfo: barInfo, combatPowerOf: combatPowerOf, hudInfo: hudInfo, hudMarks: hudMarks /* 12-24 帯の印（仮） */, fmtShort: fmtShort, regionView: regionView, seasonText: seasonText, stageLabel: stageLabel,
    seasonName: seasonName, yearText: yearText, towerYear: towerYear, worldCalendar: worldCalendar, calendarText: calendarText, worldLine: worldLine, skillOf: skillOf,
    nextStepsView: nextStepsView, hideStep: hideStep, STEP_HIDE_MS: STEP_HIDE_MS, // 12-24 次の一手
    liveActionPoints: liveActionPoints, batchOptions: batchOptions, huntBatchOptions: huntBatchOptions, healView: healView, huntBatchView: huntBatchView, worldShareText: worldShareText, pendingItems: pendingItems, offlineSummary: offlineSummary, logItems: logItems,
    questNote: questNote, questNextText: questNextText, questTierName: questTierName, actionLists: actionLists, actionResultText: actionResultText, towerView: towerView, policyName: policyName,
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
