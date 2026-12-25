/*
 * セプティネント 画面（段階① 工程9：見本どおりの本番の画面）
 * - 決まりごとは logic.js（テストあり）。ここは DOM とネットだけ。
 * - サーバーの値は textContent で入れる（HTML として入れない）。SVG は createElementNS と属性だけ。
 * - パスワードは自分では保存しない（ログイン状態の保存は supabase-js に任せる）。
 * - チャット（工程10）：発言・フレンドは septinent-api、新しい発言は Supabase Realtime（postgres_changes）で受け取る。
 */
(function () {
  'use strict';
  var CFG = window.SEPTINENT_CONFIG;
  var W = window.SeptinentWeb;
  var E = window.Septinent;
  var SVGNS = 'http://www.w3.org/2000/svg';
  var $ = function (id) { return document.getElementById(id); };

  var VIEWS = ['loading', 'error', 'login', 'name', 'create', 'nextLife', 'home'];
  function showOnly(view) {
    VIEWS.forEach(function (v) { var x = $('view-' + v); if (x) x.hidden = v !== view; });
  }

  if (!CFG || !W || !E || !window.supabase || typeof window.supabase.createClient !== 'function') {
    showOnly('error');
    $('error-text').textContent = '読み込みに失敗しました。ページを開き直してください。';
    return;
  }

  var sb = window.supabase.createClient(CFG.supabaseUrl, CFG.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  function freshCaches() {
    return { board: null, boardLoaded: false, npcs: null, npcsFor: null, npcCheck: {}, lastResult: {}, policyDraft: null, adDraft: null,
      custody: {}, boardNote: '',
      // 12-20 段階② バッチ1：戦いの結果（ページごとに最後の1回）・作戦の下書き・狩り場の選択・店の品
      lastBattle: {}, stratDraft: null, huntArea: null, shop: null, shopFor: null, shopSlot: 'weapon',
      // 12-20 段階② バッチ2：技の下書き・師匠の一覧（master_list の result）・申し込みの入力
      techDraft: null, masters: null, mastersReq: 0, masterKind: 'martial', masterDisplay: '',
      // 12-20 段階② バッチ3：決闘の相手・見込み・賭け・今回だけの作戦・設定の下書き・記録・ギルドの一覧
      duelInput: '', duelTarget: null, duelPreview: null, duelPreviewFor: null, duelPreviewErr: null, duelStake: false, duelOnce: null,
      duelSettingsDraft: null, duelHistory: null, duelHistoryErr: null, duelHistoryLoading: false, duelOpen: {},
      guildList: null, guildsErr: null, guildsLoading: false, guildRooms: null };
  }
  var state = {
    authReady: false, session: null, open: null, openError: null, lastOpenMs: null, userId: null,
    reports: [], ui: W.initialUi(), acting: false, scrollKey: null, charId: null,
    create: { continent: null, race: null, sex: null },
    next: { charId: null, step: null, continent: null, race: null, heirs: null, heirsTried: false },
    c: freshCaches(), chatRoom: 'server', ceremonyPending: false
  };
  var timer = null, noticeTimer = null, noticeKind = null;

  /* ---------------- 小さな道具 ---------------- */
  function clear(x) { while (x.firstChild) x.removeChild(x.firstChild); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, String(attrs[k])); });
    return e;
  }
  function setMsg(id, text, kind) { var x = $(id); x.textContent = text || ''; x.className = 'msg pad' + (kind ? ' ' + kind : ''); }
  function setBusy(on, ids) { (ids || []).forEach(function (id) { var b = $(id); if (b) b.disabled = !!on; }); }
  // 上に出るお知らせ。kind：'conn'（通信の失敗。次に成功したら消す）/ 'ok' / 'error'（数秒で消える）
  function setNotice(text, kind, ms) {
    var n = $('notice');
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
    n.textContent = text || '';
    n.className = 'notice' + (kind === 'ok' ? ' ok' : (kind === 'error' ? ' error' : ''));
    n.hidden = !text;
    noticeKind = text ? (kind || 'info') : null;
    if (text && ms) noticeTimer = setTimeout(function () { setNotice(''); }, ms);
  }
  function toast(text, kind) { setNotice(text, kind || 'ok', kind === 'error' ? 7000 : 4500); }

  // 一覧の部品（見本の .sec / .grp / .li）
  function sec(parent, text) { var p = el('p', 'sec', text); parent.appendChild(p); return p; }
  function grp(parent, cls) { var g = el('div', 'grp' + (cls ? ' ' + cls : '')); parent.appendChild(g); return g; }
  function row(g, o) {
    var r = el(o.onClick ? 'button' : (o.tag || 'div'), 'li' + (o.tall ? ' tall' : '') + (o.danger ? ' danger' : '') + (o.cls ? ' ' + o.cls : '')
      + (o.pill || o.hot ? ' li-hot' : '')); // 12-24 案C：札（数の印）が付いている行はふちを差し色に
    if (o.onClick) { r.type = 'button'; r.addEventListener('click', o.onClick); if (o.disabled) r.disabled = true; }
    var ric = o.ic ? rowcIcon(r, o.ic) : null; // 12-24 案C：左の小さな絵
    if (o.sub) {
      var m = el('span', 'li-main');
      if (o.when) m.appendChild(el('span', 'when', o.when));
      m.appendChild(el('span', null, o.label));
      var sb = el('span', 'mut');
      if (o.fx && o.fx.length) sb.appendChild(rowcFx(o.fx)); // 12-24 案C：伸びる能力・銀貨の小さなアイコン
      sb.appendChild(document.createTextNode(o.sub));
      m.appendChild(sb);
      r.appendChild(m);
    } else r.appendChild(el('span', null, o.label));
    if (o.value !== undefined && o.value !== null && o.value !== '') r.appendChild(el('span', 'v' + (o.valueCls ? ' ' + o.valueCls : ''), o.value));
    if (o.pill) { var v = el('span', 'v'); v.appendChild(el('span', 'pill strong', o.pill)); r.appendChild(v); }
    if (o.mark !== undefined) r.appendChild(el('span', 'mark', o.mark ? '✓' : ''));
    if (o.extra) r.appendChild(o.extra);
    if (o.onClick && o.chevron !== false) r.appendChild(el('span', 'chev', '›'));
    g.appendChild(r);
    if (ric) rowcArt(ric, o.ic); // 画面に入れてから絵を探す（まとめが読めていると、すぐ描くため）
    return r;
  }
  /* ---- 12-24 案C 一覧を札に：行の左の小さな絵・伸びるもののアイコン。決まりは logic.js の W.rowc ----
   * 今ある小さな絵（ic-*）はすぐ出す。まとめの絵（row:<名前> など）は visArt で探し、見つかるまでは CSS の代わりの丸（row-ph）のまま */
  function rowcIcon(r, spec) {
    var t = el('i', 'row-ic' + (spec.cls ? ' ' + spec.cls : ' vis-art' + (spec.ph ? ' row-ph' : '')));
    t.setAttribute('aria-hidden', 'true');
    r.appendChild(t);
    r.classList.add('has-ic');
    return t;
  }
  function rowcArt(t, spec) {
    if (spec.keys && V) visArt(t, spec.keys, { fy: 0.5, small: true, ok: function () { t.classList.remove('row-ph'); } });
  }
  function rowcFx(fx) {
    var s = el('span', 'row-fx');
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', W.rowc.effectsLabel(fx));
    fx.forEach(function (x) { var i = icon(x.cls + ' row-fx-ic'); i.title = x.label; s.appendChild(i); });
    return s;
  }
  // 行の絵の中身を変える値（志・職業・ギルド・勢力）
  function rowcCtx() {
    var o = state.open, ch = o && o.character, x = { path: ch ? ch.path : null };
    if (o && o.prof) x.profId = o.prof.main || o.prof.side || null;
    if (o && o.guild && o.guild.guildId) x.guildId = o.guild.guildId;
    try { var cr = W.crafterOf(o); if (cr) x.crafterId = cr.profId; } catch (e) { /* なければ職業の絵 */ }
    try {
      var fv = state.c.s3 && state.c.s3.fac && W.factionsView ? W.factionsView(state.c.s3.fac, o, Date.now()) : null;
      var mm = fv && fv.factions ? fv.factions.filter(function (f) { return f.member; })[0] : null;
      if (mm) x.factionId = mm.id;
    } catch (e) { /* なければ勢力の行の絵 */ }
    return x;
  }
  function rowcIc(id, ctx) { return W.rowc ? W.rowc.icon(id, ctx) : null; }
  function textRow(g, when, text) {
    var r = el('div', 'li tall col');
    if (when) r.appendChild(el('span', 'when', when));
    r.appendChild(el('span', null, text));
    g.appendChild(r);
    return r;
  }
  function btn(label, onClick, cls) {
    var b = el('button', 'btn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.disabled = state.acting;
    b.addEventListener('click', onClick);
    return b;
  }
  function miniBtn(label, onClick, primary) { return btn(label, onClick, 'mini' + (primary ? ' pri' : '')); }
  function btns(list) { var s = el('span', 'btns'); list.forEach(function (b) { s.appendChild(b); }); return s; }
  function note(parent, text) { var p = el('p', 'note', text); parent.appendChild(p); return p; }
  function later(parent, text, tag) {
    var d = el('div', 'later');
    d.appendChild(el('span', 'pill', tag || '段階②から'));
    d.appendChild(document.createTextNode(text));
    parent.appendChild(d);
    return d;
  }
  function padBox(parent, cls) { var d = el('div', 'pad' + (cls ? ' ' + cls : '')); parent.appendChild(d); return d; }

  /* ---------------- 下から出る選択 ---------------- */
  // o = { title, text, options: [{ label, run, primary }], note, cancel（「やめる」を付けるか。既定 true） }
  function openSheet(o) {
    $('sheet-title').textContent = o.title || '';
    $('sheet-text').textContent = o.text || '';
    $('sheet-text').hidden = !o.text;
    $('sheet-note').textContent = o.note || '';
    var box = $('sheet-opts');
    clear(box);
    (o.options || []).forEach(function (op) {
      var b = el('button', 'btn' + (op.primary ? ' pri' : ''), op.label);
      b.type = 'button';
      b.addEventListener('click', function () { closeSheet(); if (op.run) op.run(); });
      box.appendChild(b);
    });
    if (o.cancel !== false) {
      var c = el('button', 'btn link', 'やめる');
      c.type = 'button';
      c.addEventListener('click', closeSheet);
      box.appendChild(c);
    }
    $('sheet').hidden = false;
  }
  function closeSheet() { $('sheet').hidden = true; }
  // 新しい家名を入れるシート（名前と同じ決まり：10文字以下・# なし。使えない言葉はサーバーが確かめる）
  function newFamilyNameSheet(title, run) {
    openSheet({ title: title, text: '新しい家名を入れてください（10文字以下）。', options: [] });
    var box = $('sheet-opts'), input = el('input', 'in');
    input.type = 'text'; input.autocomplete = 'off'; input.setAttribute('aria-label', '新しい家名');
    var ok = el('button', 'btn pri', 'この家名にする');
    ok.type = 'button';
    ok.addEventListener('click', function () {
      var chk = W.checkName(input.value);
      if (!chk.ok) { $('sheet-note').textContent = chk.errors[0].replace('名前', '家名'); return; }
      closeSheet(); run(chk.name);
    });
    box.insertBefore(ok, box.firstChild);
    box.insertBefore(input, ok);
    input.focus();
  }
  function confirmSheet(title, text, label, run) { openSheet({ title: title, text: text, options: [{ label: label, primary: true, run: run }] }); }
  $('sheet-backdrop').addEventListener('click', closeSheet);

  /* ---------------- サーバー（septinent-api） ---------------- */
  function ApiErr(code, message, status) { this.code = code; this.message = message; this.status = status; }
  async function api(action, params) {
    var got = await sb.auth.getSession();
    var token = got && got.data && got.data.session ? got.data.session.access_token : null;
    if (!token) throw new ApiErr('unauthorized', null, 401);
    var res;
    try {
      res = await fetch(CFG.supabaseUrl + CFG.apiPath, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token, 'apikey': CFG.publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: action, params: params || {} })
      });
    } catch (e) { throw new ApiErr('network', null, 0); }
    var body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok || !body || body.ok === false) throw new ApiErr(body && body.error, body && body.message, res.status);
    return body;
  }
  function errText(e) { return e instanceof ApiErr ? W.apiErrorMessage(e.code, e.message, e.status) : W.apiErrorMessage('internal', null, 500); }

  // 呼び出しは1つずつ（open と操作の返事が入れ違って古い中身に戻らないように）
  var chain = Promise.resolve();
  function enqueue(fn) { var p = chain.then(fn); chain = p.then(function () {}, function () {}); return p; }

  // どの操作の返事にも player・character・status・world がある → 今の中身として使う
  function applyResponse(r) {
    if (!r) return;
    if (!r.player) { state.open = r; return; } // 名前がまだ（needsName）
    state.reports = W.mergeReports(state.reports, r);
    var cid = r.character ? r.character.charId : null;
    if (cid !== state.charId) { state.charId = cid; state.c = freshCaches(); }
    if (state.open) ['dealsWaiting', 'band', 'bandInvites'].forEach(function (k) { if (r[k] === undefined) r[k] = state.open[k]; }); // 12-24 軽い返事には入らないので、前の値を残す
    state.open = r;
    s3bApply(r); // 12-23 段階③ まとまり②：届いているトレードの数・受け取り待ちの知らせ
  }

  function doOpen() {
    if (!state.session) return Promise.resolve();
    return enqueue(async function () {
      try {
        applyResponse(await api('open'));
        state.openError = null;
        state.lastOpenMs = Date.now();
        if (noticeKind === 'conn') setNotice('');
        s3bPayoutToast(false); // 12-23 段階③ まとまり②
      } catch (e) {
        state.openError = errText(e);
        if (state.open) setNotice(state.openError, 'conn'); // 2回目以降の失敗は、今の画面のまま上に出す
      }
      render();
    });
  }

  // 操作（ボタン）。opts = { done(r), fail(e) }。同時に2つは動かさない
  function act(action, params, opts) {
    opts = opts || {};
    if (state.acting) return Promise.resolve(null);
    state.acting = true;
    render();
    return enqueue(async function () {
      try {
        var r = await api(action, params);
        applyResponse(r);
        if (opts.done) opts.done(r);
        s3bPayoutToast(true); // 12-23 段階③ まとまり②
        return r;
      } catch (e) {
        if (opts.fail) opts.fail(e); else toast(errText(e), 'error');
        return null;
      } finally {
        state.acting = false;
        render();
      }
    });
  }

  function startTimer() {
    if (timer) return;
    var iv = CFG.openIntervalMs || W.OPEN_INTERVAL_MS;
    timer = setInterval(function () {
      if (W.shouldRefresh(state.lastOpenMs, Date.now(), iv)) doOpen();
      else if (W.decideView(state) === 'home') renderBar();
    }, 30 * 1000);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.session && W.shouldRefresh(state.lastOpenMs, Date.now(), CFG.openIntervalMs)) doOpen();
  });

  /* ---------------- 画面の描き直し ---------------- */
  function render() {
    var view = W.decideView(state);
    showOnly(view);
    if (window.SeptinentW2D && window.SeptinentW2D.on()) window.SeptinentW2D.view(view); // 横画面の2D（w2d.js）
    if (window.SeptinentFeel) window.SeptinentFeel.view(view); // 12-24 アプリらしく（案3）：始まりの画面
    ebChapTrack(); // 12-24 案B：人生の区切り
    fxEdgeRender(view === 'home' ? state.open : null); // 12-24 案D：状態のふち
    if (view !== 'home' && rw && rw.cur) rwClose(); // 12-24 結果の帯（本人「2」）：ホームを離れたら帯は消す
    if (view === 'error') $('error-text').textContent = state.openError || '';
    if (view === 'create') renderCreate();
    if (view === 'nextLife') renderNextLife();
    if (view === 'home') renderApp();
    if (view !== 'home' && chat.open) { chat.open = false; $('chat').hidden = true; }
    syncSubs();
    if (view === 'login' || view === 'loading' || view === 'error') closeSheet();
    if (state.session && view !== 'login') startTimer(); else stopTimer();
  }

  /* ---------------- ログイン ---------------- */
  sb.auth.onAuthStateChange(function (event, session) {
    // この中で supabase の関数を待つと止まることがあるので、外に出してから動かす
    setTimeout(function () {
      var uid = session && session.user ? session.user.id : null;
      var changedUser = uid !== state.userId;
      state.authReady = true;
      state.session = session || null;
      state.userId = uid;
      if (!session) { resetPlayer(); render(); return; }
      if (changedUser) resetPlayer();
      render();
      if (changedUser) doOpen();
    }, 0);
  });
  function resetPlayer() {
    state.open = null; state.openError = null; state.lastOpenMs = null; state.reports = []; state.charId = null;
    state.ui = W.initialUi(); state.c = freshCaches(); state.create = { continent: null, race: null, sex: null };
    state.next = { charId: null, step: null, continent: null, race: null, heirs: null, heirsTried: false };
    state.ceremonyPending = false;
    resetChat();
  }
  function resetChat() {
    if (!chat) return;
    dropChannel(chat.roomChan); dropChannel(chat.friendChan);
    $('chat').hidden = true;
    chat = freshChat();
    renderBadge();
  }

  // メールのリンクから戻ってきたときのエラー（期限切れなど）
  (function () {
    var m = W.authErrorFromUrl(location.href);
    if (m) {
      setMsg('login-msg', m, 'error');
      history.replaceState(null, '', W.redirectUrl(location.href));
    }
  })();

  // 12-19 ホーム画面に追加して開いたか（全画面）。Safariで開いたiPhoneには追加の案内を出す。
  //   ホーム画面のアプリはSafariとログインが別なので、メールのリンクより「パスワードでログイン」を先に出す。
  (function () {
    var standalone = window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (standalone) {
      document.documentElement.classList.add('standalone');
      $('form-password').hidden = false;
      $('btn-show-password').setAttribute('aria-expanded', 'true');
    } else if (ios) {
      $('install-hint').hidden = false;
    }
  })();

  var LOGIN_BTNS = ['btn-signin', 'btn-signup', 'btn-magic'];
  function loginFields() { return { em: W.checkEmail($('login-email').value), pw: W.checkPassword($('login-password').value) }; }

  $('btn-show-password').addEventListener('click', function () {
    var f = $('form-password'), open = f.hidden;
    f.hidden = !open;
    this.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) { if (!$('login-email').value) $('login-email').value = $('magic-email').value; $('login-email').focus(); }
  });

  $('form-password').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var f = loginFields();
    if (!f.em.ok) return setMsg('login-msg', f.em.error, 'error');
    if (!f.pw.ok) return setMsg('login-msg', f.pw.error, 'error');
    setBusy(true, LOGIN_BTNS); setMsg('login-msg', 'ログインしています…');
    try {
      var r = await sb.auth.signInWithPassword({ email: f.em.email, password: $('login-password').value });
      if (r.error) setMsg('login-msg', W.authErrorMessage(r.error), 'error');
      else { setMsg('login-msg', ''); $('login-password').value = ''; }
    } catch (e) { setMsg('login-msg', W.authErrorMessage(e), 'error'); }
    finally { setBusy(false, LOGIN_BTNS); }
  });

  $('btn-signup').addEventListener('click', async function () {
    var f = loginFields();
    if (!f.em.ok) return setMsg('login-msg', f.em.error, 'error');
    if (!f.pw.ok) return setMsg('login-msg', f.pw.error, 'error');
    setBusy(true, LOGIN_BTNS); setMsg('login-msg', '登録しています…');
    try {
      var r = await sb.auth.signUp({ email: f.em.email, password: $('login-password').value,
        options: { emailRedirectTo: W.redirectUrl(location.href) } });
      if (r.error) { setMsg('login-msg', W.authErrorMessage(r.error), 'error'); return; }
      $('login-password').value = '';
      var out = W.signUpOutcome(r.data);
      if (out === 'signed_in') setMsg('login-msg', '');
      else if (out === 'already_registered') setMsg('login-msg', W.authErrorMessage({ code: 'user_already_exists' }), 'error');
      else setMsg('login-msg', '確認のメールを送りました。メールのリンクを開くと登録が終わります（届かないときは迷惑メールも見てください）。', 'ok');
    } catch (e) { setMsg('login-msg', W.authErrorMessage(e), 'error'); }
    finally { setBusy(false, LOGIN_BTNS); }
  });

  $('form-magic').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var em = W.checkEmail($('magic-email').value);
    if (!em.ok) return setMsg('login-msg', em.error, 'error');
    setBusy(true, LOGIN_BTNS); setMsg('login-msg', 'リンクを送っています…');
    try {
      var r = await sb.auth.signInWithOtp({ email: em.email, options: { emailRedirectTo: W.redirectUrl(location.href) } });
      if (r.error) setMsg('login-msg', W.authErrorMessage(r.error), 'error');
      else setMsg('login-msg', 'ログイン用のリンクをメールで送りました。この端末でメールのリンクを開いてください。', 'ok');
    } catch (e) { setMsg('login-msg', W.authErrorMessage(e), 'error'); }
    finally { setBusy(false, LOGIN_BTNS); }
  });

  async function logout() {
    stopTimer();
    try { await sb.auth.signOut(); } catch (e) { /* 手元のログイン状態は消える */ }
    setNotice('');
    closeSheet();
    state.session = null; state.userId = null;
    resetPlayer();
    render();
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-logout]'), function (b) { b.addEventListener('click', logout); });
  $('btn-retry').addEventListener('click', function () { state.openError = null; render(); doOpen(); });

  /* ---------------- 名前 ---------------- */
  $('name-input').addEventListener('input', function () {
    $('name-count').textContent = String(Array.from(this.value.trim()).length);
  });
  $('form-name').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var v = W.checkName($('name-input').value);
    if (!v.ok) return setMsg('name-msg', v.errors.join(' / '), 'error');
    setBusy(true, ['btn-name']); setMsg('name-msg', '決めています…');
    try {
      var r = await enqueue(function () { return api('claim_name', { name: v.name }); });
      setMsg('name-msg', '');
      toast('あなたの名前は「' + r.player.display + '」に決まりました。');
      await doOpen();
    } catch (e) { setMsg('name-msg', errText(e), 'error'); }
    finally { setBusy(false, ['btn-name']); }
  });

  /* ---------------- 大陸と種族の選び方（キャラ作り・転生・孤児で同じ） ---------------- */
  // 12-20 生まれる場所を表紙型に：上に選んだ大陸の大きな絵と紙の札、大陸と種族は横にすべらせるカード、下に選んだ種族の説明
  var pickScroll = {};
  function pickRow(box, key) {
    var r = el('div', 'pick-row');
    r.setAttribute('role', 'group');
    box.appendChild(r);
    r.addEventListener('scroll', function () { pickScroll[key] = r.scrollLeft; });
    setTimeout(function () { if (pickScroll[key]) r.scrollLeft = pickScroll[key]; }, 0);
    return r;
  }
  function pickCard(row, on, onClick) {
    var b = el('button', 'pick-card' + (on ? ' on' : ''));
    b.type = 'button';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.addEventListener('click', onClick);
    row.appendChild(b);
    return b;
  }
  function elementOf(cid) {
    var elId = E.CONTINENT_ELEMENT ? E.CONTINENT_ELEMENT[cid] : null;
    return elId && E.ELEMENTS ? E.ELEMENTS.filter(function (x) { return x.id === elId; })[0] : null;
  }
  function renderPlacePicker(box, sel, onChange, withSex) {
    var conts = W.continentOptions(E);
    var cur = conts.filter(function (c) { return c.id === sel.continent; })[0] || null;
    // 上の大きな絵と札
    var hero = el('div', 'place-hero');
    var ca = cur ? W.continentArt(cur.id) : null;
    if (ca) hero.style.backgroundImage = 'linear-gradient(rgba(18,14,12,.1), rgba(18,14,12,.55)), ' + artVar('art/bg_' + ca + '.jpg');
    var plate = el('div', 'cover-plate');
    if (cur) {
      var elm = elementOf(cur.id);
      plate.appendChild(el('p', 'cover-name', cur.name));
      plate.appendChild(el('p', 'cover-line', (elm ? elm.name + '・' : '') + cur.terrain));
      plate.appendChild(el('p', 'cover-meta', cur.strength));
    } else {
      plate.appendChild(el('p', 'cover-name', '大陸を選ぶ'));
      plate.appendChild(el('p', 'cover-line', window.SeptinentW2D && window.SeptinentW2D.on() ? '右のカードから選べます。' : '下のカードを横にすべらせて選べます。'));
    }
    hero.appendChild(plate);
    box.appendChild(hero);
    // 大陸のカード
    sec(box, '大陸');
    var r1 = pickRow(box, 'continent');
    conts.forEach(function (c) {
      var b = pickCard(r1, sel.continent === c.id, function () { if (sel.continent !== c.id) { sel.continent = c.id; sel.race = null; pickScroll.race = 0; } onChange(); });
      var pic = el('span', 'pick-pic land');
      var a = W.continentArt(c.id);
      if (a) pic.style.backgroundImage = artVar('art/bg_' + a + '.jpg');
      b.appendChild(pic);
      b.appendChild(el('span', 'pick-name', c.name));
      var elm = elementOf(c.id);
      b.appendChild(el('span', 'pick-sub', elm ? elm.name : ''));
    });
    if (sel.continent) {
      sec(box, '種族（' + W.continentNameOf(E, sel.continent) + 'に住む割合）');
      var races = W.raceOptions(E, sel.continent);
      var r2 = pickRow(box, 'race');
      races.forEach(function (r) {
        var b = pickCard(r2, sel.race === r.id, function () { sel.race = r.id; onChange(); });
        if (r.affinity === 'main' || r.affinity === 'bad') b.appendChild(el('span', 'pick-tag' + (r.affinity === 'bad' ? ' bad' : ''), r.affinity === 'main' ? '主要' : '相性が悪い'));
        var pic = el('span', 'pick-pic');
        var sp = W.raceCardSprite(E, r.id, sel.sex);
        if (sp) { pic.style.backgroundImage = artVar(sp.src); pic.style.backgroundPosition = (sp.col * 50) + '% ' + (sp.row * 100) + '%'; }
        b.appendChild(pic);
        b.appendChild(el('span', 'pick-name', r.name));
        b.appendChild(el('span', 'pick-sub', r.shareText));
      });
      var picked = races.filter(function (r) { return r.id === sel.race; })[0];
      var info = el('div', 'pick-info');
      if (picked) {
        info.appendChild(el('p', 'pick-info-h', picked.name));
        if (picked.power) info.appendChild(el('p', 'pick-info-l', '◆ 「' + picked.power.name + '」' + picked.power.text));
        info.appendChild(el('p', 'pick-info-l', '◆ 寿命 約' + picked.lifespan + '年'));
        info.appendChild(el('p', 'pick-info-l', '◆ この大陸に住む割合 ' + picked.shareText));
      } else {
        info.appendChild(el('p', 'pick-info-l', '種族のカードを選ぶと、得意なことと寿命がここに出ます。'));
      }
      box.appendChild(info);
    }
    if (withSex) {
      sec(box, '性別');
      var seg = el('div', 'pick-seg');
      [['male', '男'], ['female', '女']].forEach(function (s) {
        var b = el('button', 'pick-segb' + (sel.sex === s[0] ? ' on' : ''), s[1]);
        b.type = 'button';
        b.setAttribute('aria-pressed', sel.sex === s[0] ? 'true' : 'false');
        b.addEventListener('click', function () { sel.sex = s[0]; onChange(); });
        seg.appendChild(b);
      });
      box.appendChild(seg);
    }
  }

  /* ---------------- キャラ作り ---------------- */
  function renderCreate() {
    $('create-player').textContent = state.open && state.open.player ? 'あなた：' + state.open.player.display : '';
    var box = $('create-body');
    var keep = document.scrollingElement ? document.scrollingElement.scrollTop : 0;
    clear(box);
    renderPlacePicker(box, state.create, renderCreate, true);
    if (document.scrollingElement) document.scrollingElement.scrollTop = keep;
    $('btn-create').disabled = state.acting;
  }
  $('btn-create').addEventListener('click', function () {
    var choice = { continent: state.create.continent, race: state.create.race, sex: state.create.sex };
    var chk = W.checkCreateChoice(E, choice);
    if (!chk.ok) return setMsg('create-msg', chk.errors.join(' / '), 'error');
    setMsg('create-msg', '生まれています…');
    act('start_character', choice, {
      done: function (r) {
        setMsg('create-msg', ''); state.ceremonyPending = true; state.ui = W.initialUi();
        // 12-20 段階② バッチ1：アカウントの最初のキャラだけ、始めの銀貨（welcome）
        var wc = r && r.result && r.result.welcome;
        if (wc && wc.grant) toast('始めの銀貨' + W.fmtInt(wc.grant) + 'を受け取った。');
      },
      fail: function (e) { setMsg('create-msg', errText(e), 'error'); }
    });
  });

  /* ---------------- 亡くなったあと（次の人生） ---------------- */
  function renderNextLife() {
    var box = $('next-body'), ch = state.open.character, n = state.next;
    if (n.charId !== ch.charId) { state.next = n = { charId: ch.charId, step: null, continent: null, race: null, heirs: null, heirsTried: false }; }
    clear(box);
    if (n.step === 'rebirth' || n.step === 'orphan') return renderNextPlace(box, n);
    var h = W.deathHeadline(E, ch);
    var head = el('div', 'death-head');
    head.appendChild(el('p', 'mut', h.when));
    head.appendChild(el('h1', 'ttl2', h.title));
    head.appendChild(el('p', 'mut', h.sub));
    box.appendChild(head);
    if (W.tomb && ebTomb(box, ch)) head.classList.add('has-tomb'); // 12-24 案B：墓碑（下の選択肢はそのまま）
    if (n.heirs === null) {
      if (!n.heirsTried && !state.acting) {
        n.heirsTried = true;
        act('heir_candidates', {}, {
          done: function (r) { n.heirs = (r.result && r.result.candidates) || []; },
          fail: function (e) { setMsg('next-msg', errText(e), 'error'); }
        });
      }
      note(box, n.heirsTried ? '子の一覧を読んでいます…' : '');
      if (n.heirsTried && !state.acting) {
        var p0 = padBox(box);
        p0.appendChild(btn('子の一覧をもう一度読む', function () { n.heirsTried = false; renderNextLife(); }));
      }
      return;
    }
    var v = W.nextLifeChoices(E, ch, n.heirs);
    sec(box, '子孫に移る（銀貨の' + v.descendantShareText + 'を受け継ぐ）');
    var g = grp(box);
    if (!v.heirs.length) row(g, { label: '移れる子はいません' });
    v.heirs.forEach(function (hh) {
      row(g, { label: hh.name, sub: hh.note, tall: true, disabled: !hh.usable || state.acting,
        onClick: hh.usable ? function () {
          confirmSheet(hh.name + 'に移る', '子孫として次の人生を始めます。' + (hh.useGrowthItem ? '成長の秘薬を1つ使い、12歳にします。' : '') + 'あとから選び直せません。',
            'この子に移る', function () { chooseNext(W.nextLifeParams('heir', { personId: hh.personId, useGrowthItem: hh.useGrowthItem })); });
        } : null });
    });
    if (v.anyEligible) {
      row(g, { label: 'おまかせ（能力の合計がいちばん高い子）', disabled: state.acting, onClick: function () {
        confirmSheet('おまかせで子孫に移る', '12歳以上の子のうち、能力の合計がいちばん高い子に移ります。あとから選び直せません。', 'おまかせで移る',
          function () { chooseNext(W.nextLifeParams('auto')); });
      } });
    }
    if (v.showOrphan) {
      sec(box, '孤児として生まれ変わる（子孫の扱い）');
      var g2 = grp(box);
      row(g2, { label: '種族と大陸を選ぶ', disabled: state.acting, onClick: function () { n.step = 'orphan'; n.continent = null; n.race = null; renderNextLife(); } });
    }
    sec(box, '転生する（能力の一部と銀貨' + v.rebirthShareText + '）');
    var g3 = grp(box);
    row(g3, { label: '種族と大陸を選び直す', disabled: state.acting, onClick: function () { n.step = 'rebirth'; n.continent = null; n.race = null; renderNextLife(); } });
    var p = padBox(box, 'top-gap');
    p.appendChild(btn('ログアウト', logout, 'link'));
  }
  function renderNextPlace(box, n) {
    var back = el('div', 'flow-back');
    back.appendChild(btn('‹ 戻る', function () { n.step = null; renderNextLife(); }));
    box.appendChild(back);
    box.appendChild(el('h1', 'ttl', n.step === 'rebirth' ? '転生する場所' : '孤児として生まれる場所'));
    note(box, n.step === 'rebirth' ? '新しい命として12歳から始まります。能力の一部と銀貨の一部を受け継ぎます。' : '継ぐ子がいないので、孤児として12歳から始まります。');
    renderPlacePicker(box, n, renderNextLife, false);
    var p = padBox(box, 'top-gap');
    var b = btn(n.step === 'rebirth' ? 'ここに転生する' : 'ここで生まれ変わる', function () {
      if (!n.continent || !n.race) return setMsg('next-msg', '大陸と種族を選んでください', 'error');
      setMsg('next-msg', '');
      var label = W.continentNameOf(E, n.continent) + 'の' + W.raceNameOf(E, n.race);
      confirmSheet(label + 'として生まれる', 'あとから選び直せません。', '始める', function () {
        chooseNext(W.nextLifeParams(n.step === 'rebirth' ? 'rebirth' : 'orphan', { continent: n.continent, race: n.race }));
      });
    }, 'pri');
    p.appendChild(b);
  }
  function chooseNext(params) {
    setMsg('next-msg', '次の人生を始めています…');
    act('choose_next_life', params, {
      done: function () { setMsg('next-msg', ''); state.ceremonyPending = true; state.ui = W.initialUi(); toast('次の人生が始まりました。'); },
      fail: function (e) { setMsg('next-msg', errText(e), 'error'); }
    });
  }

  /* ===== 12-24 見た目の強化（絵・地図・動き）ここから =====
   * 絵は使うときに初めて art/packs/manifest.js を読む（最初の表示は遅くしない）。まとめ絵（webp）は、その絵を出すときに読む。
   * 絵がない・読めないときは何も出さない（空の箱も出さない）。動きは CSS（transform と opacity）。「視差効果を減らす」設定では CSS 側で止める。
   * 決まりごとは logic.js の W.vis（テストあり）。
   */
  var V = W.vis || null;
  var vis = { man: null, manState: 'none', pending: [], loaded: {}, prevUi: null, lastKey: null, hud: {}, hudChar: null, tw: {},
    prevCh: null, prevForm: undefined, stageSig: null, queue: [], navT: null, mapSel: null };
  var visRM = (function () { try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } })();
  var visRaf = typeof window.requestAnimationFrame === 'function' ? function (f) { return window.requestAnimationFrame(f); } : null;
  function visManifest(cb) {
    if (!vis.man && window.SeptinentArt && window.SeptinentArt.items) { vis.man = window.SeptinentArt; vis.manState = 'ready'; }
    if (vis.man) { if (cb) cb(vis.man); return; }
    if (vis.manState === 'failed') return;
    if (cb) vis.pending.push(cb);
    if (vis.manState === 'loading') return;
    vis.manState = 'loading';
    var s = document.createElement('script');
    s.src = 'art/packs/manifest.js';
    s.async = true;
    s.onload = function () {
      vis.man = window.SeptinentArt && window.SeptinentArt.items ? window.SeptinentArt : null;
      vis.manState = vis.man ? 'ready' : 'failed';
      var p = vis.pending; vis.pending = [];
      if (vis.man) p.forEach(function (f) { try { f(vis.man); } catch (e) { /* 絵は飾りなので止めない */ } });
    };
    s.onerror = function () { vis.manState = 'failed'; vis.pending = []; };
    document.head.appendChild(s);
  }
  // box に keys の最初にある絵を出す。o = { fy, aspect（箱の縦横比を絵に合わせる）, ok(a), miss() }
  function visArt(box, keys, o) {
    o = o || {};
    if (!V || !box) return;
    var list = (keys || []).filter(Boolean);
    if (!list.length) { if (o.miss) o.miss(); return; }
    visManifest(function (man) {
      if (!box.isConnected || (o.still && !o.still())) return;
      var a = o.small && V.artPickSmall ? V.artPickSmall(man, list) : V.artPick(man, list); // 12-24 小さな札は小さな写し（events_s など）
      if (!a) { if (o.miss) o.miss(); return; }
      box.classList.add('vis-ok');
      if (o.aspect) box.style.aspectRatio = a.item.w + ' / ' + a.item.h;
      visPaint(box, a, o.fy);
      if (o.ok) o.ok(a);
    });
  }
  function visPaint(box, a, fy) {
    var fit = V.artFit(a, box.clientWidth, box.clientHeight, fy);
    box._visArt = { a: a, fy: fy };
    box.style.backgroundImage = a.bg;
    box.style.backgroundSize = fit.size;
    box.style.backgroundPosition = fit.pos;
    box.style.backgroundRepeat = 'no-repeat';
    box.setAttribute('data-art', a.key);
    var url = a.file;
    if (!url || vis.loaded[url]) { box.classList.add('vis-ready'); return; }
    var img = new Image();
    img.onload = function () { vis.loaded[url] = true; box.classList.add('vis-ready'); };
    img.src = url;
  }
  // 小さな絵（一覧の顔・紋章・挿絵）。絵がなければ消える
  function visThumb(parent, keys, cls, first, fy, small) {
    if (!V || !parent) return null;
    var t = el('i', 'vis-thumb vis-art' + (cls ? ' ' + cls : ''));
    t.setAttribute('aria-hidden', 'true');
    if (first && parent.firstChild) parent.insertBefore(t, parent.firstChild); else parent.appendChild(t);
    visArt(t, keys, { fy: fy === undefined ? 0.15 : fy, small: !!small, miss: function () { if (t.parentNode) t.parentNode.removeChild(t); } });
    return t;
  }
  function visRepaintAll() {
    Array.prototype.forEach.call(document.querySelectorAll('.vis-art[data-art]'), function (b) { if (b._visArt) visPaint(b, b._visArt.a, b._visArt.fy); });
  }
  var visResizeT = null;
  window.addEventListener('resize', function () { clearTimeout(visResizeT); visResizeT = setTimeout(visRepaintAll, 200); });
  document.addEventListener('visibilitychange', function () { var r = $('root'); if (r) r.classList.toggle('vis-paused', !!document.hidden); });
  // 押したところから墨がにじむ・決定ボタンは筆が走る
  document.addEventListener('pointerdown', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('.btn') : null;
    if (!b || b.disabled || visRM) return;
    var r = b.getBoundingClientRect();
    if (r.width > 0) { b.style.setProperty('--vx', Math.round((ev.clientX - r.left) / r.width * 100) + '%'); b.style.setProperty('--vy', Math.round((ev.clientY - r.top) / r.height * 100) + '%'); }
    b.classList.remove('vis-press'); void b.offsetWidth; b.classList.add('vis-press');
    setTimeout(function () { b.classList.remove('vis-press'); }, 600);
  }, true);
  // 戦いの結果に敵の絵のキーを足す（logic.js の battleResultLines を包む）
  if (V && typeof W.battleResultLines === 'function' && !W.battleResultLines.visWrapped) {
    var visBRL = W.battleResultLines;
    W.battleResultLines = function (kind, r, EE) { var b = visBRL(kind, r, EE); if (b && r) b.art = V.battleKeys(kind, r); return b; };
    W.battleResultLines.visWrapped = true;
  }

  /* ---- 上の演出の場所：背景がゆっくり動き、ページに合う絵を出す ---- */
  function visCtx() {
    var o = state.open, c = state.c, cur = W.uiCurrent(state.ui), x = { lastHunt: c.lastBattle && c.lastBattle.hunt ? c.lastBattle.hunt.art : null };
    if (c.npcs && c.npcs.length) x.npcFirst = c.npcs[0].slot;
    if (cur && cur.page === 'npc' && c.npcs) { var n = c.npcs.filter(function (y) { return y.slot === cur.arg; })[0]; if (n) { x.npcSlot = n.slot; x.npcName = n.name; } }
    if (o && o.guild && o.guild.guildId) x.guildId = o.guild.guildId;
    if (c.huntArea) x.huntArea = c.huntArea; // 12-24 飾りの絵：狩り場ごとの背景
    try {
      var fv = c.s3 && c.s3.fac && W.factionsView ? W.factionsView(c.s3.fac, o, Date.now()) : null;
      var m = fv && fv.factions ? fv.factions.filter(function (f) { return f.member; })[0] : null;
      if (m) x.factionId = m.id;
    } catch (e) { /* なければ騎士団 */ }
    return x;
  }
  function visStage() {
    if (!V || !state.open || !state.open.character) return;
    var stage = document.querySelector('#view-home .stage');
    if (!stage) return;
    var layer = $('vis-scene');
    if (!layer) {
      layer = el('div', 'vis-scene');
      layer.id = 'vis-scene';
      layer.setAttribute('aria-hidden', 'true');
      var bg0 = el('div', 'vis-bg vis-art'); bg0.id = 'vis-bg';
      var fig0 = el('div', 'vis-fig vis-art'); fig0.id = 'vis-fig';
      var cap0 = el('span', 'vis-cap'); cap0.id = 'vis-cap';
      var pet = el('div', 'vis-petals');
      for (var i = 0; i < 6; i++) pet.appendChild(el('i', 'vis-petal p' + i));
      layer.appendChild(bg0); layer.appendChild(fig0); layer.appendChild(pet); layer.appendChild(cap0);
      stage.insertBefore(layer, stage.firstChild);
    }
    var ch = state.open.character, sc = V.stageScene(state.ui, state.open, visCtx()), cont = W.continentArt(ch.continent);
    var sig = JSON.stringify([cont, sc.bg, sc.fig, sc.shape, sc.caption]);
    if (sig === vis.stageSig) return; // 同じ場面なら動きをやり直さない
    vis.stageSig = sig;
    var bg = $('vis-bg'), fig = $('vis-fig'), cap = $('vis-cap');
    function contBg() {
      bg.className = 'vis-bg vis-art vis-bg-cont'; bg._visArt = null; bg.removeAttribute('data-art');
      bg.style.backgroundImage = cont ? 'var(--art-bg_' + cont + '_jpg)' : '';
      bg.style.backgroundSize = ''; bg.style.backgroundPosition = '';
      if (cont) bg.classList.add('vis-ready');
    }
    contBg();
    cap.textContent = '';
    stage.classList.remove('vis-has-fig', 'vis-fig-figure', 'vis-fig-vignette', 'vis-fig-emblem', 'vis-has-bg');
    var still = function () { return vis.stageSig === sig; };
    if (sc.bg.length) visArt(bg, sc.bg, { fy: 0.4, still: still, ok: function () { bg.classList.remove('vis-bg-cont'); stage.classList.add('vis-has-bg'); cap.textContent = sc.caption || ''; } });
    fig.className = 'vis-fig vis-art' + (sc.shape ? ' vis-' + sc.shape : '');
    fig.style.backgroundImage = ''; fig.style.aspectRatio = ''; fig._visArt = null; fig.removeAttribute('data-art');
    fig.title = '';
    if (sc.fig.length) visArt(fig, sc.fig, { fy: 0, still: still, small: sc.shape === 'vignette', aspect: sc.shape !== 'vignette', ok: function () { stage.classList.add('vis-has-fig', 'vis-fig-' + sc.shape); } });
  }

  /* ---- 一覧が入れ替わるときの動き（前へ・戻る・タブ）と、行が順に出る ---- */
  function visQueue(f) { vis.queue.push(f); }
  function visAfterScroll(sc) {
    if (!V) return;
    var key = state.scrollKey, fresh = key !== vis.lastKey, dir = fresh ? V.navDir(vis.prevUi, state.ui) : null;
    vis.lastKey = key;
    vis.prevUi = { tab: state.ui.tab, stack: state.ui.stack.slice() };
    var q = vis.queue; vis.queue = [];
    q.forEach(function (f) { try { f(fresh && !visRM); } catch (e) { /* 飾り */ } });
    if (!fresh || visRM) return;
    var rows = sc.querySelectorAll('.li');
    for (var i = 0; i < rows.length && i < 10; i++) rows[i].style.setProperty('--vi', i);
    sc.classList.remove('vis-fwd', 'vis-back', 'vis-tab', 'vis-in');
    void sc.offsetWidth;
    sc.classList.add('vis-in');
    if (dir) sc.classList.add('vis-' + dir);
    clearTimeout(vis.navT);
    vis.navT = setTimeout(function () { sc.classList.remove('vis-fwd', 'vis-back', 'vis-tab', 'vis-in'); }, 420);
  }

  /* ---- 上の帯の数（銀貨・戦力）が動いて、増えた分が浮かぶ。階級が上がった・進化したら花びら ---- */
  function visAfterApp() {
    if (!V) return;
    var o = state.open, ch = o && o.character;
    if (!ch) return;
    var same = vis.hudChar === ch.charId;
    vis.hudChar = ch.charId;
    visHudNum('hud-silver', 'silver', ch.money, same);
    visHudNum('hud-power', 'power', W.combatPowerOf(E, ch), same);
    var form = o.evolution && o.evolution.form ? { id: o.evolution.form.id || null } : null;
    var fl = vis.prevCh ? V.flourishOf(vis.prevCh, ch, vis.prevForm, form) : null;
    vis.prevCh = { charId: ch.charId, rank: ch.rank ? { stage: ch.rank.stage, id: ch.rank.id } : null };
    vis.prevForm = form;
    if (fl) visBurst(fl === 'evolve' ? '姿が変わった' : '階級が上がった');
    if (fl && W.rw) rwShow(W.rw.fromFlourish(fl, ch, o.evolution && o.evolution.form ? o.evolution.form.name : null)); // 12-24 案A：結果の窓
  }
  function visHudNum(id, k, v, same) {
    var x = $(id);
    var prev = vis.hud[k];
    vis.hud[k] = typeof v === 'number' && isFinite(v) ? v : null;
    if (!x || !same || typeof prev !== 'number' || vis.hud[k] === null || Math.abs(prev - v) < 0.05) return;
    var d = V.deltaText(v - prev);
    if (d && x.parentNode) {
      var f = el('span', 'vis-float ' + (v > prev ? 'up' : 'down'), d);
      f.setAttribute('aria-hidden', 'true');
      x.parentNode.appendChild(f);
      setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 1400);
    }
    if (!visRaf || visRM) return;
    var t0 = null, from = prev, to = v, tok = {};
    vis.tw[k] = tok;
    var step = function (ts) {
      if (vis.tw[k] !== tok) return;
      if (t0 === null) t0 = ts;
      var t = Math.min(1, (ts - t0) / 650);
      x.textContent = W.fmtShort(t >= 1 ? to : V.tween(from, to, t));
      if (t < 1) visRaf(step);
    };
    visRaf(step);
  }
  function visBurst(text) {
    var stage = window.SeptinentW2D && window.SeptinentW2D.on() ? $('w2d') : document.querySelector('#view-home .stage');
    if (!stage || visRM) return;
    var b = el('div', 'vis-burst');
    b.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 10; i++) b.appendChild(el('i', 'vis-spark s' + i));
    b.appendChild(el('span', 'vis-burst-t', text));
    stage.appendChild(b);
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 1800);
  }
  // 数が0から目標まで数え上がる（結果の能力の変化）
  function visCount(r, diff) {
    var v = r ? r.querySelector('.v') : null;
    if (!v || typeof diff !== 'number' || !isFinite(diff)) return;
    var fin = v.textContent;
    visQueue(function (fresh) {
      if (!fresh || !visRaf) return;
      var t0 = null;
      var step = function (ts) {
        if (!v.isConnected) return;
        if (t0 === null) t0 = ts;
        var t = Math.min(1, (ts - t0) / 700);
        v.textContent = t >= 1 ? fin : W.fmtSigned(Math.round(V.tween(0, diff, t) * 10) / 10);
        if (t < 1) visRaf(step);
      };
      visRaf(step);
    });
  }

  /* ---- 出来事（留守のあいだ）：挿絵・手紙のように開く・良い知らせは金、悪い知らせは赤・祝いの飾り ---- */
  function visEventRow(tr, e, tone) {
    if (!V || !tr || !e) return;
    tr.classList.add('vis-ev');
    if (!tone) tr.classList.add('vis-ev-plain');
    visThumb(tr, V.eventKeys(e), 'vis-ev-pic', true, 0.5, true);
    var flo = V.eventFlourish(e.type);
    if (flo) tr.classList.add('vis-flourish');
    var idx = tr.parentNode ? tr.parentNode.children.length - 1 : 0;
    visQueue(function (fresh) {
      if (!fresh) return;
      tr.style.setProperty('--vl', Math.min(idx, 8));
      tr.classList.add('vis-letter');
      if (flo) for (var i = 0; i < 5; i++) tr.appendChild(el('i', 'vis-spark s' + i));
    });
  }

  /* ---- 戦いの結果に敵の絵 ---- */
  function visFoe(card, b) {
    if (!b || !b.art || !b.art.length) return;
    var t = visThumb(card, b.art, 'vis-foe', true, 0.2);
    if (t) card.classList.add('vis-has-foe');
  }

  /* ---- 人物：立ち絵の札 ---- */
  function visNpcHero(box, n) {
    if (!V || !n) return;
    var h = el('div', 'vis-npc');
    var pic = el('div', 'vis-npc-pic vis-art');
    pic.setAttribute('aria-hidden', 'true');
    h.appendChild(pic);
    var t = el('div', 'vis-npc-txt');
    t.appendChild(el('p', 'vis-npc-name', n.name + '・' + n.familyName));
    t.appendChild(el('p', 'vis-npc-role', [n.role, W.raceNameOf(E, n.race), n.rankName].filter(Boolean).join('・')));
    h.appendChild(t);
    h.hidden = true;
    box.appendChild(h);
    visArt(pic, [V.npcKey(n.slot)], { fy: 0, ok: function () { h.hidden = false; visPaint(pic, pic._visArt.a, 0); } });
  }

  /* ---- 進化：今の姿・2つの道の姿・眠っている力 ---- */
  function visEvoNow(head) {
    var ea = V ? V.evoArt(state.open, E) : null;
    if (!ea || !ea.now.length) return;
    head.classList.add('vis-evo-head');
    visThumb(head, ea.now, 'vis-evo-now', true, 0);
  }
  function visEvoPaths(box) {
    var ea = V ? V.evoArt(state.open, E) : null;
    if (!ea || !ea.paths.length) return;
    var strip = el('div', 'vis-evo-strip');
    strip.hidden = true;
    ea.paths.forEach(function (p) {
      var col = el('div', 'vis-evo-path');
      col.appendChild(el('p', 'vis-evo-pname', p.name + 'の道'));
      var pics = el('div', 'vis-evo-pics');
      p.tiers.forEach(function (t) {
        var f = el('figure', 'vis-evo-fig');
        var pic = el('div', 'vis-evo-pic vis-art');
        pic.setAttribute('aria-hidden', 'true');
        f.appendChild(pic);
        f.appendChild(el('figcaption', null, t.tier + '段目「' + t.name + '」'));
        pics.appendChild(f);
        visArt(pic, [t.key], { fy: 0, ok: function () { strip.hidden = false; visPaint(pic, pic._visArt.a, 0); }, miss: function () { f.classList.add('vis-none'); } });
      });
      col.appendChild(pics);
      strip.appendChild(col);
    });
    box.appendChild(strip);
  }
  function visEvoRare(hero) {
    var ea = V ? V.evoArt(state.open, E) : null;
    if (!ea || !ea.rare.length) return;
    visThumb(hero, ea.rare, 'vis-rare-fig', true, 0);
  }

  /* ---- 世界地図：内海のまわりに7つの大陸。押すと札が出る ---- */
  function visWorldMap(box) {
    if (!V) return;
    var c3 = state.c.s3 || {}, L = V.mapLayout(c3.wmap, state.open, c3.tw, E, Date.now(), decoMapArtReady()); // 12-24 飾りの絵：絵の地図があれば大陸の場所を絵に合わせる
    if (!L.continents.length) return;
    var wrap = el('div', 'vis-map' + (L.art ? ' vis-map-art' : '')); // 12-24 飾りの絵
    var pic = el('div', 'vis-map-pic vis-art');
    pic.setAttribute('aria-hidden', 'true');
    wrap.appendChild(pic);
    var s = svg('svg', { viewBox: '0 0 ' + L.w + ' ' + L.h, class: 'vis-map-svg', role: 'group', 'aria-label': '世界地図。大陸を押すと、くわしく出ます' });
    var defs = svg('defs');
    var f1 = svg('filter', { id: 'vis-wc', x: '-20%', y: '-20%', width: '140%', height: '140%' });
    f1.appendChild(svg('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.04', numOctaves: 2, seed: 7, result: 'n' }));
    f1.appendChild(svg('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: 7, xChannelSelector: 'R', yChannelSelector: 'G', result: 'd' }));
    f1.appendChild(svg('feGaussianBlur', { in: 'd', stdDeviation: 1.4 }));
    defs.appendChild(f1);
    var f2 = svg('filter', { id: 'vis-ink', x: '-10%', y: '-10%', width: '120%', height: '120%' });
    f2.appendChild(svg('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.06', numOctaves: 1, seed: 3, result: 'n' }));
    f2.appendChild(svg('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: 4, xChannelSelector: 'R', yChannelSelector: 'G' }));
    defs.appendChild(f2);
    var f3 = svg('filter', { id: 'vis-paper' });
    f3.appendChild(svg('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.9', numOctaves: 1, seed: 11 }));
    f3.appendChild(svg('feColorMatrix', { values: '0 0 0 0 0.9  0 0 0 0 0.82  0 0 0 0 0.7  0 0 0 0.09 0' }));
    defs.appendChild(f3);
    s.appendChild(defs);
    s.appendChild(svg('path', { d: L.sea.path, fill: '#2b4f58', opacity: 0.55, filter: 'url(#vis-wc)', class: 'vis-sea' }));
    if (!L.art) s.appendChild(svg('ellipse', { cx: L.sea.cx, cy: L.sea.cy, rx: 122, ry: 104, fill: 'none', stroke: '#c9b48e', 'stroke-width': 0.8, 'stroke-dasharray': '2 5', opacity: 0.45 })); // 12-24 飾りの絵：絵の地図では輪の点線を引かない
    var seaT = svg('text', { x: L.sea.cx, y: L.sea.cy + 4, 'text-anchor': 'middle', class: 'vis-sea-t' });
    seaT.textContent = '内海';
    s.appendChild(seaT);
    var card = el('div', 'vis-map-card');
    var nodes = {};
    L.continents.forEach(function (c) {
      var g = svg('g', { class: 'vis-cont' + (c.mine ? ' mine' : '') + (c.tone ? ' ' + c.tone : ''), tabindex: 0, role: 'button', 'aria-label': c.name + '・情勢 ' + c.stageName + (c.mine ? '・今いる大陸' : '') });
      g.appendChild(svg('path', { d: c.path, fill: c.color, opacity: 0.78, filter: 'url(#vis-wc)', class: 'vis-land' }));
      g.appendChild(svg('path', { d: c.path, fill: 'none', stroke: c.ink, 'stroke-width': 1, opacity: 0.85, filter: 'url(#vis-ink)', class: 'vis-shore' }));
      if (c.mine) g.appendChild(svg('ellipse', { cx: c.x, cy: c.y, rx: 44, ry: 37, fill: 'none', stroke: '#ffd59a', 'stroke-width': 1.6, class: 'vis-pulse' }));
      var tn = svg('text', { x: c.x, y: c.labelY - 4, 'text-anchor': 'middle', class: 'vis-cont-name' });
      tn.textContent = c.name;
      g.appendChild(tn);
      var ts = svg('text', { x: c.x, y: c.labelY + 12, 'text-anchor': 'middle', class: 'vis-cont-stage' + (c.tone ? ' ' + c.tone : '') });
      ts.textContent = c.stageName;
      g.appendChild(ts);
      var mx = c.x + 26;
      if (c.hasEvent) { g.appendChild(svg('circle', { cx: mx, cy: c.y - 26, r: 4.5, class: 'vis-mark ' + (c.eventTone || 'plain') })); mx -= 12; }
      if (c.war || c.raid) { var wt = svg('text', { x: mx, y: c.y - 22, 'text-anchor': 'middle', class: 'vis-mark-t' }); wt.textContent = c.war ? '⚔' : '!'; g.appendChild(wt); }
      if (c.mine) {
        var pin = decoSvgSprite('ui:map_pin', c.x + 3, c.y - 14, 30, 'vis-pin-img') || svg('path', { d: 'M' + c.x + ' ' + (c.y - 18) + 'l-5 -9a6 6 0 1 1 10 0z', class: 'vis-pin' }); // 12-24 飾りの絵：封蝋のピン
        g.appendChild(pin);
      }
      var pick = function () { vis.mapSel = c.id; showCard(); };
      g.addEventListener('click', pick);
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
      nodes[c.id] = g;
      s.appendChild(g);
    });
    s.appendChild(svg('rect', { x: 0, y: 0, width: L.w, height: L.h, filter: 'url(#vis-paper)', 'pointer-events': 'none' }));
    wrap.appendChild(s);
    box.appendChild(wrap);
    box.appendChild(card);
    visArt(pic, ['map:world'], { fy: 0.5, ok: function () { wrap.classList.add('vis-has-pic'); } });
    if (!L.art) visManifest(function (m) { if (V.artItem(m, 'map:world') && wrap.isConnected && onPage('worldMap')) renderScroll(); }); // 12-24 飾りの絵：絵の地図が使えるようになったら描き直す（1回）
    function showCard() {
      var sel = L.continents.filter(function (c) { return c.id === vis.mapSel; })[0] || L.continents.filter(function (c) { return c.mine; })[0] || L.continents[0];
      Object.keys(nodes).forEach(function (id) { nodes[id].classList.toggle('sel', id === sel.id); nodes[id].setAttribute('aria-pressed', id === sel.id ? 'true' : 'false'); });
      var v = V.mapCard(sel);
      clear(card);
      card.className = 'vis-map-card' + (v.tone ? ' ' + v.tone : '');
      var hd = el('div', 'vis-map-card-h');
      hd.appendChild(el('span', 'vis-map-card-name', v.title));
      v.marks.forEach(function (m) { hd.appendChild(el('span', 'pill vis-mark-pill ' + m.cls, m.text)); });
      card.appendChild(hd);
      v.lines.forEach(function (t) { card.appendChild(el('p', 'vis-map-card-l', t)); });
      var acts = el('div', 'vis-map-card-a');
      v.actions.forEach(function (a) { acts.appendChild(miniBtn(a.label, function () { go(a.page); }, a.id === 'travel' || a.id === 'goal')); });
      card.appendChild(acts);
      visThumb(card, ['ui:map_compass'], 'deco-compass', false, 0.5); // 12-24 飾りの絵：札の右上に方位の飾り
      if (!card.isConnected) return;
      card.classList.remove('vis-open'); void card.offsetWidth; card.classList.add('vis-open');
    }
    showCard();
  }
  /* ===== 12-24 見た目の強化 ここまで ===== */
  /* ===== 12-24 飾りの絵（画面の飾り・枠・チャットの背景）ここから =====
   * 最初の表示のあとで art/packs/ui.js（飾りの位置だけの小さな写し）と ui.webp を読み、:root に CSS の変数を入れて #root に deco を付ける。
   * 枠（確認の窓・カード・手紙・年代記のページ）は少し遅らせて1枚ずつ読み、読めたものから deco-f-<名前> を付ける。
   * 読めないときは何もしない（今までの見た目のまま）。どこに何を出すかは style.css の「12-24 飾りの絵」
   */
  var deco = { state: null, d: null };
  function decoStart() {
    if (!V || !V.decoVars || deco.state) return;
    deco.state = 'loading';
    var s = document.createElement('script');
    s.src = 'art/packs/ui.js';
    s.async = true;
    s.onload = function () {
      var d = V.decoVars(window.SeptinentUi);
      if (!d) { deco.state = 'failed'; return; }
      deco.d = d;
      var img = new Image();
      img.onload = function () {
        var st = document.documentElement.style;
        Object.keys(d.vars).forEach(function (k) { st.setProperty(k, d.vars[k]); });
        var r = $('root'); if (r) r.classList.add('deco');
        deco.state = 'ready';
        fxDecoKeys(d, img); // 12-24 案D・A：新しい飾りの絵（紙の目・ふちの茨・判子・銀貨）があれば使う
        setTimeout(decoFrames, 1200);
      };
      img.onerror = function () { deco.state = 'failed'; };
      img.src = d.file;
    };
    s.onerror = function () { deco.state = 'failed'; };
    document.head.appendChild(s);
  }
  function decoFrames() {
    var d = deco.d;
    if (!d) return;
    // 12-24 画面の改善の絵：判子・銀貨・章の扉・リボン（ui_more.webp）。読めてから deco-k-<名前> を付ける（読めないときは CSS の代わりの見た目のまま）
    var sp = V.decoSplit ? V.decoSplit(d) : null;
    if (sp && sp.file && sp.late.length) {
      var lim = new Image();
      lim.onload = function () { var r = $('root'); if (r) sp.late.forEach(function (k) { r.classList.add(k.cls); }); };
      lim.src = sp.file;
    }
    Object.keys(d.frames).forEach(function (n) {
      var f = d.frames[n], im = new Image();
      im.onload = function () { document.documentElement.style.setProperty(f.v, f.url); var r = $('root'); if (r) r.classList.add(f.cls); };
      im.src = f.file;
    });
  }
  function decoAfterPaint() {
    var go = function () { setTimeout(decoStart, 0); };
    if (visRaf) visRaf(function () { visRaf(go); }); else go();
  }
  if (document.readyState === 'complete') decoAfterPaint(); else window.addEventListener('load', decoAfterPaint);
  /* ===== 12-24 画面の質感と結果の窓（案D・A）ここから =====
   * 案D：#fx-veil（紙の目と端の暗さ。押せない）と #fx-edge（体調が悪い・手配中・戦争中のふちの赤。決まりは W.fx.edge）。
   * 案A → 12-24 結果の帯（本人「2」）：#result は上の帯（名前・銀貨・戦力）と戦争などの細い帯のすぐ下に出る細い帯1本。
   *   修行・依頼・塔・狩り・主・腕試し・決闘・職業の昇格・階級・姿のあと、1回目から数字だけを1行で。押せない（pointer-events: none）・約2.2秒で消える・
   *   次の結果が来たらすぐ入れ替え（たまらない・重ならない）。その他の「結果の帯を出す」で切ると今までのお知らせだけ。
   *   中身の決まりは W.rw（logic.js）。見た目は style.css の「12-24 画面の質感と結果の窓」。サーバーの呼び出しとゲームの決まりは変えない
   */
  // 新しい飾りの絵があれば #root にクラスを付ける。紙の目はまとめ絵から1枚を切り出してくり返す（できないときは CSS の代わりの見た目のまま）
  function fxDecoKeys(d, img) {
    var r = $('root');
    if (!r || !d || !d.keys) return;
    var sp = V.decoSplit ? V.decoSplit(d) : { now: d.keys, late: [] }; // 12-24 画面の改善の絵：あとで読む絵（ui_more）のクラスは decoFrames で
    sp.now.forEach(function (k) { if (!d.tiles[k.name]) r.classList.add(k.cls); });
    Object.keys(d.tiles).forEach(function (n) {
      var t = d.tiles[n];
      try {
        var cv = document.createElement('canvas');
        cv.width = t.w; cv.height = t.h;
        var cx = cv.getContext && cv.getContext('2d');
        if (!cx) return;
        cx.drawImage(img, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h);
        var url = cv.toDataURL('image/webp', 0.8);
        if (typeof url !== 'string' || url.indexOf('data:image/') !== 0) return;
        document.documentElement.style.setProperty(t.v, 'url("' + url + '")');
        r.classList.add(t.cls);
      } catch (e) { /* 切り出せないときは代わりの見た目のまま */ }
    });
  }
  // ---- 案D：状態のふち ----
  var fxSig = null;
  function fxEdgeRender(o) {
    var x = $('fx-edge');
    if (!x || !W.fx) return;
    var f = o ? W.fx.edge(o, Date.now()) : { on: false, cls: '' };
    var sig = f.on ? f.cls : '';
    if (sig === fxSig) return; // 同じなら付け直さない（脈をやり直さない）
    fxSig = sig;
    x.className = 'fx-edge' + (f.on ? ' ' + f.cls : '');
    x.hidden = !f.on;
  }
  // ---- 案A：結果の帯（12-24 結果の帯（本人「2」）） ----
  var rw = { cur: null, timer: null, on: null };
  function rwPrefs() { return window.SeptinentPrefs || null; }
  function rwOn() {
    if (rw.on === null) { var p = rwPrefs(); rw.on = W.rw.prefOn(p ? p.get(W.rw.PREF_KEY) : null); }
    return rw.on;
  }
  function rwSetOn(on) {
    rw.on = !!on;
    var p = rwPrefs(); if (p) p.set(W.rw.PREF_KEY, W.rw.prefRaw(rw.on));
    if (!rw.on) rwClose();
  }
  // 帯を出せたら true（出さないときは呼んだ側が今までのお知らせを出す）。次の結果はすぐ入れ替える（たまらない）
  function rwShow(win) {
    if (!win || !W.rw || !$('result') || W.decideView(state) !== 'home') return false;
    if (W.rw.mode(win.kind, rwOn()) === 'off') return false;
    var s = W.rw.strip(win);
    if (!s) return false;
    var now = Date.now();
    if (rw.cur && now - rw.cur.at < W.rw.MERGE_MS) s = W.rw.merge(rw.cur.strip, s); // 階級・姿と行動の結果は1本に
    rw.cur = { strip: s, at: now };
    rwBuild(s);
    return true;
  }
  function resultOr(win, text, kind) { if (!rwShow(win) && text) toast(text, kind); }
  function rwClose() {
    var x = $('result');
    if (rw.timer) { clearTimeout(rw.timer); rw.timer = null; }
    rw.cur = null;
    if (x) { clear(x); x.hidden = true; x.className = 'rw'; }
  }
  // 帯の場所：上の帯（と戦争・正体の細い帯 #hud-strip）のすぐ下。測れないときは CSS の値（50px＋上の安全な余白）
  function rwPlace(x) {
    var home = $('view-home'), b = 0;
    [home ? home.querySelector('.hud') : null, $('hud-strip')].forEach(function (e) {
      if (!e || e.hidden || !e.getBoundingClientRect) return;
      var r = e.getBoundingClientRect();
      if (r.height > 0 && r.bottom > b) b = r.bottom;
    });
    x.style.top = b > 0 ? Math.round(b) + 'px' : '';
  }
  function rwBuild(s) {
    var x = $('result');
    if (rw.timer) { clearTimeout(rw.timer); rw.timer = null; }
    clear(x);
    x.className = 'rw rw-strip rw-' + s.tone + ' rw-k-' + s.kind;
    x.setAttribute('aria-label', s.aria);
    rwPlace(x);
    var bar = el('div', 'rw-bar'); // 毎回作り直す（出てくる動きが最初からになる）
    var crest = el('span', 'rw-crest rw-c-' + s.crest);
    crest.setAttribute('aria-hidden', 'true');
    crest.appendChild(el('span', 'rw-glyph', s.glyph));
    bar.appendChild(crest);
    if (s.lead) bar.appendChild(el('span', 'rw-lead', s.lead));
    if (s.parts.length) {
      var ps = el('span', 'rw-parts');
      s.parts.forEach(function (p, i) {
        if (i) ps.appendChild(el('span', 'rw-sep', '・'));
        var it = el('span', 'rw-gain rw-g-' + p.id);
        if (p.label) it.appendChild(el('span', 'rw-gl', p.label));
        var v = el('span', 'rw-gv ' + (p.up ? 'up' : 'down'), p.text);
        it.appendChild(v);
        ps.appendChild(it);
        rwCount(v, p);
      });
      bar.appendChild(ps);
    }
    if (s.coin) bar.appendChild(el('span', 'rw-coin')).setAttribute('aria-hidden', 'true');
    x.appendChild(bar);
    x.hidden = false;
    rw.timer = setTimeout(rwClose, W.rw.STRIP_MS);
  }
  // 0 から増えた分まで短く数え上げる（帯の数の動きと同じ W.vis.tween。動きを減らす設定のときは最後の数だけ）
  function rwCount(v, g) {
    if (!V || !visRaf || visRM || typeof g.value !== 'number') return;
    var t0 = null, delay = 120, fin = g.text;
    var f = function (x) { var s = W.fmtSigned(x, g.digits); return s.charAt(0) === '±' ? (g.up ? '+0' : '−0') : s; }; // 数え始めも増減の向きを見せる（±0 にしない）
    v.textContent = f(0);
    var step = function (ts) {
      if (!v.isConnected) return; // 次の結果で入れ替わったら止める
      if (t0 === null) t0 = ts + delay;
      var k = Math.max(0, Math.min(1, (ts - t0) / 500));
      v.textContent = k >= 1 ? fin : f(V.tween(0, g.value, k));
      if (k < 1) visRaf(step);
    };
    visRaf(step);
  }
  document.addEventListener('keydown', function (e) { if (rw.cur && (e.key === 'Escape' || e.key === 'Esc')) rwClose(); });
  /* ===== 12-24 画面の質感と結果の窓 ここまで ===== */
  /* ===== 12-24 案E・B 強さで見た目が変わる・章と墓碑 ここから =====
   * 案E：帯の左に丸い顔（自分の種族・性別・年齢の立ち絵）。縁は階級の5段（W.tier）。段が上がると判子を押すように光る。表紙の階級・称号の札も段の色。
   * 案B：前の返事と今の返事のキャラを比べて人生の区切り（W.chap）が分かったら、上の演出の場所に章の札。同じキャラの同じ区切りは1回だけ（開いている間覚える）。
   *   亡くなったあとの画面の選択肢の上に墓碑（W.tomb）。称号は title_list を読んであればその人生の分、なければ open の塔の称号。サーバーの呼び出しは足さない。
   *   見た目は style.css の「12-24 強さの縁・章の札・墓碑（案E・B）」
   */
  var eb = { face: null, chapPrev: null, chapOpen: null, seen: {}, queue: [], cur: null, t: null };
  var EB_FACE_PX = 34; // 帯の丸い顔の大きさ（style.css の .hud-face と同じ）
  // 立ち絵（3列×2行）の顔のあたりを丸の中に出す
  function ebPortrait(box, sp, px) {
    if (!box) return;
    if (!sp) { box.style.backgroundImage = ''; box.classList.add('no-art'); return; }
    var fw = px * 1.9, fh = fw * 1.5;
    box.classList.remove('no-art');
    box.style.backgroundImage = artVar(sp.src);
    box.style.backgroundSize = Math.round(fw * 3) + 'px ' + Math.round(fh * 2) + 'px';
    box.style.backgroundPosition = Math.round(-(sp.col * fw + (fw - px) / 2)) + 'px ' + Math.round(-(sp.row * fh + fh * 0.07)) + 'px';
  }
  function ebTierCls(x, t) {
    for (var i = 1; i <= W.tier.COUNT; i++) x.classList.toggle('tier-' + i, i === t);
  }
  function ebHudFace(o) {
    var f = $('hud-face');
    if (!f || !W.tier) return;
    var ch = o && o.character, v = ch ? W.tier.view(E, ch) : null;
    f.hidden = !v;
    if (!v) { eb.face = null; return; }
    var prev = eb.face;
    eb.face = { charId: v.charId, tier: v.tier, src: v.sprite ? v.sprite.src + v.sprite.col + v.sprite.row : '' };
    ebTierCls(f, v.tier);
    f.setAttribute('aria-label', v.label);
    f.title = v.label;
    if (!prev || prev.src !== eb.face.src || prev.charId !== v.charId) ebPortrait(f.firstElementChild, v.sprite, EB_FACE_PX);
    if (W.tier.rose(prev, eb.face) && !visRM) {
      f.classList.remove('tier-up'); void f.offsetWidth; f.classList.add('tier-up');
      setTimeout(function () { f.classList.remove('tier-up'); }, 1400);
    }
  }
  // 返事が変わったら区切りを調べて、出していない章を並べる（亡くなったあとの画面は墓碑が受け持つので、終章は札にしない）
  function ebChapTrack() {
    if (!W.chap) return;
    var o = state.open, ch = o && o.character;
    if (o === eb.chapOpen) return;
    eb.chapOpen = o;
    if (!ch) return;
    var q = W.chap.queue(E, eb.chapPrev, ch, eb.seen);
    eb.chapPrev = W.chap.snap(ch);
    q.forEach(function (c) {
      eb.seen[c.key] = true;
      if (c.kind !== 'death') eb.queue.push(c);
    });
  }
  function ebChapClose() {
    clearTimeout(eb.t);
    var x = $('chap-card');
    if (x) x.hidden = true;
    eb.cur = null;
    if (eb.queue.length) setTimeout(ebChapShow, visRM ? 0 : 260);
  }
  // 上の演出の場所に章の札を出す（ホームの画面のときだけ）。押すとすぐ閉じる
  function ebChapShow() {
    if (eb.cur || !eb.queue.length) return;
    var home = $('view-home'), stage = window.SeptinentW2D && window.SeptinentW2D.on() ? $('w2d') : home ? home.querySelector('.stage') : null; // 人生の区切りの札は、2Dでは街の上に出す
    if (!stage || home.hidden) return;
    var c = eb.queue.shift(), x = $('chap-card');
    if (!x) {
      x = el('div', 'chap-card');
      x.id = 'chap-card';
      x.setAttribute('role', 'status');
      x.setAttribute('aria-live', 'polite');
      x.addEventListener('click', ebChapClose);
      stage.appendChild(x);
    }
    clear(x);
    x.className = 'chap-card chap-k-' + c.kind;
    var door = el('div', 'chap-door');
    door.appendChild(el('span', 'chap-num', c.num));
    door.appendChild(el('span', 'chap-title', c.title));
    door.appendChild(el('span', 'chap-line', c.line));
    if (c.when) door.appendChild(el('span', 'chap-when', c.when));
    x.appendChild(door);
    x.setAttribute('aria-label', c.head + '。' + c.line);
    x.hidden = false;
    eb.cur = c;
    clearTimeout(eb.t);
    eb.t = setTimeout(ebChapClose, W.chap.SHOW_MS);
  }
  // 墓碑（亡くなったあとの画面の上）
  function ebTomb(box, ch) {
    var listRes = state.c && state.c.s4 ? state.c.s4.titles || null : null;
    var v = W.tomb.view(E, ch, state.open, listRes);
    if (!v) return false;
    var t = el('section', 'tomb ' + v.tierCls);
    t.setAttribute('aria-label', '墓碑：' + v.name);
    var face = el('div', 'tomb-face');
    if (v.chapter) face.appendChild(el('p', 'tomb-chap', v.chapter.num + '　' + v.chapter.title));
    var por = el('div', 'tomb-por ' + v.tierCls);
    por.setAttribute('aria-hidden', 'true');
    var pimg = el('span', 'tomb-por-img');
    por.appendChild(pimg);
    face.appendChild(por);
    face.appendChild(el('h1', 'tomb-name', v.name));
    if (v.lifeName) { face.appendChild(el('p', 'tomb-rank tomb-life', '「' + v.lifeName + '」')); if (v.lifeText) face.appendChild(el('p', 'tomb-span', v.lifeText)); } // 12-24 人生の名前
    face.appendChild(el('p', 'tomb-who', v.who));
    if (v.spanText) face.appendChild(el('p', 'tomb-span', v.spanText));
    face.appendChild(el('p', 'tomb-age', [v.ageText, v.causeText ? v.causeText + '世を去る' : ''].filter(Boolean).join('・')));
    if (v.rankText) face.appendChild(el('p', 'tomb-rank ' + v.tierCls, v.rankText));
    if (v.abilities.length) {
      var ab = el('ul', 'tomb-abl');
      ab.setAttribute('aria-label', '秀でた能力');
      v.abilities.forEach(function (a) {
        var li = el('li', 'tomb-ab');
        if (a.icon) li.appendChild(icon(a.icon + ' tomb-ab-ic'));
        li.appendChild(el('span', 'tomb-ab-n', a.name));
        li.appendChild(el('span', 'tomb-ab-s', a.stageName));
        ab.appendChild(li);
      });
      face.appendChild(ab);
    }
    if (v.feats.length) face.appendChild(el('p', 'tomb-feats', v.feats.join('・')));
    if (v.titles.length) {
      var rl = el('ul', 'tomb-ribbons');
      rl.setAttribute('aria-label', '称号');
      v.titles.forEach(function (tt) {
        var li = el('li', 'rb ' + tt.cls);
        li.title = tt.name + '（' + tt.ribbonName + '）';
        li.appendChild(icon('rb-medal'));
        li.appendChild(el('span', 'rb-name', tt.short || tt.name));
        rl.appendChild(li);
      });
      face.appendChild(rl);
      if (v.titleNote) face.appendChild(el('p', 'tomb-note', v.titleNote));
    }
    t.appendChild(face);
    box.appendChild(t);
    var px = 72;
    if (v.sprite) ebPortrait(pimg, v.sprite, px); else pimg.classList.add('no-art');
    return true;
  }
  /* ===== 12-24 案E・B ここまで ===== */
  // チャットの窓：紙と羽ペンの背景（暗く敷く）
  function decoChatBg() {
    var ch = $('chat');
    if (!V || !ch || ch.hidden) return;
    var l = $('deco-chat-bg');
    if (!l) {
      l = el('div', 'deco-chat-bg vis-art');
      l.id = 'deco-chat-bg';
      l.setAttribute('aria-hidden', 'true');
      ch.insertBefore(l, ch.firstChild);
    }
    if (!l.classList.contains('vis-ok')) visArt(l, ['bg:chat'], { fy: 0.5 });
  }
  var decoChatBtn = $('btn-chat');
  if (decoChatBtn) decoChatBtn.addEventListener('click', function () { setTimeout(decoChatBg, 0); });
  // 地図：自分のいる大陸に赤い封蝋のピン（絵の一部を SVG の中に切り出す）。絵がなければ null
  function decoSvgSprite(key, cx, bottom, h, cls) {
    var man = vis.man, a = man ? V.artItem(man, key) : null;
    if (!a || !a.file) return null;
    var it = a.item, w = Math.round(h * it.w / it.h * 10) / 10;
    var s = svg('svg', { x: Math.round((cx - w / 2) * 10) / 10, y: bottom - h, width: w, height: h, viewBox: it.x + ' ' + it.y + ' ' + it.w + ' ' + it.h, class: cls || 'deco-sprite', 'aria-hidden': 'true', overflow: 'hidden' });
    s.appendChild(svg('image', { href: a.file, x: 0, y: 0, width: a.pack.w, height: a.pack.h, preserveAspectRatio: 'none' }));
    return s;
  }
  function decoMapArtReady() { return !!(V && vis.man && V.artItem(vis.man, 'map:world')); }
  /* ===== 12-24 飾りの絵 ここまで ===== */

  /* ---------------- アプリの画面 ---------------- */
  function ctxTitles() {
    var o = state.open, ch = o.character, cur = W.uiCurrent(state.ui), npc = null;
    if (cur && cur.page === 'npc' && state.c.npcs) npc = state.c.npcs.filter(function (x) { return x.slot === cur.arg; })[0];
    var it = cur && cur.page === 'item' ? W.findGearItem(o, cur.arg, E) : null;
    return { towerName: o.status && o.status.tower ? o.status.tower.towerName : null, continentName: W.continentNameOf(E, ch.continent),
      npcName: npc ? npc.name + '・' + npc.familyName : null, itemName: it ? it.item.name : null,
      rankTitle: s4RankTitle(cur), albumName: s4AlbumName(cur) }; // 12-24 段階④
  }
  function renderApp() {
    renderStage();
    renderBar();
    renderTabs();
    renderScroll();
    visAfterApp(); // 12-24 見た目の強化
    if (window.SeptinentW2D && window.SeptinentW2D.on()) window.SeptinentW2D.after(w2dCtx()); // 横画面の2D：街・場所・窓
    else if (window.SeptinentFeel) { // 12-24 アプリらしく（案3）：絵の札・一枚の舞台のホーム・幕（feel.js）
      var fch = state.open.character, fsp = W.portraitSprite(E, fch), fev = V && V.evoArt ? V.evoArt(state.open, E) : null;
      window.SeptinentFeel.after({ ui: state.ui, cont: W.continentArt(fch.continent), sprite: fsp ? { bg: artVar(fsp.src), col: fsp.col, row: fsp.row, big: 'art/figs/' + fch.race + '_' + (fsp.row ? 'f' : 'm') + '_' + ['young', 'adult', 'old'][fsp.col] + '.webp' } : null, keys: fev && fev.now ? fev.now : [], art: visArt,
        domains: W.hasDomains(state.open) ? { alert: (state.open.domains.wars || []).length > 0, go: function () { go('domains'); } } : null }); // 領地はホームに行がないので、行き先を直接わたす
    }
    ebChapShow(); // 12-24 案B：章の札
    if (state.ceremonyPending) {
      state.ceremonyPending = false;
      var items = W.pendingItems(state.open, Date.now());
      if (items.length && items[0].uid === 'coming_of_age') openPendingSheet(items[0]);
    }
  }
  /* ---- 横画面の2D（w2d.js）へのつなぎ。命令の中身と決まりは今の画面と同じものを使う ---- */
  function w2dCtx() {
    var o = state.open, ch = o.character, sp = W.portraitSprite(E, ch), cur = function () { return W.uiCurrent(state.ui); }, ok = function (t) { return { done: function () { toast(t); } }; };
    var goTab = function (tab, page, arg) { state.ui = W.uiGoTab(state.ui, tab); go(page, arg); };
    return {
      cont: W.continentArt(ch.continent), towerName: o.status && o.status.tower ? o.status.tower.towerName : null,
      heroBig: sp ? 'art/figs/' + ch.race + '_' + (sp.row ? 'f' : 'm') + '_' + ['young', 'adult', 'old'][sp.col] + '.webp' : null,
      heroWalk: sp ? ch.race + '_' + (sp.row ? 'f' : 'm') : null, // 歩く絵の名前
      heroArt: function () { // 進化・希少種族の絵（あるときだけ）
        var ev = V && V.evoArt ? V.evoArt(o, E) : null; if (!ev || !ev.keys || !ev.keys.length) return null;
        if (!vis.man) { visManifest(function () { render(); }); return null; }
        var a = V.artPick(vis.man, ev.keys); return a && a.file ? { file: a.file, x: a.item.x, y: a.item.y, w: a.item.w, h: a.item.h } : null;
      },
      roots: function () { return ['home', 'act', 'battle', 'fam', 'more'].map(function (t) { var b = el('div'); ROOT_RENDER[t](b); return b; }); },
      pageBox: function (p, path) { var b = el('div'), keep = state.c.pathTab; if (path) state.c.pathTab = path; PAGE_RENDER[p](b, null); state.c.pathTab = keep; return b; }, // path＝どの志の一覧で作るか
      paths: function () { return ch.path ? W.pathTabs(E, ch.path).map(function (x) { return x.id; }) : []; },
      // 12-24 自由：仕掛けることの一覧を読む・仕掛ける（ほかの操作は止めない。決まりと言葉は縦の画面と同じ）
      free: o.dealsWaiting !== undefined, mood: W.dealMoodText, dealSub: W.dealSubText,
      deals: function (target, ok, ng) { enqueue(async function () { try { var r = await api('deal_list', target); applyResponse(r); ok(r.result || {}); } catch (e) { ng(freeErr(e)); } }); },
      deal: function (x, target, done) {
        var run = function (extra) { freeDo('deal_do', Object.assign({ verb: x.id }, target, extra || {}), W.dealResultText).then(function (r) { if (r) done(); }); };
        if (x.id === 'rumor') return openSheet({ title: 'どんなうわさを流しますか', text: W.dealSubText(x), options: [{ label: '自分の良いうわさ', run: function () { run({ rumor: 'self' }); } }, { label: '町を安心させるうわさ', run: function () { run({ rumor: 'calm' }); } }, { label: '騒ぎを起こすうわさ', run: function () { run({ rumor: 'trouble' }); } }] });
        confirmSheet(x.name, W.dealConfirmText(x), x.name, function () { run(); });
      },
      bandAsk: o.band && o.band.isLeader ? function (n) { freeDo('band_invite', { npc: n.slot }, function (r) { return r.joined + 'が団に入りました'; }); } : null,
      canDirect: function (p) { return !s3OffPage(p) && (p !== 'tower' || !!W.towerView(o.status)); },
      page: function () { var c = cur(); return c ? c.page : null; }, depth: function () { return state.ui.stack.length; },
      goTab: goTab, tab: function (t) { state.ui = W.uiGoTab(state.ui, t); render(); }, home: function () { state.ui = W.uiGoTab(state.ui, 'home'); render(); },
      swap: function (p) { state.ui = W.uiGoTab(state.ui, 'battle'); go(p); }, render: render,
      acting: function () { return state.acting; }, chatOpen: function () { return chat.open; }, toast: toast, confirm: confirmSheet, fmt: W.fmtInt,
      money: function () { return state.open.character.money || 0; }, region: function () { return W.regionView(E, state.open); }, season: function () { return W.seasonText(state.open); },
      domains: W.hasDomains(o) ? { alert: (o.domains.wars || []).length > 0, go: function () { goTab('battle', 'domains'); } } : null,
      npcs: function () { return state.c.npcsFor === state.open.character.continent ? state.c.npcs : null; },
      quietNpcs: function () { // 街に立つ人。ほかの操作は止めない
        var cont = ch.continent;
        enqueue(async function () { try { var r = await api('npc_list', { continent: cont }); applyResponse(r); state.c.npcs = (r.result && r.result.npcs) || []; state.c.npcsFor = cont; render(); } catch (e) { /* 人が出ないだけ */ } });
      },
      gear: function () { return W.gearView(state.open, E); }, loadShop: loadShop,
      shop: function () { var c = state.c; return c.shop && c.shopFor === state.open.character.continent ? [].concat.apply([], ['weapon', 'armor', 'accessory', 'catalyst'].map(function (s) { return W.shopView(c.shop, s, E).items; })) : null; },
      equip: function (x) { act('equip', { uid: x.uid }, ok('「' + x.name + '」を着けました')); },
      unequip: function (x) { act('unequip', { slot: x.slot }, ok('「' + x.name + '」を外しました')); },
      sell: function (x) { // 品質6から上は確かめる（★仮）
        var run = function () { act('sell_item', { uid: x.uid }, { done: function (r) { toast('「' + x.name + '」を銀貨' + W.fmtInt(r.result && typeof r.result.value === 'number' ? r.result.value : x.sellValue) + 'で売りました'); } }); };
        if ((x.quality || 0) >= 6) confirmSheet('「' + x.name + '」を売る', '銀貨' + W.fmtInt(x.sellValue) + 'で店に売ります。取り消せません。', '売る', run); else run();
      },
      sellRaw: function (uid) { state.acting = true; render(); return enqueue(async function () { try { var r = await api('sell_item', { uid: uid }); applyResponse(r); return r.result || {}; } catch (e) { toast(errText(e), 'error'); return null; } finally { state.acting = false; render(); } }); },
      buy: function (x, equip) { // 持っている銀貨の1割を超える買い物は確かめる（★仮）
        if (x.price > (state.open.character.money || 0) * 0.1) { buySheet(x, equip); return; }
        act('buy_equipment', equip ? { offerId: x.offerId, equip: true } : { offerId: x.offerId }, ok('「' + x.name + '」を買いました' + (equip ? '（着けました）' : '')));
      }
    };
  }
  // 立ち絵（種族ごとにまとめた絵の1コマ）を box に背景として出す。scale は箱の幅に対するコマの幅（顔を大きく見せるとき>1）
  function setPortrait(box, sp, scale, shiftY) {
    if (!sp) { box.style.backgroundImage = ''; return false; }
    var w = box.clientWidth || 64, fw = w * (scale || 1), fh = fw * 1.5;
    box.style.backgroundImage = artVar(sp.src);
    box.style.backgroundSize = (fw * 3) + 'px ' + (fh * 2) + 'px';
    box.style.backgroundPosition = (-(sp.col * fw + (fw - w) / 2)) + 'px ' + (-(sp.row * fh + (shiftY || 0))) + 'px';
    return true;
  }
  // 絵は art.css の中にまとめてある（art/race_human.webp → var(--art-race_human_webp)）
  function artVar(src) { return 'var(--art-' + String(src).replace(/^art\//, '').replace('.', '_') + ')'; }
  function icon(cls) { var s = el('span', cls); s.setAttribute('aria-hidden', 'true'); return s; }
  function renderStage() {
    var ch = state.open && state.open.character;
    var home = $('view-home'), fig = $('stage-figure');
    var cont = ch ? W.continentArt(ch.continent) : null;
    if (cont) home.setAttribute('data-continent', cont); else home.removeAttribute('data-continent');
    if (cont) $('root').setAttribute('data-continent', cont); else $('root').removeAttribute('data-continent');
    // 12-20 本人「キャラ絵を立ち絵を無くし現在いる大陸とその情勢を表示して」：立ち絵は出さず、今いる大陸の札を出す
    fig.hidden = true;
    $('stage-label').textContent = W.stageLabel(state.ui);
    visStage(); // 12-24 見た目の強化
    $('stage-when').textContent = W.seasonText(state.open);
    renderRegion();
    renderCover(ch);
    renderBadge();
  }
  function renderRegion() {
    var box = $('stage-region');
    if (!box) {
      box = el('div', 'stage-region');
      box.id = 'stage-region';
      document.querySelector('#view-home .stage').appendChild(box);
    }
    clear(box);
    var rv = W.regionView(E, state.open);
    box.hidden = !rv;
    if (!rv) return;
    var top = el('div', 'region-top');
    top.appendChild(el('span', 'region-name', rv.name));
    if (rv.state) top.appendChild(el('span', 'pill region-state' + (rv.stateTone ? ' ' + rv.stateTone : ''), '情勢 ' + rv.state));
    if (rv.priceText) top.appendChild(el('span', 'pill plain region-price', rv.priceText)); // 12-20 段階③：物価の倍率
    box.appendChild(top);
    if (rv.sub) box.appendChild(el('p', 'region-sub', rv.sub));
    box.appendChild(el('p', 'region-event' + (rv.event ? ' on' : ''), rv.eventText));
  }
  // 12-20 表紙型のホーム：ホームの一番上のときだけ、上の絵を大きくして名前の札を重ね、下に決めるボタンの帯を出す
  function isHomeRoot() { return state.ui.tab === 'home' && !W.uiCurrent(state.ui); }
  function renderCover(ch) {
    var home = $('view-home'), on = !!ch && isHomeRoot();
    home.classList.toggle('cover', on);
    var card = $('stage-card');
    if (!card) {
      card = el('div', 'stage-card');
      card.id = 'stage-card';
      document.querySelector('#view-home .stage').appendChild(card);
    }
    var cta = $('home-cta');
    if (!cta) {
      cta = el('div', 'home-cta');
      cta.id = 'home-cta';
      var b1 = el('button', 'cta-sq'), b2 = el('button', 'cta-sq'), b3 = el('button', 'btn pri cta-main', '修行する');
      [b1, b2, b3].forEach(function (b) { b.type = 'button'; });
      b1.appendChild(icon('ic ic-calendar')); b1.appendChild(el('span', null, '記録')); b1.setAttribute('aria-label', 'できごとの記録');
      b2.appendChild(icon('ic ic-stat-int')); b2.appendChild(el('span', null, '能力')); b2.setAttribute('aria-label', '能力と技能');
      b1.addEventListener('click', function () { go('records'); });
      b2.addEventListener('click', function () { go('abilities'); });
      b3.addEventListener('click', function () { state.ui = W.uiGoTab(state.ui, 'act'); go('train'); });
      cta.appendChild(b1); cta.appendChild(b2); cta.appendChild(b3);
      // 12-20 本人「記録・能力・修行を上部のスクロール範囲外に移動しサイズを縮小」：絵のすぐ下（スクロールしない所）に小さく置く
      home.insertBefore(cta, $('scroll'));
    }
    card.hidden = !on; cta.hidden = !on;
    if (!on) return;
    clear(card);
    var o = state.open, badges = el('div', 'cover-badges');
    var tierC = W.tier ? ' tier-pill tier-' + W.tier.of(ch.rank) : ''; // 12-24 案E：階級・称号の札を強さの縁の色に
    badges.appendChild(el('span', 'pill strong' + tierC, '階級 ' + (ch.rank ? ch.rank.name : '—')));
    if (ch.path) {
      var pp = el('span', 'pill plain icon-pill');
      var pIcon = W.pathIconClass(ch.path);
      if (pIcon) pp.appendChild(icon(pIcon + ' pill-icon'));
      pp.appendChild(document.createTextNode('志 ' + ((E.PATHS.filter(function (x) { return x.id === ch.path; })[0] || {}).name || '')));
      badges.appendChild(pp);
    }
    badges.appendChild(el('span', 'pill plain', '体調 ' + W.fmtInt(ch.health)));
    // 12-20 本人「名前は上部の表示で」「上部を整理」：名前の札はやめ、種族・性別・年齢だけ小さな札に。大陸は大陸の札、暦は左上
    badges.appendChild(el('span', 'pill plain', [W.raceNameOf(E, ch.race), W.sexName(ch.sex), W.fmtInt(ch.age) + '歳'].join('・')));
    var tp4 = W.s4 ? W.s4.titlePill(o) : null; // 12-24 段階④：付けている称号（押すと称号の一覧）
    if (tp4) { var tb4 = el('button', 'pill strong cover-title' + tierC, '称号 ' + tp4); tb4.type = 'button'; tb4.addEventListener('click', function () { go('titles'); }); badges.appendChild(tb4); }
    card.appendChild(badges);
  }
  function renderBar() {
    var o = state.open;
    if (!o || !o.character) return;
    var b = W.barInfo(state.ui, ctxTitles());
    var back = $('btn-back');
    back.hidden = !b.back;
    back.textContent = b.back ? '‹ ' + b.back : '';
    var t = $('bar-title');
    t.textContent = b.title;
    t.className = 'bar-title' + (b.center ? ' center' : '');
    // 12-20 いちばん上の帯（名前・銀貨・戦力）。どの画面でも同じ場所に出す
    var hud = W.hudInfo(E, o);
    $('hud-name').textContent = hud ? hud.name : '';
    $('hud-silver').textContent = hud ? hud.silver : '';
    $('hud-power').textContent = hud ? hud.power : '';
    // 12-23 短く出した数のもとの額（長押し・読み上げ用）
    $('hud-silver').title = hud ? '銀貨 ' + hud.silverFull : '';
    $('hud-power').title = hud ? '戦力 ' + hud.powerFull : '';
    hudMarksRender(o); // 12-24 帯の印（仮）
    ebHudFace(o); // 12-24 案E：帯の丸い顔と強さの縁
  }
  /* ===== 12-24 帯の印（仮）ここから =====（screens-needed.md 0-2。本人の確認待ち）
   * 手配度1以上：名前の横に「手配」→ 懸賞金と手配書。戦争中・もうすぐ戦争：帯の下に細い帯 → 戦争の様子。正体が知られた：帯のふちを赤く＋短い一行。
   * 決まりごとは logic.js の hudMarks。返事に factions・war がなければ何も出さない */
  var hudMarkSig = null;
  function hudMarkGo(page, tab) {
    var cur = W.uiCurrent(state.ui);
    if (cur && cur.page === page) return;
    state.ui = W.uiGoTab(state.ui, tab);
    go(page);
  }
  function hudMarksRender(o) {
    var hud = document.querySelector('#view-home .hud');
    if (!hud || typeof W.hudMarks !== 'function') return;
    var m = W.hudMarks(o, Date.now());
    var sig = JSON.stringify(m);
    if (sig === hudMarkSig) return; // 同じなら作り直さない（動きをやり直さない）
    hudMarkSig = sig;
    var wb = $('hud-wanted');
    if (!wb) {
      wb = el('button', 'hud-wanted', '手配');
      wb.type = 'button'; wb.id = 'hud-wanted';
      wb.addEventListener('click', function () { hudMarkGo('wanted', wb.getAttribute('data-tab') || 'act'); });
      var nm = $('hud-name');
      if (nm && nm.nextSibling) hud.insertBefore(wb, nm.nextSibling); else hud.appendChild(wb);
    }
    wb.hidden = !m.wanted;
    wb.textContent = m.wanted ? m.wanted.text : '';
    if (m.wanted) { wb.setAttribute('aria-label', m.wanted.label); wb.title = m.wanted.label; wb.setAttribute('data-tab', m.wanted.tab); wb.setAttribute('data-level', String(Math.min(5, m.wanted.level))); }
    hud.classList.toggle('hud-exposed', m.exposed);
    var strip = $('hud-strip');
    if (!strip) {
      strip = el('div', 'hud-strip'); strip.id = 'hud-strip';
      hud.parentNode.insertBefore(strip, hud.nextSibling);
    }
    strip.textContent = '';
    if (m.exposedText) { var ex = el('div', 'hud-exposed-line', m.exposedText); ex.setAttribute('role', 'status'); strip.appendChild(ex); }
    if (m.war) {
      var wbtn = el('button', 'hud-war ' + m.war.phase, m.war.text);
      wbtn.type = 'button';
      wbtn.setAttribute('aria-label', m.war.text + '。戦争の様子を開く');
      wbtn.addEventListener('click', function () { hudMarkGo(m.war.page, m.war.tab); });
      strip.appendChild(wbtn);
    }
    strip.hidden = !strip.firstChild;
  }
  /* ===== 12-24 帯の印（仮）ここまで ===== */
  function renderTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      var on = b.getAttribute('data-tab') === state.ui.tab;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
    b.addEventListener('click', function () { state.ui = W.uiGoTab(state.ui, b.getAttribute('data-tab')); render(); });
  });
  $('btn-back').addEventListener('click', function () { state.ui = W.uiBack(state.ui); render(); });

  function go(page, arg) {
    state.ui = W.uiOpen(state.ui, page, arg);
    enterPage(page, arg);
    render();
  }
  function enterPage(page) {
    var o = state.open, ch = o.character;
    if (page === 'policy') {
      var pol = (o.status && o.status.policy) || ch.policy || [];
      state.c.policyDraft = { sel: pol.map(function (x) { return x.id; }).slice(0, 2), share1: pol.length > 1 ? pol[0].share : 50 };
    }
    if (page === 'afterDeath') {
      var ad = ch.afterDeath || { mode: 'descendant' };
      state.c.adDraft = { mode: ad.mode === 'rebirth' ? 'rebirth' : 'descendant', designatedChildId: ad.designatedChildId || null,
        rebirthRace: ad.rebirthRace || null, rebirthContinent: ad.rebirthContinent || null, useGrowthItem: ad.useGrowthItem !== false };
    }
    if (page === 'strategy') {
      var sv = W.strategyView(o);
      state.c.stratDraft = { style: sv ? sv.style : 'auto', fleeAt: sv ? sv.fleeAt : W.DEFAULT_FLEE_AT };
    }
    if (page === 'shop' && state.c.shopFor !== ch.continent) loadShop();
    if (page === 'techniques') state.c.techDraft = null;
    // 師匠の一覧：まだ読んでいない・届いた申し込みの数が変わったときに読む
    if (page === 'masters' && o.schools !== undefined && (!state.c.masters || (typeof o.masterRequests === 'number' && o.masterRequests !== state.c.mastersReq))) loadMasters();
    if (page === 'duelSettings') state.c.duelSettingsDraft = null;
    if (page === 'duelHistory') { state.c.duelHistory = null; state.c.duelHistoryErr = null; }
    if (page === 'guilds') { state.c.guildList = null; state.c.guildsErr = null; }
    if (page === 'board' && !state.c.boardLoaded) loadBoard();
    if ((page === 'npcs' || page === 'npc') && state.c.npcsFor !== ch.continent) loadNpcs();
    s3Enter(page); // 12-20 段階③ まとまり①：職業・旅・地図・年代記・目標・ギルドの治め方・税の画面を開いたら読む
    s3bEnter(page); // 12-23 段階③ まとまり②：塔の争い・競り・作る・市場・トレードの画面を開いたら読む
    s3cEnter(page); // 12-23 段階③ まとまり③④：勢力・手配書・襲撃・護衛・ギルドを奪う・戦争・総力戦・闘技大会の画面を開いたら読む
    s4Enter(page); // 12-24 段階④：称号・アルバム・一番乗り・ランキングの画面を開いたら読む
  }

  function renderScroll() {
    var sc = $('scroll'), cur = W.uiCurrent(state.ui);
    var key = state.ui.tab + '/' + state.ui.stack.map(function (x) { return x.page + ':' + x.arg; }).join('/');
    var keep = key === state.scrollKey ? sc.scrollTop : 0;
    state.scrollKey = key;
    clear(sc);
    sc.setAttribute('data-page', cur ? cur.page : state.ui.tab);
    var fn = cur ? PAGE_RENDER[cur.page] : ROOT_RENDER[state.ui.tab];
    if (cur && s3OffPage(cur.page)) note(sc, 'この機能はまだ使えません'); // 12-23 段階③ まとまり③④：サーバーで切ってある段階③の画面は、ボタンを出さない
    else if (fn) fn(sc, cur ? cur.arg : null);
    sc.scrollTop = keep;
    visAfterScroll(sc); // 12-24 見た目の強化
    if (window.SeptinentW2D && window.SeptinentW2D.on()) window.SeptinentW2D.scroll(); // 横画面の2D：窓の中
  }

  /* ---------- 12-24 ホームの「次の一手」（サーバーの next_steps。選ぶ計算は src/advice.js） ----------
   * ホームの一番上のページを開いているあいだだけ、今の中身（state.open）ごとに1回読む。ほかの操作は止めない（acting にしない）。
   * 古いサーバー（next_steps がない）・計算できないときは、何も出さない */
  var steps = { open: null, res: null, charId: null, loading: false, off: false, hidden: {} };
  function stepsLoad() {
    var o = state.open;
    if (steps.off || steps.loading || steps.open === o || !o || !o.character || !o.character.alive) return;
    if (steps.charId !== o.character.charId) { steps.charId = o.character.charId; steps.res = null; steps.hidden = {}; }
    steps.loading = true;
    enqueue(async function () {
      try {
        var r = await api('next_steps');
        applyResponse(r);
        steps.res = r.result || null;
      } catch (e) {
        steps.res = null;
        if (e instanceof ApiErr && (e.code === 'unknown_action' || e.code === 'not_available')) steps.off = true;
      } finally {
        steps.loading = false;
        steps.open = state.open; // 失敗しても、次に中身が変わるまでは読み直さない
        if (W.decideView(state) === 'home') render();
      }
    });
  }
  function renderNextSteps(box) {
    stepsLoad();
    if (steps.off) return;
    var list = W.nextStepsView(steps.res, steps.hidden, Date.now());
    if (!list && !steps.loading) return;
    if (list && !list.length) return;
    sec(box, '次の一手');
    var g = grp(box, 'steps'), rc = rowcCtx();
    if (!list) { row(g, { label: '今のキャラに合うものを調べています…' }); return; }
    list.forEach(function (x) {
      var w = el('div', 'step');
      row(w, { ic: x.icon ? rowcIc(x.icon, rc) : null, label: x.title, sub: x.reason, tall: true, pill: x.first ? '先に' : null,
        onClick: function () { go(x.page); } });
      var b = el('button', 'step-x', '✕');
      b.type = 'button';
      b.setAttribute('aria-label', '「' + x.title + '」をしばらく隠す');
      b.addEventListener('click', function () { steps.hidden = W.hideStep(steps.hidden, x.id, Date.now()); render(); });
      w.appendChild(b);
      g.appendChild(w);
    });
  }

  /* ---------- ホーム ---------- */
  function renderHomeRoot(box) {
    var o = state.open, ch = o.character;
    // 数字の列（銀貨・保留・記録）。12-24 スタミナなし：行動力は出さない
    var pendN = W.pendingItems(o, Date.now()).length;
    var stats = el('div', 'home-stats');
    [['ic ic-silver', W.fmtInt(ch.money), '銀貨'],
     ['ic ic-ui-act', String(pendN), '保留'], ['ic ic-calendar', String((ch.log || []).length), '記録']].forEach(function (x) {
      var s = el('span', 'home-stat');
      s.appendChild(icon(x[0]));
      s.appendChild(el('b', null, x[1]));
      s.appendChild(el('small', null, x[2]));
      stats.appendChild(s);
    });
    box.appendChild(stats);
    renderNextSteps(box); // 12-24 次の一手
    // 家族の列（横にすべらせる）
    sec(box, '家族');
    var fam = el('div', 'fam-row'), cards = W.familyCards(E, ch);
    cards.forEach(function (c) {
      var b = el('button', 'fam-card' + (c.away ? ' away' : ''));
      b.type = 'button';
      var pic = el('span', 'fam-pic');
      if (c.sprite) { pic.style.backgroundImage = artVar(c.sprite.src); pic.style.backgroundPosition = (c.sprite.col * 50) + '% ' + (c.sprite.row * 100) + '%'; }
      b.appendChild(pic);
      b.appendChild(el('span', 'fam-name', c.name));
      b.appendChild(el('span', 'fam-rel', c.rel));
      b.addEventListener('click', function () { state.ui = W.uiGoTab(state.ui, 'fam'); go(c.kind === 'spouse' ? 'spouse' : 'kids'); });
      fam.appendChild(b);
    });
    var add = el('button', 'fam-card add');
    add.type = 'button';
    add.appendChild(el('span', 'fam-pic'));
    add.appendChild(el('span', 'fam-name', cards.length ? '出会い' : '家族はまだ'));
    add.appendChild(el('span', 'fam-rel', '掲示板へ'));
    add.addEventListener('click', function () { state.ui = W.uiGoTab(state.ui, 'fam'); go('board'); });
    fam.appendChild(add);
    box.appendChild(fam);

    var pend = W.pendingItems(o, Date.now()), sum = W.offlineSummary(state.reports, ch.charId);
    sec(box, 'お知らせ');
    var g = grp(box);
    row(g, { label: '保留中の選択', pill: pend.length ? String(pend.length) : null, value: pend.length ? null : 'なし', onClick: function () { go('pending'); } });
    row(g, { label: '留守のあいだ', value: sum.empty ? 'なし' : 'ゲーム' + sum.years + '年', onClick: function () { go('offline'); } });
    sec(box, '自分');
    var g2 = grp(box);
    var best = ch.rank ? (E.ABILITIES.filter(function (a) { return a.id === ch.rank.ability; })[0] || {}).name : null;
    row(g2, { label: '能力と技能', value: best ? best + ' ' + ch.rank.name : '', onClick: function () { go('abilities'); } });
    row(g2, { label: 'できごとの記録', value: (ch.log || []).length + '件', onClick: function () { go('records'); } });
    // 12-20 段階② バッチ2：進化（古い返事にはないので出さない）。装備・流派・師匠は「戦い」タブへ移した
    var evv = W.evolutionView(o, E), pills = W.selfPills(o);
    if (evv) row(g2, { label: '進化', pill: pills.evolution, value: pills.evolution ? null : evv.summary, onClick: function () { go('evolution'); } });
    if (W.s4 && W.s4.hasStage4(o)) row(g2, { label: '称号', value: W.s4.titleRowValue(o), onClick: function () { go('titles'); } }); // 12-24 段階④
    sec(box, '世界');
    var g3 = grp(box);
    var cal = W.worldCalendar(o);
    row(g3, { label: (cal.year === null ? '' : W.yearText(cal.year)) + (cal.season ? ' ' + cal.season : ''), value: W.worldLine(E, o) });
    var tr = W.treasuryText(o, E);
    if (tr) row(g3, { label: tr.label, sub: tr.multText, tall: true, value: tr.value, valueCls: tr.low ? 'bad' : null });
    // 12-20 段階③ まとまり①：世界情勢の地図・年代記・税と物価（古い返事には出さない）
    if (W.hasStage3(o)) {
      row(g3, { label: '世界情勢の地図', value: W.worldStateRowValue(o) || '', onClick: function () { go('worldMap'); } });
      row(g3, { label: '年代記', onClick: function () { go('chronicle'); } });
      row(g3, { label: '税と物価', value: W.priceText(o.prices && o.prices.price) || '', onClick: function () { go('tax'); } });
      if (W.warHomeRow(o)) row(g3, { label: '戦争', value: W.warRowValue(o, Date.now()), valueCls: 'bad', onClick: function () { go('war'); } }); // 12-23 段階③ まとまり③④
    }
    note(box, cal.shared
      ? '塔暦はみんなで同じ暦です。2026年12月18日を含む年が塔暦1年です。季節は現実8時間の1年を、春夏秋冬に2時間ずつ分けたものです。'
      : '⚠ 塔暦の年は、今のキャラの生まれ年＋年齢です。季節は現実8時間の1年を4つに分けたものです。');
  }

  function openPendingSheet(item) {
    openSheet({
      title: item.title, text: item.text,
      options: item.options.map(function (label, i) {
        return { label: label, run: function () {
          act('resolve_choice', { uid: item.uid, optionIndex: i }, { done: function (r) {
            var res = r.result && r.result.resolved;
            toast('「' + label + '」を選んだ。' + (res && res.text ? res.text : ''));
          } });
        } };
      }),
      note: item.leftText ? '選ばないと あと' + item.leftText + 'で自動で選ばれます' : '', cancel: true
    });
  }
  function renderPending(box) {
    var items = W.pendingItems(state.open, Date.now());
    note(box, '選ばないと、ゲーム1年（現実8時間）で自動で選ばれます。');
    if (!items.length) { later(box, '今は保留中の選択はありません。', 'なし'); return; }
    var g = grp(box);
    items.forEach(function (it) {
      row(g, { label: it.title, sub: it.text, tall: true, value: it.leftText ? 'あと' + it.leftText : '', onClick: function () { openPendingSheet(it); } });
    });
  }

  function renderOffline(box) {
    var ch = state.open.character, s = W.offlineSummary(state.reports, ch.charId);
    if (s.empty) {
      note(box, 'このログインのあいだに受け取ったまとめはありません。ログアウト中に進んだ分は、次に開いたときにここに出ます。');
      return;
    }
    sec(box, 'ゲーム' + s.years + '年のまとめ（能力の変化）');
    var g = grp(box);
    if (!s.abilities.length) row(g, { label: '目立った変化はありません' });
    s.abilities.forEach(function (a) { row(g, { label: a.name, value: a.text, valueCls: a.diff > 0 ? 'good' : 'bad' }); visCount(g.lastChild, a.diff); });
    sec(box, '大きな出来事');
    var g2 = grp(box);
    if (!s.events.length) row(g2, { label: 'ありません' });
    s.events.forEach(function (e) { var tr = textRow(g2, e.when, e.text), tn = W.eventTone(e.type); if (tn) tr.classList.add('ev-' + tn); visEventRow(tr, e, tn); }); // 12-23 段階③ まとまり③④：良い＝金・悪い＝赤の印
    later(box, '銀貨の増え減りは、まだサーバーのまとめに入っていません。', 'あとで');
  }

  function renderAbilities(box) {
    var ch = state.open.character;
    var geo = W.radarGeometry(W.radarItems(E, ch));
    var wrap = el('div', 'radar-wrap');
    var s = svg('svg', { viewBox: '0 0 ' + geo.width + ' ' + geo.height, width: geo.width, height: geo.height, role: 'img', 'aria-label': '12能力のレーダーグラフ', class: 'radar' });
    geo.rings.forEach(function (r) { s.appendChild(svg('polygon', { points: r.points, fill: 'none', stroke: r.outer ? '#6a5747' : '#2c241f', 'stroke-width': 1 })); });
    geo.axes.forEach(function (x) { s.appendChild(svg('line', { x1: geo.cx, y1: geo.cy, x2: x.x, y2: x.y, stroke: '#3a2f27', 'stroke-width': 1 })); });
    s.appendChild(svg('polygon', { points: geo.poly, fill: 'rgba(167,40,58,0.38)', stroke: '#e0798a', 'stroke-width': 2 }));
    geo.labels.forEach(function (l) {
      var t = svg('text', { x: l.x, y: l.y, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: '#d0bea5', 'font-size': 12 });
      t.textContent = l.text;
      s.appendChild(t);
    });
    wrap.appendChild(s);
    box.appendChild(wrap);
    var p = el('p', 'mut center', '輪は技能の10段階（内側から見習い→外側が伝説）');
    box.appendChild(p);
    W.abilityGroups(E, ch).forEach(function (g) {
      sec(box, g.name);
      var gg = grp(box);
      g.items.forEach(function (a) {
        var r = el('div', 'li');
        var an = el('span', 'ab-name');
        var aIcon = W.abilityIconClass(a.id);
        if (aIcon) an.appendChild(icon(aIcon + ' ab-icon'));
        an.appendChild(document.createTextNode(a.name));
        r.appendChild(an);
        var bar = el('span', 'ab-bar'), fill = el('span');
        fill.style.width = Math.round(a.ratio * 100) + '%';
        bar.appendChild(fill);
        r.appendChild(bar);
        r.appendChild(el('span', 'ab-stage', a.stage));
        r.appendChild(el('span', 'ab-val', a.valueText));
        gg.appendChild(r);
      });
    });
    var gs0 = W.abilityGroups(E, ch), fromServer = gs0.length && gs0[0].items.length && gs0[0].items[0].fromServer;
    note(box, fromServer ? '技能の値は、今までの最高の能力の値（受け継いだ分を含む）です。年を取って能力が下がっても、段階は下がりません。'
      : '⚠ 段階は今の能力の値で出しています（技能の値がサーバーの返事にありません）。');
  }

  function renderRecords(box) {
    var items = W.logItems(state.open.character);
    if (!items.length) { note(box, 'まだ記録はありません。'); return; }
    var g = grp(box, 'gap');
    items.forEach(function (it) { textRow(g, it.when, it.text); });
  }

  /* ---------- 行動 ---------- */
  /* ---------------- 12-24 自由：仕掛ける・小さな団・志（計算とことばは logic.js、できる・できないはサーバー） ---------------- */
  function freeErr(e) { return e instanceof ApiErr && /[ぁ-んァ-ヶ一-龠]/.test(e.message || '') ? String(e.message).replace(/。$/, '') : s3cErr('deal', e); }
  function freeLoad(action, params, key) { s3c()[key + 'Err'] = null; return act(action, params || {}, { done: function (r) { s3c()[key] = r.result; }, fail: function (e) { s3c()[key + 'Err'] = freeErr(e); } }); }
  function freeDo(action, params, okText) { return act(action, params || {}, { done: function (r) { var t = okText ? okText(r.result || {}) : null; if (t) toast(t); }, fail: function (e) { toast(freeErr(e), 'error'); } }); }
  // 仕掛けられることの一覧（人か場所）。できることが上、できないことは灰色で条件つき
  function dealRows(box, target, reload) {
    var v = s3c().deals, key = target.npc || target.place;
    if (s3c().dealsFor !== key) { s3c().deals = null; v = null; }
    if (!v) { if (s3c().dealsErr) note(box, s3c().dealsErr).classList.add('warn'); row(grp(box), { label: state.acting ? '読んでいます…' : 'できることを見る', disabled: state.acting, onClick: function () { s3c().dealsFor = key; freeLoad('deal_list', target, 'deals'); } }); return; }
    if (v.npc) note(box, W.dealMoodText(v.npc));
    var ok = v.items.filter(function (x) { return x.ok; }), ng = v.items.filter(function (x) { return !x.ok; });
    var run = function (x, extra) {
      freeDo('deal_do', Object.assign({ verb: x.id }, target, extra || {}), W.dealResultText).then(function (r) { if (r) reload(); });
    };
    var g = grp(box, 'cardg');
    ok.forEach(function (x) {
      row(g, { label: x.name, sub: W.dealSubText(x), tall: true, disabled: state.acting, value: typeof x.percent === 'number' ? x.percent + '%' : null, valueCls: x.percent < 50 ? 'bad' : null, onClick: function () {
        if (x.id === 'rumor') return openSheet({ title: 'どんなうわさを流しますか', text: W.dealSubText(x), options: [{ label: '自分の良いうわさ', run: function () { run(x, { rumor: 'self' }); } }, { label: '町を安心させるうわさ', run: function () { run(x, { rumor: 'calm' }); } }, { label: '騒ぎを起こすうわさ', run: function () { run(x, { rumor: 'trouble' }); } }] });
        confirmSheet(x.name, W.dealConfirmText(x), x.name, function () { run(x); });
      } });
    });
    if (ng.length) { sec(box, 'まだできないこと'); var g2 = grp(box, 'cardg'); ng.forEach(function (x) { row(g2, { label: x.name, sub: String(x.why || '').replace(/。$/, ''), tall: true, cls: 'off locked-li' }); }); }
  }
  function renderDeals(box) { // 町や場所でできること・届いた申し込み・人に申し込む
    var c = s3c(), at = c.dealPlace || 'town';
    sec(box, '場所を選ぶ');
    box.appendChild(segButtons('free-seg', W.DEAL_PLACES, function (x) { return x.id === at; }, function (x) { c.dealPlace = x.id; c.dealsFor = x.id; c.deals = null; freeLoad('deal_list', { place: x.id }, 'deals'); }));
    dealRows(box, { place: at }, function () { if (onPage('deals')) freeLoad('deal_list', { place: at }, 'deals'); });
    sec(box, 'ほかのプレイヤーへ（相手が受けると成り立つ）');
    var form = el('form', 'pad row-form'), input = el('input', 'in'), sum = el('input', 'in'); form.noValidate = true;
    input.type = 'text'; input.id = 'deal-target'; input.placeholder = '例：ミナ#0421'; input.autocomplete = 'off'; input.setAttribute('aria-label', '相手の名前#番号'); input.value = c.dealTo || ''; input.addEventListener('input', function () { c.dealTo = input.value; });
    sum.type = 'text'; sum.inputMode = 'numeric'; sum.id = 'deal-silver'; sum.placeholder = '銀貨の額'; sum.autocomplete = 'off'; sum.setAttribute('aria-label', '銀貨の額'); sum.value = c.dealSilver || ''; sum.addEventListener('input', function () { c.dealSilver = sum.value; });
    var b = el('button', 'btn mini pri', '選ぶ'); b.type = 'submit'; b.disabled = state.acting; form.appendChild(input); form.appendChild(sum); form.appendChild(b);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault(); var t = W.parseFriendDisplay(input.value); if (!t.ok) return toast(t.error, 'error');
      var silver = Math.floor(Number(String(sum.value).normalize('NFKC').replace(/[^0-9]/g, '')) || 0);
      var send = function (deal) { return function () { freeDo('deal_offer', { target: t.display, deal: deal, silver: silver }, function () { return t.display + 'に申し込みました（1日で消えます）'; }); }; };
      openSheet({ title: t.display + 'に申し込む', text: '銀貨は、相手が受けたときに動きます。', options: [{ label: '銀貨' + W.fmtInt(silver) + 'を贈る', run: send('gift') }, { label: '頼みごとをする（恩を1つ借りる）', run: send('ask') }, { label: '銀貨' + W.fmtInt(silver) + 'で1日雇う', run: send('hire') }] });
    });
    box.appendChild(form);
    sec(box, '届いた申し込み');
    var g = grp(box), ib = c.dealIn ? c.dealIn.deals : null;
    if (!ib) row(g, { label: state.acting ? '読んでいます…' : '申し込みを見る', disabled: state.acting, onClick: function () { freeLoad('deal_inbox', {}, 'dealIn'); } });
    else if (!ib.length) row(g, { label: 'ありません' });
    (ib || []).forEach(function (d) {
      var ans = function (yes) { return function () { freeDo('deal_answer', { tradeId: d.id, accept: yes }, function (r) { return r.message || (yes ? '受けました' : '取り下げました'); }).then(function (r) { if (r && onPage('deals')) freeLoad('deal_inbox', {}, 'dealIn'); }); }; };
      row(g, { label: (d.mine ? d.to + 'へ：' : d.from + 'から：') + (W.DEAL_NAMES[d.deal] || d.deal), sub: d.silver ? '銀貨' + W.fmtInt(d.silver) : '銀貨なし', tall: true, cls: 'wrap', extra: btns(d.mine ? [miniBtn('取り下げる', ans(false))] : [miniBtn('受ける', ans(true), true), miniBtn('断る', ans(false))]) });
    });
  }
  /* ---- 小さな団 ---- */
  function flagEl(f) { var s = el('span', 'band-flag fs-' + f.shape + ' fg-' + f.ground + ' fi-' + f.ink, W.FLAG_MARKS[f.symbol] || '★'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', '旗：' + W.flagText(f)); return s; }
  function bandGo(action, params, okText) { return freeDo(action, params, okText).then(function (r) { if (r && onPage('band')) return freeLoad('band_get', {}, 'band'); }); }
  function bandForm(box, b) { // 作る・名前と旗を変える
    var c = s3c(), d = c.bandDraft || (c.bandDraft = { name: b ? b.name : '', flag: b ? Object.assign({}, b.flag) : { shape: 'banner', symbol: 'star', ground: 'blue', ink: 'white' } }), F = c.band.flags;
    var p = padBox(box, 'band-face'); p.appendChild(flagEl(d.flag));
    var form = el('form', 'pad row-form'), input = el('input', 'in'); form.noValidate = true; input.type = 'text'; input.id = 'band-name'; input.maxLength = 10; input.placeholder = '団の名前（10文字まで）'; input.autocomplete = 'off'; input.setAttribute('aria-label', '団の名前'); input.value = d.name; input.addEventListener('input', function () { d.name = input.value; });
    var s = el('button', 'btn mini pri', b ? '変える' : '団を作る'); s.type = 'submit'; s.disabled = state.acting; form.appendChild(input); form.appendChild(s);
    form.addEventListener('submit', function (ev) { ev.preventDefault(); c.bandEdit = false; bandGo(b ? 'band_edit' : 'band_create', { name: d.name.trim(), flag: d.flag }, function () { c.bandDraft = null; return b ? '団の名前と旗を変えました' : '団「' + d.name.trim() + '」を作りました'; }); });
    box.appendChild(form);
    [['shape', '旗の形', 'shape'], ['symbol', 'しるし', 'symbol'], ['ground', '地の色', 'color'], ['ink', 'しるしの色', 'color']].forEach(function (k) {
      sec(box, k[1]); box.appendChild(segButtons('free-seg', F[k[2]].map(function (x) { return { id: x[0], label: x[1] }; }), function (x) { return d.flag[k[0]] === x.id; }, function (x) { d.flag[k[0]] = x.id; renderScroll(); }));
    });
  }
  function askLine(box, id, ph, label, run) {
    var f = el('form', 'pad row-form'), i = el('input', 'in'), b = el('button', 'btn mini pri', label), c = s3c(); f.noValidate = true; i.type = 'text'; i.id = id; i.placeholder = ph; i.autocomplete = 'off'; i.setAttribute('aria-label', ph); i.value = c[id] || ''; i.addEventListener('input', function () { c[id] = i.value; }); b.type = 'submit'; b.disabled = state.acting;
    f.appendChild(i); f.appendChild(b); f.addEventListener('submit', function (ev) { ev.preventDefault(); run(i.value); }); box.appendChild(f);
  }
  function renderBand(box) {
    var c = s3c(), v = c.band, b = v && v.band;
    if (!v) { if (c.bandErr) note(box, c.bandErr).classList.add('warn'); row(grp(box), { label: state.acting ? '読んでいます…' : '団を見る', disabled: state.acting, onClick: function () { freeLoad('band_get', {}, 'band'); } }); return; }
    if (v.invites.length) {
      sec(box, '届いた誘い'); var gi = grp(box);
      v.invites.forEach(function (x) { var a = function (yes) { return function () { bandGo('band_answer', { inviteId: x.id, accept: yes }, function () { return yes ? '「' + x.name + '」に入りました' : '断りました'; }); }; }; row(gi, { label: x.name, sub: x.from + 'から', tall: true, cls: 'wrap', extra: btns([miniBtn('入る', a(true), true), miniBtn('断る', a(false))]) }); });
    }
    if (!b) { sec(box, '団を作る'); note(box, 'だれでも作れます。10人まで。入っても、能力や稼ぎは変わりません。'); bandForm(box, null); return; }
    var p = padBox(box, 'band-face'); p.appendChild(flagEl(b.flag)); p.appendChild(el('h2', 'band-name', b.name));
    if (c.bandEdit) { bandForm(box, b); row(grp(box, 'gap'), { label: 'やめる', chevron: false, onClick: function () { c.bandEdit = false; c.bandDraft = null; renderScroll(); } }); return; }
    sec(box, '団の人（' + b.count + '/' + b.max + '）'); var g = grp(box);
    b.members.forEach(function (m) {
      row(g, { label: m.display, value: m.leader ? '団長' : (m.me ? '自分' : null), extra: b.isLeader && !m.me ? miniBtn('…', function () { openSheet({ title: m.display, options: [{ label: '団長をゆずる', run: function () { bandGo('band_lead', { target: m.display }, function () { return '団長をゆずりました'; }); } }, { label: '団から外す', run: function () { confirmSheet('団から外す', m.display + 'を団から外します。また誘うこともできます。', '外す', function () { bandGo('band_kick', { target: m.display }, function () { return '外しました'; }); }); } }] }); }) : null });
    });
    b.npcs.forEach(function (n) { row(g, { label: n.name, value: '世界の人', extra: b.isLeader ? miniBtn('外す', function () { confirmSheet('団から外す', n.name + 'を団から外します。', '外す', function () { bandGo('band_kick', { npc: n.npc }, function () { return '外しました'; }); }); }) : null }); });
    if (b.isLeader) {
      sec(box, '人を誘う'); askLine(box, 'band-target', '例：ミナ#0421', '誘う', function (x) { var t = W.parseFriendDisplay(x); if (!t.ok) return toast(t.error, 'error'); bandGo('band_invite', { target: t.display }, function () { return t.display + 'を誘いました（3日で消えます）'; }); });
      note(box, '世界の人は、その人の画面の「団に誘う」から誘えます。');
    }
    sec(box, '団の財布'); row(grp(box), { label: 'たまっている銀貨', value: W.fmtInt(b.purse) });
    var amount = function (x) { return Math.floor(Number(String(x).normalize('NFKC').replace(/[^0-9]/g, '')) || 0); };
    askLine(box, 'band-put', '入れる銀貨の額', '入れる', function (x) { var n = amount(x); confirmSheet('財布に入れる', '銀貨' + W.fmtInt(n) + 'を団の財布に入れます。出せるのは団長だけです。', '入れる', function () { bandGo('band_purse', { put: n }, function () { return '銀貨' + W.fmtInt(n) + 'を入れました'; }); }); });
    if (b.isLeader) askLine(box, 'band-pay', '渡す銀貨の額', '渡す', function (x) { var n = amount(x); openSheet({ title: 'だれに渡しますか', text: '銀貨' + W.fmtInt(n), options: b.members.map(function (m) { return { label: m.display, run: function () { bandGo('band_purse', { pay: n, target: m.display }, function () { return m.display + 'に渡しました'; }); } }; }) }); });
    var g3 = grp(box, 'gap');
    if (b.isLeader) row(g3, { label: '名前と旗を変える', onClick: function () { c.bandEdit = true; c.bandDraft = null; renderScroll(); } });
    else row(g3, { label: '団長を引き継ぐ', sub: '団長が現実14日開いていないときだけ', tall: true, onClick: function () { bandGo('band_lead', { take: true }, function () { return '団長を引き継ぎました'; }); } });
    row(g3, { label: '団を抜ける', danger: true, chevron: false, onClick: function () { confirmSheet('団を抜ける', b.members.length > 1 ? '抜けたあとは、団のチャットも読めなくなります。' + (b.isLeader ? '団長は、一番早く入った人に移ります。' : '') : '最後の1人なので、団はなくなります。財布の銀貨は自分に戻ります。', '抜ける', function () { bandGo('band_leave', {}, function (r) { return r.ended ? '団を閉じました' : '団を抜けました'; }); }); } });
    if (b.log.length) infoBox(box, '団の記録', b.log.slice(-8).reverse().map(function (x) { return x.text.replace(/。$/, ''); }));
  }
  /* ---- 志を変える（現実7日に1回）・志で絞る ---- */
  function pathSheet() {
    var ch = state.open.character;
    openSheet({ title: '志を変える', text: '志は「得意」です。得意な道の能力は1.3倍伸びます。現実7日に1回変えられます。', options: E.PATHS.filter(function (x) { return x.id !== ch.path; }).map(function (x) { return { label: x.name, run: function () { freeDo('set_path', { path: x.id }, function () { return '志を「' + x.name + '」に改めました'; }); } }; }) });
  }
  // 選べるものが増えたので、志で絞る（始めは自分の志とだれでも）。どの志も選べる
  function pathFilter(box, list) {
    var ch = state.open.character, c = state.c, now = c.pathTab || ch.path; if (!ch.path || !list.some(function (x) { return x.path && x.path !== ch.path; })) return list;
    box.appendChild(segButtons('free-seg', W.pathTabs(E, ch.path), function (x) { return x.id === now; }, function (x) { c.pathTab = x.id; renderScroll(); }));
    return list.filter(function (x) { return now === 'common' ? !x.path : x.path === now; });
  }
  // 12-24 まだできないこと（灰色・理由と条件つき。W.lockedView）
  function lockedSec(box, page) {
    var list = W.lockedView(state.open, page); if (!list.length) return;
    sec(box, 'まだできないこと'); var g = grp(box, 'cardg');
    list.forEach(function (x) { row(g, { label: x.label, sub: x.why, tall: true, cls: 'off locked-li' }); });
  }
  function renderActRoot(box) {
    var o = state.open, ch = o.character, lists = W.actionLists(E, o.status);
    // 12-20 戦いタブ：狩り・大陸の主・腕試し・塔・作戦は「戦い」タブへ移した
    var stv = W.starterView(o), rc = rowcCtx(); // 12-24 案C：行の左の絵と札の枠
    sec(box, '行う');
    var g = grp(box, 'cardg');
    row(g, { ic: rowcIc('act.train', rc), label: '修行', value: lists.train.length ? (lists.train[0].tier ? lists.train[0] : lists.train[lists.train.length - 1]).name + (lists.train.length > 1 ? 'ほか' : '') : 'なし', onClick: function () { go('train'); } });
    row(g, { ic: rowcIc('act.request', rc), label: '依頼', value: lists.request.length + '件', onClick: function () { go('request'); } });
    if (stv) row(g, { ic: rowcIc('act.starter', rc), label: '始めたばかりの依頼', pill: String(stv.quests.length), onClick: function () { go('starter'); } });
    // 12-20 段階③ まとまり①：職業・旅（古い返事には出さない）
    if (W.hasStage3(o)) {
      sec(box, '暮らし');
      var gS3 = grp(box, 'cardg'), pq = W.profQuestPending(o);
      row(gS3, { ic: rowcIc('act.profs', rc), label: '職業', pill: pq ? '昇格の依頼' : null, value: pq ? null : W.profRowValue(o, s3c().profs), onClick: function () { go('profs'); } });
      row(gS3, { ic: rowcIc('act.travel', rc), label: '旅と通行証', value: W.travelRowValue(o), onClick: function () { go('travel'); } });
    }
    // 12-23 段階③ まとまり②：市場・トレード（古い返事には出さない）
    if (W.hasStage3B(o)) {
      sec(box, '商い');
      var gS3b = grp(box, 'cardg');
      row(gS3b, { ic: rowcIc('act.market', rc), label: '市場', value: W.marketRowValue(s3c().mkt), onClick: function () { go('market'); } });
      row(gS3b, { ic: rowcIc('act.trades', rc), label: 'トレード', pill: W.tradeRowPill(o, s3c().tradesWaiting), onClick: function () { go('trades'); } });
    }
    // 12-23 段階③ まとまり③④：勢力・手配書（古い返事には出さない）
    if (W.hasStage3C(o)) {
      sec(box, '勢力');
      var gS3c = grp(box, 'cardg');
      row(gS3c, { ic: rowcIc('act.factions', rc), label: '勢力', value: W.factionRowValue(o), onClick: function () { go('factions'); } });
      row(gS3c, { ic: rowcIc('act.wanted', rc), label: '懸賞金と手配書', value: W.wantedRowValue(o), onClick: function () { go('wanted'); } });
    }
    sec(box, '留守のあいだ');
    var g2 = grp(box, 'cardg');
    row(g2, { ic: rowcIc('act.policy', rc), label: '方針', value: W.policyText(E, (o.status && o.status.policy) || ch.policy), onClick: function () { go('policy'); } });
    if (!ch.path) note(box, '成人の儀で志を選ぶと、志ごとの修行・依頼・方針が増えます。');
    if (ch.path) { var gP = grp(box, 'cardg'); row(gP, { label: '志（得意）', sub: '現実7日に1回変えられます', tall: true, value: (E.PATHS.filter(function (x) { return x.id === ch.path; })[0] || {}).name, onClick: pathSheet }); }
    if (o.dealsWaiting !== undefined) { sec(box, '人と場所'); var gD = grp(box, 'cardg'); row(gD, { label: '仕掛ける', sub: 'うわさ・屋台・忍びこむ・道場破り・祭りなど', tall: true, pill: o.dealsWaiting ? '申し込み' + o.dealsWaiting : null, onClick: function () { go('deals'); } });
      row(gD, { label: W.continentNameOf(E, ch.continent) + 'の人々に', sub: '頼む・雇う・教わる・だます・盗む・挑むなど', tall: true, onClick: function () { go('npcs'); } }); }
    lockedSec(box, 'act');
  }
  // count（12-24）：まとめてする回数（修行・依頼だけ。1なら送らない）
  function doSpend(policyId, page, count) {
    act('spend_action', count > 1 ? { policyId: policyId, count: count } : { policyId: policyId }, {
      done: function (r) { var t = W.actionResultText(E, r.result && r.result.action); state.c.lastResult[page] = '前回：' + t; resultOr(W.rw.fromAction(E, r.result && r.result.action), t); } // 12-24 案A：結果の窓
    });
  }
  // 世界を動かせる今日の回数を使い切ったときだけ出す一言（12-24 本人「1B」）
  function worldNote(box) { var t = W.worldShareText(state.open); if (t) note(box, t); }
  function renderActionList(box, kind, page, verb) {
    var o = state.open, list = W.actionLists(E, o.status)[kind];
    // 12-24 スタミナなし：何回でもできる。「1回」「まとめて10回」を選ぶ（選んだ方は覚えておく）
    var opts = W.batchOptions(o.status), n = opts.some(function (x) { return x.n === state.c.batch; }) ? state.c.batch : 1;
    sec(box, '何回でもできます');
    if (opts.length > 1) box.appendChild(segButtons('batch-seg', opts, function (x) { return x.n === n; }, function (x) { state.c.batch = x.n; renderScroll(); }));
    list = pathFilter(box, list); // 12-24 だれでも全部選べる
    var g = grp(box, 'cardg');
    if (!list.length) row(g, { label: 'この志で選べるものはありません' });
    list.forEach(function (x) {
      // 12-24 案C：左に志の道の絵、説明の前に伸びやすい能力・銀貨のアイコン（わからないものは出さない）
      row(g, { ic: W.rowc ? W.rowc.itemIcon(E, x) : null, fx: W.rowc ? W.rowc.effects(E, x) : null, label: x.name, sub: x.note, tall: true,
        extra: miniBtn(verb + (n > 1 ? '×' + n : ''), function () { doSpend(x.id, page, n); }, true) });
    });
    if (state.c.lastResult[page]) note(box, state.c.lastResult[page]);
    var qn = W.questNextText(E, o.status, kind === 'train' ? '修行' : '依頼'); // 12-24 依頼と修行の段
    if (o.status && o.status.quests) note(box, '見込みは能力が高いほど上がります。失敗しても、' + (kind === 'train' ? '伸びが半分' : '銀貨が4分の1') + 'になるだけです。' + qn);
    if (kind === 'request') note(box, '戦いありの依頼は、負けると瀕死になることがあります（まれに戦死）。' + (n > 1 ? 'まとめているときは、そこで止まります。' : ''));
    if (kind === 'request') worldNote(box);
  }
  function renderTower(box) {
    var o = state.open, tv = W.towerView(o.status);
    if (!tv) { note(box, '塔の情報がありません。'); return; }
    healCard(box);
    var head = el('div', 'tower-head');
    if (tv.next) {
      head.appendChild(el('p', 'mut', '次の階'));
      head.appendChild(el('p', 'tower-floor', tv.next + '階'));
      var line = el('p');
      line.appendChild(document.createTextNode('勝つ見込み '));
      line.appendChild(el('strong', null, tv.percent === null ? '—' : tv.percent + '%'));
      head.appendChild(line);
      head.appendChild(el('p', 'mut', '危険度' + tv.danger + '・負けても死なない（瀕死で戻る）'));
    } else {
      head.appendChild(el('p', 'tower-floor', '最上階'));
      head.appendChild(el('p', 'mut', tv.floors + '階まで登りきった'));
    }
    box.appendChild(head);
    var p = padBox(box, 'stack');
    var climb = W.actionLists(E, o.status).tower;
    var b = btn('挑む', function () { doSpend(climb ? climb.id : 'climb_tower', 'tower'); }, 'pri');
    b.disabled = state.acting || !tv.canClimb || !tv.next;
    p.appendChild(b);
    if (tv.blockedText) p.appendChild(el('p', 'mut center', tv.blockedText));
    if (state.c.lastResult.tower) note(box, state.c.lastResult.tower);
    sec(box, '記録');
    var g = grp(box);
    row(g, { label: '自己最高', value: tv.highest + '階' });
    row(g, { label: '階の数', value: tv.floors + '階' });
    var tid = tv.towerId || o.character.continent;
    var first = o.towerFirsts && o.towerFirsts[tid];
    row(g, { label: '最上階の一番乗り', value: first ? (first.display || first.name) : 'まだいない' });
    (o.titles || []).filter(function (t) { return t.towerId === tid; }).forEach(function (t) { row(g, { label: '称号', value: t.name }); });
    if (W.hasStage3B(o)) { var gTw = grp(box, 'gap'); row(gTw, { label: '塔の争い（7つの塔の持ち主）', onClick: function () { go('towerWar'); } }); } // 12-23 段階③ まとまり②
    later(box, 'ほかの人の最高の階（この塔のいちばん上）は、まだサーバーが返しません。');
  }
  function renderPolicy(box) {
    var o = state.open, ch = o.character, d = state.c.policyDraft, lists = W.actionLists(E, o.status);
    if (!d) { enterPage('policy'); d = state.c.policyDraft; }
    sec(box, '選んだ方針と割合（2つまで）');
    var g = grp(box);
    if (!d.sel.length) row(g, { label: '下から1つか2つ選んでください' });
    var v1 = null, v2 = null;
    if (d.sel.length === 1) row(g, { label: W.policyName(E, d.sel[0]), value: '100%' });
    if (d.sel.length === 2) {
      v1 = row(g, { label: W.policyName(E, d.sel[0]), value: d.share1 + '%' }).querySelector('.v');
      var sr = el('div', 'li');
      var range = el('input');
      range.type = 'range'; range.min = '1'; range.max = '99'; range.step = '1'; range.value = String(d.share1);
      range.setAttribute('aria-label', W.policyName(E, d.sel[0]) + 'の割合');
      range.addEventListener('input', function () {
        d.share1 = Number(range.value);
        v1.textContent = d.share1 + '%';
        v2.textContent = (100 - d.share1) + '%';
      });
      sr.appendChild(range);
      g.appendChild(sr);
      v2 = row(g, { label: W.policyName(E, d.sel[1]), value: (100 - d.share1) + '%' }).querySelector('.v');
    }
    var path = ch.path ? (E.PATHS.filter(function (x) { return x.id === ch.path; })[0] || {}).name : null;
    sec(box, '選べる方針（' + (path ? '志：' + path : '志はまだ') + '）');
    var shown = pathFilter(box, lists.all); // 12-24 だれでも全部選べる
    var g2 = grp(box);
    shown.forEach(function (x) {
      row(g2, { label: x.name, sub: x.note, tall: true, mark: d.sel.indexOf(x.id) >= 0, chevron: false,
        onClick: function () { d.sel = W.policyToggle(d.sel, x.id); renderScroll(); } });
    });
    var p = padBox(box, 'top-gap');
    p.appendChild(btn('この方針にする', function () {
      var pol = W.buildPolicy(d.sel, d.share1);
      if (!pol) return toast('方針を1つ以上選んでください', 'error');
      act('set_policy', { policy: pol }, { done: function () { toast('留守の方針を「' + W.policyText(E, pol) + '」にしました'); } });
    }, 'pri'));
    sec(box, '留守中に亡くなったとき');
    var g3 = grp(box);
    row(g3, { label: W.afterDeathText(E, ch.afterDeath), onClick: function () { go('afterDeath'); } });
  }

  /* ---------- 家族 ---------- */
  function renderFamRoot(box) {
    var ch = state.open.character, sp = W.spouseView(E, ch), kids = W.childrenView(E, ch);
    var received = (ch.proposals || []).filter(function (p) { return p.direction === 'received'; }).length;
    var rc = rowcCtx(); // 12-24 案C
    sec(box, '家族');
    var g = grp(box, 'cardg');
    row(g, { ic: rowcIc('fam.spouse', rc), label: '配偶者', value: sp ? sp.name : 'いない', onClick: function () { go('spouse'); } });
    row(g, { ic: rowcIc('fam.kids', rc), label: '子ども', value: kids.count + '人', onClick: function () { go('kids'); } });
    if (W.s4 && W.s4.hasStage4(state.open)) row(g, { ic: rowcIc('fam.album', rc), label: 'アルバム', value: W.s4.familyRowValue(state.open), onClick: function () { go('album'); } }); // 12-24 段階④
    sec(box, '出会い');
    var g2 = grp(box, 'cardg');
    row(g2, { ic: rowcIc('fam.board', rc), label: '相手募集中の掲示板', value: received ? null : (ch.onBoard ? '載せている' : ''), pill: received ? '申し込み' + received : null, onClick: function () { go('board'); } });
    row(g2, { ic: rowcIc('fam.npcs', rc), label: W.continentNameOf(E, ch.continent) + 'の人々', value: state.c.npcs ? state.c.npcs.length + '人' : '', onClick: function () { go('npcs'); } });
    sec(box, '設定');
    var g3 = grp(box, 'cardg');
    row(g3, { ic: rowcIc('fam.settings', rc), label: '家族の設定', value: '自動の結婚 ' + (ch.autoMarry ? 'オン' : 'オフ'), onClick: function () { go('famSettings'); } });
    lockedSec(box, 'fam');
  }
  function renderSpouse(box) {
    var ch = state.open.character, sp = W.spouseView(E, ch);
    if (sp) {
      var g = grp(box, 'gap');
      row(g, { label: '名前', value: sp.name });
      row(g, { label: '種族・性別', value: sp.race + '・' + sp.sex });
      row(g, { label: '相手', value: sp.kind });
      row(g, { label: '家名', value: sp.familyName });
      var g2 = grp(box, 'gap');
      row(g2, { label: '離婚を申し出る', danger: true, chevron: false, disabled: state.acting, onClick: function () {
        confirmSheet('離婚を申し出る', '銀貨は半分ずつに分けます。子がいれば、だれが引き取るかを決めます。取り消せません。', '離婚する',
          function () { act('divorce', {}, { done: function () { toast('離婚しました'); } }); });
      } });
    } else {
      note(box, '結婚していません（結婚は16歳から）。');
      var g3 = grp(box);
      row(g3, { label: '相手募集中の掲示板', onClick: function () { go('board'); } });
      row(g3, { label: W.continentNameOf(E, ch.continent) + 'の人々', onClick: function () { go('npcs'); } });
      row(g3, { label: 'おまかせでNPCと結婚する', disabled: state.acting, onClick: function () {
        confirmSheet('おまかせでNPCと結婚する', '家族の設定の「相手の性別」に合うNPCと結婚します。家名は自分の家名のままです。', '結婚する',
          function () { act('marry_normal_npc', {}, { done: function () { toast('結婚しました'); } }); });
      } });
    }
    (ch.custody || []).forEach(function (cu) {
      if (cu.status !== 'open') return;
      var names = {};
      (ch.children || []).forEach(function (c) { if (c.personId) names[c.personId] = c.name || '（名前はまだ）'; });
      var pick = state.c.custody[cu.marriageId] || (state.c.custody[cu.marriageId] = (cu.mine || []).slice());
      sec(box, '離婚した子の引き取り' + (cu.deadlineMs ? '（あと' + W.fmtLeft(cu.deadlineMs - Date.now()) + '）' : ''));
      var g4 = grp(box);
      (cu.children || []).forEach(function (pid) {
        row(g4, { label: names[pid] || '子', mark: pick.indexOf(pid) >= 0, chevron: false, onClick: function () {
          var at = pick.indexOf(pid); if (at >= 0) pick.splice(at, 1); else pick.push(pid); renderScroll();
        } });
      });
      var p = padBox(box, 'top-gap');
      p.appendChild(btn('引き取りたい子を出す', function () {
        act('submit_custody', { marriageId: cu.marriageId, wants: pick.slice() }, { done: function () { toast('希望を出しました'); } });
      }, 'pri'));
      note(box, '期限までに出さないと「全員を引き取りたい（年上から）」とみなされます。');
    });
  }
  function renderKids(box) {
    var ch = state.open.character, v = W.childrenView(E, ch), elixir = W.itemCount(ch, E.GROWTH_ITEM_ID);
    sec(box, '子ども ' + v.count + '人' + (v.max ? '／上限' + v.max + '人' : ''));
    var g = grp(box);
    if (!v.list.length) row(g, { label: 'まだいません' });
    v.list.forEach(function (k) { row(g, { label: k.name, value: k.note }); });
    sec(box, '増やす・育てる');
    var g2 = grp(box);
    row(g2, { label: '孤児を引き取る', value: W.fmtInt(W.ADOPTION_COST) + '銀貨', disabled: state.acting, onClick: function () {
      confirmSheet('孤児を引き取る', W.fmtInt(W.ADOPTION_COST) + '銀貨を払って、12歳以下の孤児を引き取ります。結婚していなくても引き取れます。引き取った子の能力はその子自身のものです。',
        '引き取る', function () { act('adopt', {}, { done: function () { toast('孤児を引き取りました'); } }); });
    } });
    if (W.isSameSexCouple(ch)) {
      var cost = W.ADOPTION_COST + W.ADOPTION_HEIR_EXTRA;
      row(g2, { label: '養子として迎える', value: W.fmtInt(cost) + '銀貨', disabled: state.acting, onClick: function () {
        openSheet({ title: '養子として迎える（' + W.fmtInt(cost) + '銀貨）', text: '両親の能力を受け継ぐ子として迎えます。性別を選んでください。',
          options: [['male', '男の子として迎える'], ['female', '女の子として迎える']].map(function (s) {
            return { label: s[1], run: function () { act('adopt', { asHeir: true, sex: s[0] }, { done: function () { toast('養子を迎えました'); } }); } };
          }) });
      } });
    }
    var price = E.ITEMS && E.ITEMS[E.GROWTH_ITEM_ID] ? E.ITEMS[E.GROWTH_ITEM_ID].price : null;
    row(g2, { label: '成長の秘薬を買う', sub: '持っている ' + elixir + '個', tall: true, value: price ? W.fmtInt(price) + '銀貨' : '', disabled: state.acting, onClick: function () {
      confirmSheet('成長の秘薬を買う', (price ? W.fmtInt(price) + '銀貨（世界の出来事で値段が変わることがあります）。' : '') + '亡くなったとき、12歳未満の子をすぐ12歳にして、その子に移れます。',
        '買う', function () { act('buy_item', { itemId: E.GROWTH_ITEM_ID, count: 1 }, { done: function (r) { toast('成長の秘薬を買いました（' + W.fmtInt(r.result && r.result.cost) + '銀貨）'); } }); });
    } });
    note(box, '亡くなったときにどの子に移るかは「その他 → 死後の設定」で決められます。');
  }

  function loadBoard() {
    act('board_search', {}, { done: function (r) { state.c.board = (r.result && r.result.entries) || []; state.c.boardLoaded = true; } });
  }
  function familyNameOfProposal(ch, p) {
    var f = p.familyName || {};
    if (f.mode === 'new' && f.name) return f.name;
    // 申し込んだ側の家名（proposer）か、受ける側の家名（target）
    var proposerIsMe = p.direction === 'sent';
    var proposerName = proposerIsMe ? ch.familyName : p.otherFamilyName, targetName = proposerIsMe ? p.otherFamilyName : ch.familyName;
    return f.mode === 'target' ? targetName : proposerName;
  }
  function blockSheet(name, charId) {
    confirmSheet(name + 'をブロック', 'この人とのあいだの申し込みは取り消され、掲示板でもお互いに見えなくなります。', 'ブロックする', function () {
      act('block', { targetCharId: charId }, { done: function () { toast(name + 'をブロックしました'); state.c.boardLoaded = false; state.c.board = null; loadBoard(); } });
    });
  }
  function renderBoard(box) {
    var ch = state.open.character, c = state.c;
    sec(box, '自分');
    var g = grp(box);
    if (ch.onBoard) {
      row(g, { label: '掲示板に載せている', extra: miniBtn('下ろす', function () {
        act('board_unlist', {}, { done: function () { toast('掲示板から下ろしました'); } });
      }) });
    } else if (ch.married) {
      row(g, { label: '結婚しているので載せられません' });
    } else if (ch.age < 16) {
      row(g, { label: '16歳から載せられます' });
    } else {
      var r = el('div', 'li tall');
      var input = el('input', 'in');
      input.type = 'text'; input.maxLength = 100; input.placeholder = 'ひとこと（なくてもよい・100文字まで）'; input.value = c.boardNote;
      input.setAttribute('aria-label', '掲示板のひとこと');
      input.addEventListener('input', function () { c.boardNote = input.value; });
      r.appendChild(input);
      g.appendChild(r);
      row(g, { label: '自分を載せる', disabled: state.acting, onClick: function () {
        act('board_list', { note: c.boardNote.trim() }, { done: function () { toast('掲示板に載せました'); c.boardNote = ''; } });
      } });
    }
    var rec = (ch.proposals || []).filter(function (p) { return p.direction === 'received'; });
    var sent = (ch.proposals || []).filter(function (p) { return p.direction === 'sent'; });
    sec(box, '届いた申し込み（' + rec.length + '）');
    var g2 = grp(box);
    if (!rec.length) row(g2, { label: 'ありません' });
    rec.forEach(function (p) {
      var who = (p.otherFamilyName ? p.otherFamilyName + '・' : '') + (p.otherName || '');
      var fam = familyNameOfProposal(ch, p);
      row(g2, { label: who, sub: '結婚後の家名：' + fam, tall: true, cls: 'wrap', extra: btns([
        miniBtn('受ける', function () {
          confirmSheet(who + 'と結婚する', '受けると結婚します。家名は「' + fam + '」になります。', '受ける',
            function () { act('respond_proposal', { proposalId: p.id, accept: true }, { done: function () { toast('結婚しました'); } }); });
        }, true),
        miniBtn('断る', function () { act('respond_proposal', { proposalId: p.id, accept: false }, { done: function () { toast('断りました'); } }); }),
        miniBtn('ブロック', function () { blockSheet(who, p.otherCharId); })
      ]) });
    });
    sec(box, '送った申し込み（' + sent.length + '）');
    var g3 = grp(box);
    if (!sent.length) row(g3, { label: 'ありません' });
    sent.forEach(function (p) {
      var who = (p.otherFamilyName ? p.otherFamilyName + '・' : '') + (p.otherName || '');
      row(g3, { label: who, sub: '結婚後の家名：' + familyNameOfProposal(ch, p), tall: true, extra: miniBtn('取り下げる', function () {
        act('withdraw_proposal', { proposalId: p.id }, { done: function () { toast('取り下げました'); } });
      }) });
    });
    sec(box, '載っている人（16歳から）');
    var g4 = grp(box);
    if (!c.boardLoaded) row(g4, { label: state.acting ? '読んでいます…' : '一覧を読む', disabled: state.acting, onClick: loadBoard });
    else {
      if (!c.board.length) row(g4, { label: '今はだれも載っていません' });
      c.board.forEach(function (e) {
        var who = (e.familyName ? e.familyName + '・' : '') + e.name;
        var canPropose = !ch.married && ch.age >= 16;
        row(g4, { label: W.boardEntryText(E, e), sub: e.note || '', tall: true, cls: 'wrap', extra: btns([
          canPropose ? miniBtn('申し込む', function () { proposeSheet(e, who); }, true) : null,
          miniBtn('ブロック', function () { blockSheet(who, e.charId); })
        ].filter(Boolean)) });
      });
      var p2 = padBox(box, 'top-gap');
      p2.appendChild(btn('一覧を新しくする', loadBoard));
    }
    later(box, 'ブロックした人の一覧と解除は、サーバーが一覧を返さないので、まだ作れません。');
  }
  function proposeSheet(e, who) {
    var ch = state.open.character;
    openSheet({ title: who + 'に申し込む', text: '結婚したときの家名を選んでください。相手が受けると結婚します。',
      options: [
        { label: '自分の家名「' + ch.familyName + '」', primary: true, run: function () { doPropose(e, 'proposer'); } },
        { label: '相手の家名「' + (e.familyName || '—') + '」', run: function () { doPropose(e, 'target'); } },
        { label: '新しい家名を決める', run: function () { newFamilyNameSheet(who + 'に申し込む', function (name) { doPropose(e, 'new', name); }); } }
      ] });
  }
  function doPropose(e, mode, name) {
    act('propose', { toCharId: e.charId, familyName: mode === 'new' ? { mode: mode, name: name } : { mode: mode } }, { done: function () { toast('申し込みました。相手が受けると結婚します。'); } });
  }

  function loadNpcs() {
    var cont = state.open.character.continent;
    act('npc_list', { continent: cont }, { done: function (r) { state.c.npcs = (r.result && r.result.npcs) || []; state.c.npcsFor = cont; } });
  }
  function renderNpcs(box) {
    var c = state.c;
    note(box, '結婚できるのは、自分の階級が相手の決めた幅に入っているときだけ（くわしくは各人の「結婚の条件」）。');
    var g = grp(box);
    if (!c.npcs) { row(g, { label: state.acting ? '読んでいます…' : '一覧を読む', disabled: state.acting, onClick: loadNpcs }); return; }
    c.npcs.forEach(function (n) {
      row(g, { label: n.name + '・' + n.familyName, tall: true,
        sub: n.role + '・' + W.raceNameOf(E, n.race) + '・' + (n.ageBandName || '') + (n.married ? '・結婚している' : ''),
        value: n.rankName + '・好感度' + W.fmtInt(n.affection), onClick: function () { go('npc', n.slot); } });
      visThumb(g.lastChild, [V ? V.npcKey(n.slot) : null], 'vis-face', true, 0.08); // 12-24 見た目の強化
    });
  }
  var BLOCKER_TEXT = { dead: '亡くなっています', too_young: '16歳になっていません', already_married: '自分が結婚しています',
    npc_dead: '相手はもういません', npc_married: '相手は結婚しています', other_continent: '相手と同じ大陸にいません' };
  function abilityName(id) { var a = E.ABILITIES.filter(function (x) { return x.id === id; })[0]; return a ? a.name : id; }
  function renderNpc(box, slot) {
    var c = state.c, n = c.npcs ? c.npcs.filter(function (x) { return x.slot === slot; })[0] : null;
    if (!n) { note(box, c.npcs ? 'この人は見つかりません。' : '読んでいます…'); return; }
    visNpcHero(box, n); // 12-24 見た目の強化
    if (n.backstory) note(box, n.backstory);
    var g = grp(box);
    row(g, { label: '役目', value: n.role });
    row(g, { label: '種族・性別', value: W.raceNameOf(E, n.race) + '・' + W.sexName(n.sex) });
    row(g, { label: '年代', value: (n.ageBandName || '') + '（' + W.fmtInt(n.age) + '歳）' });
    row(g, { label: '階級', value: n.rankName });
    row(g, { label: '好感度', value: W.fmtInt(n.affection) + ' / 100' });
    if (n.married) row(g, { label: '結婚', value: 'している' });
    if (state.open.dealsWaiting !== undefined) { // 12-24 仕掛ける（贈る・一緒に過ごすも、この一覧にまとめる）
      sec(box, 'この人に');
      dealRows(box, { npc: n.slot }, function () { if (onPage('npc')) freeLoad('deal_list', { npc: n.slot }, 'deals').then(function () { if (onPage('npc')) loadNpcs(); }); });
      if (state.open.band && state.open.band.isLeader) row(grp(box, 'gap'), { label: '団「' + state.open.band.name + '」に誘う', sub: '好感度が' + (20 + 5 * n.rank) + '以上いります', tall: true, onClick: function () { freeDo('band_invite', { npc: n.slot }, function (r) { return r.joined + 'が団に入りました'; }); } });
    }
    sec(box, '仲良くなる（1年ごとに回数の上限あり）');
    var g2 = grp(box);
    function court(kind, label) {
      act('court_npc', { npc: n.slot, kind: kind }, { done: function (r) {
        var res = r.result || {};
        if (typeof res.affection === 'number') n.affection = res.affection;
        delete c.npcCheck[n.slot];
        var extra = res.detail && res.detail.success === true ? '（うまくいった）' : (res.detail && res.detail.success === false ? '（うまくいかなかった）' : '');
        toast(label + extra + '：好感度' + W.fmtSigned(res.gain || 0));
      } });
    }
    if (state.open.dealsWaiting === undefined) row(g2, { label: '贈り物をする', value: W.fmtInt(W.giftPrice(n.rank)) + '銀貨', extra: miniBtn('贈る', function () { court('gift', '贈り物'); }, true) });
    if (state.open.dealsWaiting === undefined) row(g2, { label: '一緒に依頼を受ける', extra: miniBtn('誘う', function () { court('request', '一緒に依頼'); }) });
    row(g2, { label: '祭りや催しに誘う', extra: miniBtn('誘う', function () { court('event', '祭りや催し'); }) });
    sec(box, '結婚');
    var chk = c.npcCheck[n.slot];
    var g3 = grp(box);
    if (!chk) {
      row(g3, { label: '結婚の条件を見る', disabled: state.acting, onClick: function () {
        act('named_marriage_check', { npc: n.slot }, { done: function (r) { c.npcCheck[n.slot] = r.result; } });
      } });
      return;
    }
    row(g3, { label: '階級（' + chk.rank.needName + '〜' + chk.rank.maxName + '）', value: chk.rank.haveName + (chk.rank.ok ? ' ✓' : ' ✕'), valueCls: chk.rank.ok ? 'good' : 'bad' });
    row(g3, { label: '好感度（' + chk.affection.need + '以上）', value: W.fmtInt(chk.affection.have) + (chk.affection.ok ? ' ✓' : ' ✕'), valueCls: chk.affection.ok ? 'good' : 'bad' });
    (chk.stats || []).forEach(function (s) {
      row(g3, { label: abilityName(s.ability) + '（' + s.need + '以上）', value: W.fmtInt(s.have) + (s.ok ? ' ✓' : ' ✕'), valueCls: s.ok ? 'good' : 'bad' });
    });
    (chk.blockers || []).forEach(function (b) { row(g3, { label: BLOCKER_TEXT[b] || b, valueCls: 'bad', value: '✕' }); });
    var p = padBox(box, 'top-gap stack');
    if (chk.ok) {
      var ch = state.open.character;
      p.appendChild(btn('結婚を申し込む', function () {
        openSheet({ title: n.name + 'と結婚する', text: '条件がそろっています。家名を選んでください。',
          options: [
            { label: '自分の家名「' + ch.familyName + '」', primary: true, run: function () { marryNamed(n, 'player'); } },
            { label: '相手の家名「' + n.familyName + '」', run: function () { marryNamed(n, 'npc'); } },
            { label: '新しい家名を決める', run: function () { newFamilyNameSheet(n.name + 'と結婚する', function (name) { marryNamed(n, 'new', name); }); } }
          ] });
      }, 'pri'));
    }
    p.appendChild(btn('条件を見直す', function () { act('named_marriage_check', { npc: n.slot }, { done: function (r) { c.npcCheck[n.slot] = r.result; } }); }));
  }
  function marryNamed(n, mode, name) {
    act('marry_named_npc', { npc: n.slot, familyName: mode === 'new' ? { mode: mode, name: name } : { mode: mode } }, { done: function () { toast(n.name + 'と結婚しました'); state.c.npcs = null; state.c.npcsFor = null; } });
  }
  function renderFamSettings(box) {
    var ch = state.open.character;
    var g = grp(box, 'gap');
    var r = el('label', 'li');
    r.appendChild(el('span', null, 'NPCと自動で結婚する'));
    var cb = el('input', 'check');
    cb.type = 'checkbox'; cb.checked = !!ch.autoMarry; cb.disabled = state.acting;
    cb.addEventListener('change', function () {
      act('set_family_settings', { autoMarry: cb.checked }, { done: function () { toast('自動の結婚を' + (cb.checked ? 'オン' : 'オフ') + 'にしました'); } });
    });
    r.appendChild(cb);
    g.appendChild(r);
    var r2 = el('div', 'li tall');
    var lab = el('label', null, '相手の性別');
    lab.setAttribute('for', 'spouse-sex');
    r2.appendChild(lab);
    var sel = el('select', 'in');
    sel.id = 'spouse-sex'; sel.disabled = state.acting;
    (E.SPOUSE_SEX_CHOICES || Object.keys(W.SPOUSE_SEX_LABELS)).forEach(function (k) {
      var op = el('option', null, W.SPOUSE_SEX_LABELS[k] || k);
      op.value = k; if (k === ch.spouseSex) op.selected = true;
      sel.appendChild(op);
    });
    sel.addEventListener('change', function () {
      act('set_family_settings', { spouseSex: sel.value }, { done: function () { toast('相手の性別を「' + (W.SPOUSE_SEX_LABELS[sel.value] || sel.value) + '」にしました'); } });
    });
    r2.appendChild(sel);
    g.appendChild(r2);
    note(box, '掲示板や街の人と結婚したいときは、自動の結婚をオフにしておくと、勝手に結婚しません。相手の性別は、自動の結婚とおまかせの結婚に使います。');
  }

  /* ---------- その他 ---------- */
  function renderMoreRoot(box) {
    var o = state.open, ch = o.character;
    var rc = rowcCtx(); // 12-24 案C
    sec(box, 'アカウント');
    var g = grp(box, 'cardg');
    row(g, { ic: rowcIc('more.name', rc), label: '名前', value: o.player.display });
    row(g, { ic: rowcIc('more.notify', rc), label: '通知', value: 'まだ', onClick: function () { go('notify'); } });
    row(g, { ic: rowcIc('more.afterDeath', rc), label: '死後の設定', value: W.afterDeathText(E, ch.afterDeath), onClick: function () { go('afterDeath'); } });
    // 12-20 段階② バッチ3：ギルド（古いサーバーには出さない）
    var gr = W.guildRowValue(o);
    if (o.band !== undefined) row(g, { label: '団', pill: (o.bandInvites || []).length ? '誘い' + o.bandInvites.length : null, value: o.band ? o.band.name + '（' + o.band.count + '人）' : 'なし', onClick: function () { go('band'); } }); // 12-24 小さな団
    if (gr !== null) row(g, { ic: rowcIc('more.guilds', rc), label: 'ギルド', value: gr, onClick: function () { go('guilds'); } });
    var gvS3 = W.govRowValue(o); // 12-20 段階③ まとまり①：入っているギルドの治め方
    if (gvS3 !== null) row(g, { ic: rowcIc('more.guildGov', rc), label: 'ギルドの治め方', value: gvS3, onClick: function () { go('guildGov'); } });
    if (W.hasStage3B(o)) row(g, { ic: rowcIc('more.auctions', rc), label: '競り', value: W.auctionRowValue(s3c().auc), onClick: function () { go('auctions'); } }); // 12-23 段階③ まとまり②
    if (W.s4 && W.s4.hasStage4(o)) { // 12-24 段階④：ランキング・年代記
      row(g, { ic: rowcIc('more.rankings', rc), label: 'ランキング', value: W.s4.rankingRowValue(o), onClick: function () { go('rankings'); } });
      if (W.hasStage3(o)) row(g, { ic: rowcIc('more.chronicle', rc), label: '世界の年代記', onClick: function () { go('chronicle'); } });
    }
    row(g, { ic: rowcIc('more.blocks', rc), label: 'ブロックした人', value: state.c.blocks ? state.c.blocks.length + '人' : '', onClick: function () { go('blocks'); } });
    lockedSec(box, 'more');
    // 12-24 結果の帯（本人「2」）：結果の帯を出す・出さない（端末に残す。切ると今までどおり上のお知らせだけ）
    row(g, { ic: rowcIc('more.resultWindow', rc), label: '結果の帯を出す', sub: '行動のあと、上に細い帯で数字だけ。出さないと今までのお知らせ',
      value: rwOn() ? '出す' : '出さない', onClick: function () {
      rwSetOn(!rwOn()); renderScroll(); toast(rwOn() ? '行動のあと、上の細い帯に結果を出します' : '結果の帯を出さず、今までのお知らせにします');
    } });
    if (window.SeptinentFeel) row(g, { ic: rowcIc('more.resultWindow', rc), label: '音を鳴らす', sub: '押したとき・画面が変わるとき。iPhoneが消音のときは鳴りません', // 12-24 アプリらしく（案3）
      value: window.SeptinentFeel.soundOn() ? '鳴らす' : '鳴らさない', onClick: function () { window.SeptinentFeel.setSound(!window.SeptinentFeel.soundOn()); render(); } });
    if (window.SeptinentW2D && !window.SeptinentW2D.on()) row(g, { label: '画面の形', value: '横の2Dにする', onClick: function () { window.SeptinentW2D.set(true); } });
    row(g, { label: 'ログアウト', danger: true, chevron: false, onClick: logout });
  }
  // ブロックした人の一覧と解除（工程10：block_list と unblock の display）
  function loadBlocks() {
    state.c.blocksLoading = true;
    return api('block_list').then(function (r) { state.c.blocks = r.result.blocked; state.c.blocksError = null; },
      function (e) { state.c.blocksError = errText(e); }).then(function () { state.c.blocksLoading = false; render(); });
  }
  function renderBlocks(box) {
    var list = state.c.blocks;
    if (!list && !state.c.blocksLoading && !state.c.blocksError) loadBlocks();
    note(box, 'ブロックした人の発言は見えず、フレンド申請も届きません。相手には知らせません。');
    if (state.c.blocksError) { note(box, state.c.blocksError); return; }
    if (!list) { note(box, '読み込み中…'); return; }
    var g = grp(box, 'gap');
    if (!list.length) { row(g, { label: 'ブロックした人はいません' }); return; }
    list.forEach(function (b) {
      row(g, { label: b.display, extra: btns([miniBtn('解除', function () {
        confirmSheet(b.display + 'のブロックを解除しますか', 'この人の発言がまた見えるようになります。フレンドは元に戻りません。', '解除する', function () {
          act('unblock', { display: b.display }, { done: function () {
            toast(b.display + 'のブロックを解除しました');
            chat.blocked = chat.blocked.filter(function (d) { return d !== b.display; });
            state.c.blocks = null;
          } });
        });
      })]) });
    });
  }
  function renderNotify(box) {
    later(box, '通知（保留中の選択・大きな出来事）は、ホーム画面に追加した人に届く仕組みと一緒に、公開の工程で作ります。今はホームの「お知らせ」で見られます。', 'あとで');
  }
  function renderAfterDeath(box) {
    var ch = state.open.character, d = state.c.adDraft, kids = W.childrenView(E, ch);
    if (!d) { enterPage('afterDeath'); d = state.c.adDraft; }
    sec(box, '亡くなったとき（ログアウト中も、この設定で自動に進みます）');
    var g = grp(box);
    row(g, { label: '子孫に移る（銀貨の' + W.percentText(E.DESCENDANT_SILVER_SHARE) + '）', mark: d.mode === 'descendant', chevron: false, onClick: function () { d.mode = 'descendant'; renderScroll(); } });
    row(g, { label: '転生する', mark: d.mode === 'rebirth', chevron: false, onClick: function () { d.mode = 'rebirth'; renderScroll(); } });
    if (d.mode === 'descendant') {
      sec(box, '移る子（12歳以上）');
      var g2 = grp(box);
      row(g2, { label: 'おまかせ（能力の合計がいちばん高い子）', mark: !d.designatedChildId, chevron: false, onClick: function () { d.designatedChildId = null; renderScroll(); } });
      kids.list.forEach(function (k) {
        row(g2, { label: k.name, sub: k.note, tall: true, mark: d.designatedChildId === k.id, chevron: false, onClick: function () { d.designatedChildId = k.id; renderScroll(); } });
      });
      var r = el('label', 'li');
      r.appendChild(el('span', null, '12歳以上の子がいないとき、成長の秘薬を使う'));
      var cb = el('input', 'check');
      cb.type = 'checkbox'; cb.checked = d.useGrowthItem;
      cb.addEventListener('change', function () { d.useGrowthItem = cb.checked; });
      r.appendChild(cb);
      g2.appendChild(r);
    }
    sec(box, d.mode === 'rebirth' ? '転生する種族と大陸' : '継ぐ子がいないとき（孤児として）の種族と大陸');
    var g3 = grp(box);
    g3.appendChild(selectRow('種族', 'ad-race', E.RACES.map(function (x) { return [x.id, x.name]; }), d.rebirthRace, function (v) { d.rebirthRace = v; }));
    g3.appendChild(selectRow('大陸', 'ad-cont', E.CONTINENTS.map(function (x) { return [x.id, x.name]; }), d.rebirthContinent, function (v) { d.rebirthContinent = v; }));
    var p = padBox(box, 'top-gap');
    p.appendChild(btn('この設定にする', function () {
      var params = { mode: d.mode, designatedChildId: d.mode === 'descendant' ? d.designatedChildId : null, rebirthRace: d.rebirthRace,
        rebirthContinent: d.rebirthContinent, useGrowthItem: d.useGrowthItem };
      act('set_after_death', params, { done: function () { toast('死後の設定を「' + W.afterDeathText(E, params) + '」にしました'); } });
    }, 'pri'));
  }
  function selectRow(label, id, opts, value, onChange) {
    var r = el('div', 'li tall');
    var lab = el('label', null, label);
    lab.setAttribute('for', id);
    r.appendChild(lab);
    var sel = el('select', 'in');
    sel.id = id;
    var none = el('option', null, 'おまかせ');
    none.value = '';
    sel.appendChild(none);
    opts.forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; if (o[0] === value) op.selected = true; sel.appendChild(op); });
    sel.addEventListener('change', function () { onChange(sel.value || null); });
    r.appendChild(sel);
    return r;
  }

  /* ---------- 12-20 段階② バッチ1：戦う（狩り・大陸の主・騎士団の腕試し）・作戦・装備と持ち物・店・始めたばかりの依頼 ----------
   * 値はすべてサーバーの返事（gear・hunt・boss・continentTreasury・starter）。戦いの計算はサーバー。
   */
  // 戦いの結果のカード（最後の1回。ページを開き直しても残す）
  function battleCard(box, b) {
    if (!b) return;
    var card = el('div', 'battle-card' + (b.good ? ' good' : (b.bad ? ' bad' : '')));
    var head = el('div', 'battle-head');
    head.appendChild(el('span', 'battle-foe', b.foe));
    head.appendChild(el('span', 'battle-out', b.outcomeText));
    card.appendChild(head);
    visFoe(card, b); // 12-24 見た目の強化
    if (b.where && b.kind === 'hunt') card.appendChild(el('p', 'battle-where', b.where + (b.raid ? '・襲来の魔物' : '')));
    b.lines.forEach(function (t) { card.appendChild(el('p', 'battle-line', t)); });
    if (b.loot.length) {
      var lt = el('div', 'battle-loot');
      b.loot.forEach(function (t) { lt.appendChild(el('span', 'loot', t)); });
      card.appendChild(lt);
    }
    box.appendChild(card);
  }
  function strategyRow(box) {
    var sv = W.strategyView(state.open);
    if (!sv) return;
    var g = grp(box, 'gap');
    row(g, { label: '作戦', value: sv.text + (sv.isDefault ? '（まだ決めていない）' : ''), onClick: function () { go('strategy'); } });
  }

  // 12-24 瀕死の治療：瀕死のときだけ、狩り・塔・主の画面の一番上に出す
  function healCard(box) {
    var hv = W.healView(state.open);
    if (!hv) return;
    var p = padBox(box, 'stack top-gap');
    var b = btn(hv.button, function () { act('heal', {}, { done: function () { toast('治療を受けて全快しました'); } }); }, 'pri');
    b.disabled = state.acting || !hv.canPay;
    p.appendChild(b);
    if (hv.blockedText) p.appendChild(el('p', 'mut center', hv.blockedText));
    note(box, hv.text);
  }
  function renderHunt(box) {
    var o = state.open, hv = W.huntView(o);
    if (!hv) { note(box, '狩りの情報がサーバーの返事にありません。'); return; }
    healCard(box);
    if (hv.raidText) note(box, '⚠ ' + hv.raidText).className = 'note warn';
    sec(box, '狩り場を選ぶ');
    var sel = state.c.huntArea;
    if (sel && !hv.areas.some(function (a) { return a.id === sel; })) sel = state.c.huntArea = null;
    var list = el('div', 'area-list');
    var autoB = el('button', 'area-card auto' + (sel === null ? ' on' : ''));
    autoB.type = 'button';
    autoB.setAttribute('aria-pressed', sel === null ? 'true' : 'false');
    autoB.appendChild(el('span', 'area-name', 'おまかせ'));
    autoB.appendChild(el('span', 'area-note', hv.autoName ? '勝つ見込み9割以上のいちばん奥：' + hv.autoName : '勝つ見込み9割以上のいちばん奥'));
    autoB.addEventListener('click', function () { state.c.huntArea = null; renderScroll(); });
    list.appendChild(autoB);
    hv.areas.forEach(function (a) {
      var b = el('button', 'area-card' + (sel === a.id ? ' on' : '') + (a.risky ? ' risky' : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', sel === a.id ? 'true' : 'false');
      var top = el('span', 'area-top');
      top.appendChild(el('span', 'area-name', a.name));
      if (a.auto) top.appendChild(el('span', 'area-tag', 'おまかせ'));
      if (a.raidHere) top.appendChild(el('span', 'area-tag warn', '襲来'));
      top.appendChild(el('span', 'area-pct', a.percentText));
      b.appendChild(top);
      var bar = el('span', 'area-bar'), fill = el('span');
      fill.style.width = (a.winPercent === null ? 0 : a.winPercent) + '%';
      bar.appendChild(fill);
      b.appendChild(bar);
      b.appendChild(el('span', 'area-note', a.note + '・勝つ見込み ' + a.percentText));
      b.addEventListener('click', function () { state.c.huntArea = a.id; renderScroll(); });
      list.appendChild(b);
    });
    box.appendChild(list);
    if (!hv.areas.length) note(box, '狩り場ごとの見込みは、まだサーバーが計算できません。');
    var p = padBox(box, 'stack top-gap');
    var name = sel ? (hv.areas.filter(function (a) { return a.id === sel; })[0] || {}).name : 'おまかせ';
    var opts = W.huntBatchOptions(o.status), cnt = opts.some(function (x) { return x.n === state.c.huntBatch; }) ? state.c.huntBatch : 1;
    if (opts.length > 1) p.appendChild(segButtons('batch-seg', opts, function (x) { return x.n === cnt; }, function (x) { state.c.huntBatch = x.n; renderScroll(); }));
    var b2 = btn('「' + name + '」で戦う' + (cnt > 1 ? '×' + cnt : ''), function () {
      var q = sel ? { area: sel } : {};
      if (cnt > 1) q.count = cnt;
      act('hunt', q, { done: function (r) {
        var a = r.result && r.result.action, hs = (a && a.hunts) || [], h = hs[hs.length - 1]; // まとめてのときは最後の戦い
        var bl = h ? W.battleResultLines('hunt', h, E) : null;
        state.c.lastBattle.hunt = bl; state.c.lastHuntBatch = W.huntBatchView(a, E);
        resultOr(W.rw.fromAction(E, a), bl ? bl.summary : W.actionResultText(E, a)); // 12-24 案A：結果の窓
      } });
    }, 'pri');
    b2.disabled = state.acting || !hv.canHunt;
    p.appendChild(b2);
    if (hv.blockedText) p.appendChild(el('p', 'mut center', hv.blockedText));
    var hb = state.c.lastHuntBatch;
    if (hb) { sec(box, '前回のまとめ'); infoBox(box, hb.title, hb.lines.concat([hb.stopText])); }
    if (state.c.lastBattle.hunt) { sec(box, hb ? '最後の戦い' : '前回の戦い'); battleCard(box, state.c.lastBattle.hunt); }
    strategyRow(box);
    note(box, '負けると瀕死になり、まれに戦死します（5%）。逃げる線を決めておくと、危ないときに逃げ帰ります（瀕死にはならず、体調が下がるだけ）。' + (opts.length > 1 ? 'まとめているときは、負けるか逃げ帰ったらそこで止まります。' : ''));
  }

  function renderBoss(box) {
    var o = state.open, bv = W.bossView(o, E), ch = o.character;
    if (!bv) { note(box, '大陸の主の情報がサーバーの返事にありません。'); return; }
    healCard(box);
    var hero = el('div', 'place-hero boss-hero' + (bv.present ? '' : ' away'));
    var ca = W.continentArt(bv.continent || ch.continent);
    if (ca) hero.style.backgroundImage = 'linear-gradient(rgba(18,14,12,.15), rgba(18,14,12,.6)), ' + artVar('art/bg_' + ca + '.jpg');
    var plate = el('div', 'cover-plate');
    plate.appendChild(el('p', 'cover-name', bv.name));
    plate.appendChild(el('p', 'cover-line', bv.continentName + 'の主' + (bv.line ? '・' + bv.line : '')));
    plate.appendChild(el('p', 'cover-meta', bv.present ? bv.killsText : bv.awayText));
    hero.appendChild(plate);
    box.appendChild(hero);
    var hv = W.huntView(o);
    var p = padBox(box, 'stack top-gap');
    var b = btn('挑む', function () {
      act('challenge_boss', {}, { done: function (r) {
        var bl = W.battleResultLines('boss', r.result && r.result.boss, E);
        state.c.lastBattle.boss = bl;
        if (bl) resultOr(W.rw.fromBattle(bl, r.result && r.result.boss), bl.summary); // 12-24 案A：結果の窓
      } });
    }, 'pri');
    b.disabled = state.acting || !bv.present || !!(hv && !hv.canHunt);
    p.appendChild(b);
    if (!bv.present) p.appendChild(el('p', 'mut center', '主は倒されて留守です。' + (bv.awayText || '')));
    else if (hv && hv.blockedText) p.appendChild(el('p', 'mut center', hv.blockedText));
    note(box, '負けても戦死しません（瀕死で戻ります）。主は大陸に1体で、だれかが倒すとゲーム3年（現実1日）で戻ります。');
    if (state.c.lastBattle.boss) { sec(box, '前回の戦い'); battleCard(box, state.c.lastBattle.boss); }
    strategyRow(box);
  }

  function renderSpar(box) {
    var o = state.open, hv = W.huntView(o);
    note(box, '騎士団に腕試しを申し込みます。死なない・落とし物なし。');
    if (hv && hv.blockedText) note(box, hv.blockedText);
    sec(box, '相手の階級');
    var g = grp(box);
    W.sparRanks().forEach(function (k) {
      var b = miniBtn('申し込む', function () {
        act('spar_knight', { rank: k.rank }, { done: function (r) {
          var bl = W.battleResultLines('spar', r.result && r.result.spar, E);
          state.c.lastBattle.spar = bl;
          if (bl) resultOr(W.rw.fromBattle(bl, r.result && r.result.spar), bl.summary); // 12-24 案A：結果の窓
        } });
      }, k.rank === 1);
      b.disabled = state.acting || !!(hv && !hv.canHunt);
      row(g, { label: k.name, sub: '階級' + k.rank, tall: true, extra: b });
    });
    if (state.c.lastBattle.spar) { sec(box, '前回の腕試し'); battleCard(box, state.c.lastBattle.spar); }
    strategyRow(box);
  }

  function renderStrategy(box) {
    var o = state.open, sv = W.strategyView(o), d = state.c.stratDraft;
    if (!d) { enterPage('strategy'); d = state.c.stratDraft; }
    if (!sv) { note(box, '作戦の情報がサーバーの返事にありません。'); return; }
    var now = el('div', 'pick-info');
    now.appendChild(el('p', 'pick-info-h', '今の作戦'));
    now.appendChild(el('p', 'pick-info-l', '◆ ' + sv.styleName + (sv.isDefault ? '（まだ決めていない）' : '')));
    now.appendChild(el('p', 'pick-info-l', '◆ ' + sv.fleeText));
    now.appendChild(el('p', 'pick-info-l', '◆ ログアウト中もこの作戦で戦います'));
    box.appendChild(now);
    sec(box, '作戦');
    var g = grp(box);
    W.STRATEGY_STYLES.forEach(function (x) {
      row(g, { label: x.name, sub: x.text, tall: true, mark: d.style === x.id, chevron: false, onClick: function () { d.style = x.id; renderScroll(); } });
    });
    sec(box, '逃げる線（体力が何割を切ったら逃げるか）');
    var seg = el('div', 'pick-seg flee-seg');
    W.FLEE_OPTIONS.forEach(function (f) {
      var on = Math.abs(d.fleeAt - f.value) < 0.001;
      var b = el('button', 'pick-segb' + (on ? ' on' : ''), f.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { d.fleeAt = f.value; renderScroll(); });
      seg.appendChild(b);
    });
    box.appendChild(seg);
    note(box, W.fleeText(d.fleeAt) + '。逃げると瀕死にならず、体調が残りの体力まで下がるだけです。塔の中では逃げません（負けても死なないため）。');
    if (W.hasStage3C(state.open)) note(box, 'ログアウト中に襲われると、この作戦で戦います。'); // 12-23 段階③ まとまり③④
    var p = padBox(box, 'top-gap');
    p.appendChild(btn('この作戦にする', function () {
      var prm = W.strategyParams(d.style, d.fleeAt);
      act('set_strategy', prm, { done: function () { var v = W.strategyView(state.open); toast('作戦を「' + (v ? v.text : W.STRATEGY_STYLES.filter(function (x) { return x.id === prm.style; })[0].name) + '」にしました'); } });
    }, 'pri'));
  }

  function renderStarter(box) {
    var stv = W.starterView(state.open);
    note(box, '始めたばかりの人だけの小さな依頼です（最初の人生の7日のあいだ）。報酬は大陸の金庫から出ます。');
    var g = grp(box);
    if (!stv) { row(g, { label: '今はありません' }); return; }
    stv.quests.forEach(function (q) {
      row(g, { label: q.name, sub: '報酬 ' + q.rewardText, tall: true, extra: miniBtn('受ける', function () {
        act('starter_quest', { questId: q.id }, { done: function (r) {
          var paid = r.result && typeof r.result.paid === 'number' ? r.result.paid : q.reward;
          toast('「' + q.name + '」をやり終えた。銀貨+' + W.fmtInt(paid));
        } });
      }, true) });
    });
  }

  function itemRow(g, it, onClick) {
    var q = el('span', 'q-badge q' + (it.quality || 0), it.quality ? String(it.quality) : '');
    q.setAttribute('aria-hidden', 'true');
    var r = row(g, { label: it.name, sub: it.sub || '—', tall: true, cls: 'item-li' + (it.weak ? ' weak' : ''), onClick: onClick });
    r.insertBefore(q, r.firstChild);
    return r;
  }
  function renderGear(box) {
    var o = state.open, gv = W.gearView(o, E);
    if (!gv) { note(box, '装備の情報がサーバーの返事にありません。'); return; }
    if (!gv.available) note(box, '⚠ 装備の仕組みがサーバーでまだ動いていません。');
    sec(box, '着けているもの');
    var g = grp(box);
    gv.slots.forEach(function (s) {
      if (s.item) itemRow(g, s.item, function () { go('item', s.item.uid); });
      else row(g, { label: s.name, sub: '（なし）', tall: true, cls: 'item-li empty' });
    });
    sec(box, '持ち物（' + gv.bagText + '）');
    var g2 = grp(box);
    if (!gv.bag.length) row(g2, { label: '持ち物はありません' });
    gv.bag.forEach(function (it) { itemRow(g2, it, function () { go('item', it.uid); }); });
    if (gv.bagFull) note(box, '持ち物がいっぱいです。新しく手に入れた装備は、その場で店に売られます。');
    sec(box, '素材');
    var g3 = grp(box);
    if (!gv.materials.length) row(g3, { label: 'まだありません' });
    gv.materials.forEach(function (m) { row(g3, { label: m.name, sub: m.part || null, tall: !!m.part, value: '×' + W.fmtInt(m.count) }); });
    sec(box, 'ほか');
    var g4 = grp(box);
    row(g4, { label: W.continentNameOf(E, o.character.continent) + 'の店', value: '買う', onClick: function () { go('shop'); } });
    if (gv.strategy) row(g4, { label: '作戦', value: gv.strategy.text, onClick: function () { go('strategy'); } });
    if (gv.recordText) row(g4, { label: '戦いの記録', value: gv.recordText });
    if (W.hasStage3B(o)) { // 12-23 段階③ まとまり②：作る・市場
      if (W.crafterOf(o)) row(g4, { label: '作る（工房）', value: W.crafterOf(o).profName, onClick: function () { go('craft'); } });
      row(g4, { label: '市場', value: '売る・買う', onClick: function () { go('market'); } });
    } else note(box, '素材の使い道（鍛冶など）は、あとの段階で作ります。');
  }

  function renderItem(box, uid) {
    var o = state.open, f = W.findGearItem(o, uid, E);
    if (!f) { note(box, 'この持ち物は見つかりません（売ったか、なくなりました）。'); return; }
    var it = f.item;
    var info = el('div', 'pick-info item-card');
    info.appendChild(el('p', 'pick-info-h', it.name));
    info.appendChild(el('p', 'pick-info-l', '◆ ' + it.slotName + (f.where === 'worn' ? '・着けている' : '・持ち物')));
    info.appendChild(el('p', 'pick-info-l', '◆ 品質 ' + (it.quality || '—') + (it.qualityName ? '（' + it.qualityName + '）' : '')));
    info.appendChild(el('p', 'pick-info-l', '◆ 属性 ' + (it.elementName || 'なし')));
    info.appendChild(el('p', 'pick-info-l', '◆ 能力アップ ' + (it.bonusText || 'なし')));
    info.appendChild(el('p', 'pick-info-l', '◆ 使う条件 ' + it.reqText));
    info.appendChild(el('p', 'pick-info-l' + (it.weak ? ' bad' : ''), '◆ 効き目 ' + it.effText + (it.weak && it.effBonusText ? '：今は ' + it.effBonusText : '')));
    info.appendChild(el('p', 'pick-info-l', '◆ 売値 銀貨' + (it.sellValue === null ? '—' : W.fmtInt(it.sellValue)) + ''));
    if (it.makerName) info.appendChild(el('p', 'pick-info-l', '◆ ' + it.makerName + '作'));
    box.appendChild(info);
    var p = padBox(box, 'stack top-gap');
    if (f.where === 'bag') {
      p.appendChild(btn('着ける', function () {
        act('equip', { uid: it.uid }, { done: function () { toast('「' + it.name + '」を着けました'); } });
      }, 'pri'));
    } else {
      p.appendChild(btn('外す', function () {
        act('unequip', { slot: f.slot }, { done: function () { toast('「' + it.name + '」を外しました'); } });
      }));
    }
    p.appendChild(btn('売る（銀貨' + (it.sellValue === null ? '—' : W.fmtInt(it.sellValue)) + '）', function () {
      confirmSheet('「' + it.name + '」を売る', '銀貨' + (it.sellValue === null ? '—' : W.fmtInt(it.sellValue)) + 'で店に売ります。取り消せません。', '売る', function () {
        act('sell_item', { uid: it.uid }, { done: function (r) {
          var v = r.result && typeof r.result.value === 'number' ? r.result.value : it.sellValue;
          toast('「' + it.name + '」を銀貨' + W.fmtInt(v) + 'で売りました');
          state.ui = W.uiBack(state.ui);
        } });
      });
    }, 'danger'));
  }

  function loadShop() {
    var cont = state.open.character.continent;
    act('shop_list', {}, { done: function (r) {
      state.c.shop = (r.result && r.result.items) || []; state.c.shopFor = cont;
      state.c.shopMult = r.result && typeof r.result.priceMult === 'number' ? r.result.priceMult : null; // 12-20 段階③：値段はもう物価をかけた値
    } });
  }
  function renderShop(box) {
    var o = state.open, ch = o.character, c = state.c, gv = W.gearView(o, E);
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '銀貨 ' + W.fmtInt(ch.money) + (gv ? '・持ち物 ' + gv.bagText : '') + (typeof c.shopMult === 'number' ? '・' + W.priceText(c.shopMult) : '')));
    if (!c.shop || c.shopFor !== ch.continent) {
      var g0 = grp(box, 'gap');
      row(g0, { label: state.acting ? '品物を読んでいます…' : '品物を読む', disabled: state.acting, onClick: loadShop });
      return;
    }
    var v = W.shopView(c.shop, c.shopSlot, E);
    var seg = el('div', 'pick-seg shop-seg');
    v.slots.forEach(function (s) {
      var on = s.id === v.slot;
      var b = el('button', 'pick-segb' + (on ? ' on' : ''), s.name);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { c.shopSlot = s.id; renderScroll(); });
      seg.appendChild(b);
    });
    box.appendChild(seg);
    sec(box, v.slots.filter(function (s) { return s.id === v.slot; })[0].name + '（' + v.items.length + '品）');
    var g = grp(box);
    if (!v.items.length) row(g, { label: '品物はありません' });
    v.items.forEach(function (it) {
      var poor = it.price !== null && it.price > (ch.money || 0);
      var r = itemRow(g, { name: it.name, quality: it.quality, weak: it.weak,
        sub: ['銀貨' + W.fmtInt(it.price), '条件 ' + it.reqText, '効き目 ' + (it.effPercent === null ? '—' : it.effPercent + '%')].join('・') });
      r.classList.add('wrap');
      var full = !!(gv && gv.bagFull);
      var b1 = miniBtn('買う', function () { buySheet(it, false); });
      var b2 = miniBtn('買って着ける', function () { buySheet(it, true); }, true);
      b1.disabled = b2.disabled = state.acting || poor;
      if (full) b1.disabled = true;
      r.appendChild(btns([b1, b2]));
    });
    note(box, '品質の上限は6です（グラントは武器・防具、シルヴァンは触媒が7まで）。属性つきの品は、この大陸の属性だけです。売るときは値段の3割です。');
    if (W.hasStage3B(o)) { var gMk = grp(box, 'gap'); row(gMk, { label: '市場へ（ほかの人の品）', onClick: function () { go('market'); } }); } // 12-23 段階③ まとまり②
  }
  function buySheet(it, equip) {
    confirmSheet('「' + it.name + '」を' + (equip ? '買って着ける' : '買う'), '銀貨' + W.fmtInt(it.price) + 'を払います。' + (equip ? '今着けている同じ場所の装備は持ち物に移ります。' : '持ち物に入ります。') +
      (it.weak ? '使う条件が足りないので、効き目は' + it.effPercent + '%です。' : ''), equip ? '買って着ける' : '買う', function () {
      act('buy_equipment', equip ? { offerId: it.offerId, equip: true } : { offerId: it.offerId }, { done: function (r) {
        var cost = r.result && typeof r.result.cost === 'number' ? r.result.cost : it.price;
        toast('「' + it.name + '」を銀貨' + W.fmtInt(cost) + 'で買いました' + (equip ? '（着けました）' : ''));
      } });
    });
  }

  /* ---------- 12-20 段階② バッチ2：流派と技・師匠と弟子・進化・希少種族の目覚め ----------
   * 値はすべてサーバーの返事（schools・evolution・masterRequests・master_list の result）。流派・進化の計算はサーバー。
   */
  function infoBox(box, head, lines, cls) {
    var info = el('div', 'pick-info' + (cls ? ' ' + cls : ''));
    if (head) info.appendChild(el('p', 'pick-info-h', head));
    (lines || []).filter(Boolean).forEach(function (t) { info.appendChild(el('p', 'pick-info-l', '◆ ' + t)); });
    box.appendChild(info);
    return info;
  }
  // 今の流派の札（段位の名前・値と上限の棒・抜けるボタン）
  function schoolCard(box, r, kind, sv) {
    var card = el('div', 'pick-info school-now');
    var head = el('div', 'school-head');
    head.appendChild(el('span', 'school-kind', W.SCHOOL_KIND_NAMES[kind]));
    head.appendChild(el('span', 'school-name', r ? r.name : '入っていない'));
    if (r) head.appendChild(el('span', 'school-stage', r.stageName));
    card.appendChild(head);
    if (r) {
      var bar = el('span', 'ab-bar school-bar'), fill = el('span');
      fill.style.width = Math.round(r.ratio * 100) + '%';
      bar.appendChild(fill);
      card.appendChild(bar);
      card.appendChild(el('p', 'pick-info-l', '◆ ' + r.valueText + (r.atCeiling ? '（上限。関係する能力を伸ばすと上がります）' : '')));
      if (sv.hasMaster[kind]) card.appendChild(el('p', 'pick-info-l', '◆ 師匠がいます（修行の伸びが上乗せ）'));
      if (sv.discipleCount[kind]) card.appendChild(el('p', 'pick-info-l', '◆ 弟子 ' + sv.discipleCount[kind] + '人'));
      var b = miniBtn('抜ける', function () {
        confirmSheet('「' + r.name + '」を抜ける', '段位はなくなります（入り直すと最初から）。' + (sv.hasMaster[kind] ? '師匠との関係も終わります。' : '') +
          (kind === 'magic' ? '属性の技能は消えません。' : '') + 'この流派の技は使えなくなります。', '抜ける', function () {
          act('school_leave', { kind: kind }, { done: function () { toast('「' + r.name + '」を抜けました'); } });
        });
      });
      b.classList.add('danger');
      var p = el('div', 'school-act');
      p.appendChild(b);
      card.appendChild(p);
    } else {
      card.appendChild(el('p', 'pick-info-l', kind === 'magic' ? '◆ 下の一覧から入れます（道場はその属性の大陸だけ）' : '◆ 下の一覧から入れます（道場はどの大陸にも）'));
    }
    box.appendChild(card);
  }
  function joinSheet(j, sv) {
    var cur = j.kind === 'magic' ? sv.magic : sv.martial;
    var text = (j.free ? '入門料はいりません（前の人生で入っていた流派です）。' : (j.fee ? '入門料 銀貨' + W.fmtInt(j.fee) + 'を道場に払います（大陸の金庫に入ります）。' : '')) +
      (cur ? '今の「' + cur.name + '」は抜けます。乗り換えると段位は最初から。' + (j.kind === 'magic' ? '属性の技能は消えません。' : '') : '');
    confirmSheet('「' + j.name + '」に入る', text, cur ? '乗り換える' : '入る', function () {
      act('school_join', { schoolId: j.id }, { done: function (r) {
        var fee = r.result && typeof r.result.fee === 'number' ? r.result.fee : j.fee;
        toast('「' + j.name + '」に入門しました' + (fee ? '（銀貨' + W.fmtInt(fee) + '）' : ''));
      } });
    });
  }
  function renderSchools(box) {
    var o = state.open, sv = W.schoolsView(o, E);
    if (!sv) { note(box, '流派の情報がサーバーの返事にありません。'); return; }
    sec(box, '今の流派');
    schoolCard(box, sv.martial, 'martial', sv);
    schoolCard(box, sv.magic, 'magic', sv);
    if (sv.awakenedName) note(box, '希少な系統「' + sv.awakenedName + '」に目覚めています。この系統の流派は、同じ系統の師匠についてだけ入れます。');
    sec(box, '作戦に入れる技');
    var gt = grp(box);
    row(gt, { label: '技', sub: sv.techniques.length ? '覚えている技 ' + sv.techniques.length + 'つ・入れられるのは' + sv.techSlots + 'つ' : 'まだ覚えていません', tall: true,
      value: sv.chosenText, onClick: function () { go('techniques'); } });
    sec(box, '属性の技能');
    var ge = grp(box);
    if (!sv.elementSkills.length) row(ge, { label: 'まだありません' });
    sv.elementSkills.forEach(function (x) { row(ge, { label: x.name + 'の技能', value: x.stageName + (x.current ? '（伸びている）' : '') }); });
    sec(box, '修行の伸び（流派と師匠の上乗せ）');
    var gm = grp(box);
    if (!sv.trainingMults.length) row(gm, { label: '流派に入ると、関係する能力が修行で伸びやすくなります' });
    sv.trainingMults.forEach(function (x) { row(gm, { label: x.name, value: x.text, valueCls: 'good' }); });
    [['martial', '武の流派に入る'], ['magic', '魔の流派に入る']].forEach(function (k) {
      var list = sv.joinable[k[0]];
      if (!list.length) return;
      sec(box, k[1]);
      var g = grp(box);
      list.forEach(function (j) {
        var sub = [j.relatedText ? '関係する能力 ' + j.relatedText : '', j.feeText, j.kind === 'magic' ? j.placeText : ''].filter(Boolean).join('・');
        if (j.reasonsText) sub += '／' + j.reasonsText;
        var r = row(g, { label: j.name, sub: sub, tall: true, cls: 'wrap join-li' + (j.ok ? '' : ' off'), value: j.current ? '入っている' : null,
          extra: j.current ? null : (function () {
            var b = miniBtn(j.switching ? '乗り換える' : '入る', function () { joinSheet(j, sv); }, j.ok);
            b.disabled = state.acting || !j.ok;
            return b;
          })() });
        if (j.free) r.classList.add('free');
      });
    });
    infoBox(box, '流派の決まり', W.SCHOOL_NOTES);
  }

  function renderTechniques(box) {
    var o = state.open, sv = W.schoolsView(o, E);
    if (!sv) { note(box, '技の情報がサーバーの返事にありません。'); return; }
    if (!state.c.techDraft) state.c.techDraft = sv.chosen.slice();
    var d = state.c.techDraft;
    infoBox(box, '今の技', [sv.chosen.length ? '入れている技：' + sv.chosenText : '入れている技：なし（自動）', '入れられる数 ' + sv.techSlots + 'つ（武と魔を合わせて）', W.TECH_NOTE]);
    sec(box, '覚えている技（' + sv.techSlots + 'つまで選ぶ・選んだ ' + d.length + '）');
    var g = grp(box);
    if (!sv.techniques.length) row(g, { label: '流派の段位が「駆け出し」になると、最初の技を覚えます' });
    sv.techniques.forEach(function (t) {
      var sub = [t.schoolName, t.stageName, t.fromMaster ? '師匠から教わった' : ''].filter(Boolean).join('・') + '／' + t.text;
      row(g, { label: t.name, sub: sub, tall: true, mark: d.indexOf(t.id) >= 0, chevron: false, cls: 'tech-li',
        onClick: function () { state.c.techDraft = W.techniqueToggle(d, t.id, sv.techSlots); renderScroll(); } });
    });
    var p = padBox(box, 'stack top-gap');
    var save = btn('この技にする', function () {
      var prm = W.techniqueParams(d, sv.techSlots);
      act('set_techniques', prm, { done: function () { state.c.techDraft = null; toast(prm.ids.length ? '作戦に入れる技を決めました' : '技は自動で選びます'); } });
    }, 'pri');
    save.disabled = state.acting || !sv.techniques.length;
    p.appendChild(save);
    var auto = btn('自動に戻す', function () {
      act('set_techniques', { ids: [] }, { done: function () { state.c.techDraft = null; toast('技は自動で選びます（作戦に合う強い技）'); } });
    });
    auto.disabled = state.acting || !sv.chosen.length;
    p.appendChild(auto);
  }

  // 師匠の一覧（master_list は重い呼び出し：返事で今の中身も新しくなる）
  function loadMasters(then) {
    return act('master_list', {}, { done: function (r) {
      state.c.masters = r.result || null;
      state.c.mastersReq = state.open && typeof state.open.masterRequests === 'number' ? state.open.masterRequests : 0;
    } }).then(function (r) { if (then) then(r); return r; });
  }
  // 師弟の操作のあと、一覧を読み直す
  function masterAct(action, params, msg) {
    return act(action, params, { done: function (r) { var t = typeof msg === 'function' ? msg(r) : msg; if (t) toast(t); } })
      .then(function (r) { if (r) loadMasters(); return r; });
  }
  function renderMasters(box) {
    var o = state.open, c = state.c;
    if (!c.masters) {
      var g0 = grp(box, 'gap');
      row(g0, { label: state.acting ? '師匠の一覧を読んでいます…' : '師匠の一覧を読む', disabled: state.acting, onClick: function () { loadMasters(); } });
      if (o.schools === undefined) note(box, '師匠の情報がサーバーの返事にありません。');
      return;
    }
    var mv = W.masterListView(c.masters, E);
    if (!mv) { note(box, '師匠の情報が読めませんでした。'); return; }
    sec(box, '自分の師匠');
    var g1 = grp(box);
    ['martial', 'magic'].forEach(function (k) {
      var m = mv.mine[k];
      if (!m) { row(g1, { label: k === 'martial' ? '武の師匠' : '魔の師匠', value: 'いない' }); return; }
      row(g1, { label: (k === 'martial' ? '武の師匠：' : '魔の師匠：') + m.name, sub: m.schoolName + '・' + m.stageName + '・' + m.feeText, tall: true, cls: 'wrap',
        extra: miniBtn('離れる', function () {
          confirmSheet(m.name + 'のもとを離れる', 'この流派の師匠との関係が終わります。修行の伸びの上乗せがなくなり、謝礼も払わなくなります。流派はそのままです。', '離れる', function () {
            masterAct('master_end', { kind: k }, '師匠のもとを離れました');
          });
        }) });
    });
    if (mv.requests.length) {
      sec(box, '届いた弟子入りの申し込み（' + mv.requests.length + '）');
      var g2 = grp(box);
      mv.requests.forEach(function (q) {
        row(g2, { label: q.name, sub: q.kindName + '（' + q.schoolName + '）の弟子になりたい', tall: true, cls: 'wrap', extra: btns([
          miniBtn('断る', function () { masterAct('master_respond', { requestId: q.id, accept: false }, q.name + 'の申し込みを断りました'); }),
          miniBtn('受ける', function () {
            masterAct('master_respond', { requestId: q.id, accept: true }, function (r) {
              var res = r.result || {};
              if (res.accepted === false) return q.name + 'は弟子になれませんでした（' + (res.reason === 'gone' ? 'もういません' : '条件が合いません') + '）';
              return q.name + 'が弟子になりました' + (typeof res.fee === 'number' && res.fee > 0 ? '（謝礼 銀貨' + W.fmtInt(res.fee) + '）' : '');
            });
          }, true)
        ]) });
      });
    }
    sec(box, W.continentNameOf(E, o.character.continent) + 'の師匠（ネームド）');
    var g3 = grp(box);
    if (!mv.npc.length) row(g3, { label: 'この大陸に、弟子をとるネームドの師匠はいません' });
    mv.npc.forEach(function (m) {
      var sub = [m.schoolName + '・' + m.stageName, m.feeText, /好感度/.test(m.reasonsText) ? '' : m.affText].filter(Boolean).join('・') + (m.reasonsText ? '／' + m.reasonsText : '');
      var b = miniBtn('弟子入り', function () {
        confirmSheet(m.name + 'に弟子入りする', '最初の1年分の謝礼 ' + (m.fee === null ? '—' : '銀貨' + W.fmtInt(m.fee)) + 'を払って、' + m.schoolName + 'の弟子になります。' +
          '謝礼はゲーム1年ごとに払います。払えないと関係が終わります。', '弟子入りする', function () {
          masterAct('master_request', { npc: m.npc }, function (r) {
            var t = r.result && r.result.taught;
            return m.name + 'の弟子になりました' + (t ? '。技「' + t + '」を教わった' : '');
          });
        });
      }, m.ok);
      b.disabled = state.acting || !m.ok;
      row(g3, { label: m.name, sub: sub, tall: true, cls: 'wrap' + (m.ok ? '' : ' off'), extra: b });
    });
    // プレイヤーに申し込む（名前#番号 と 武・魔）
    sec(box, 'プレイヤーに弟子入りを申し込む');
    if (!c.masterKind) c.masterKind = 'martial';
    var seg = el('div', 'pick-seg kind-seg');
    ['martial', 'magic'].forEach(function (k) {
      var on = c.masterKind === k, b = el('button', 'pick-segb' + (on ? ' on' : ''), W.SCHOOL_KIND_NAMES[k]);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { c.masterKind = k; renderScroll(); });
      seg.appendChild(b);
    });
    box.appendChild(seg);
    var form = el('form', 'pad row-form');
    form.noValidate = true;
    var input = el('input', 'in');
    input.type = 'text'; input.id = 'master-display'; input.placeholder = '例：レン#0421'; input.autocomplete = 'off';
    input.setAttribute('aria-label', '師匠にしたい人の名前#番号');
    if (c.masterDisplay) input.value = c.masterDisplay;
    input.addEventListener('input', function () { c.masterDisplay = input.value; });
    var send = el('button', 'btn mini pri', '申し込む');
    send.type = 'submit';
    send.disabled = state.acting;
    form.appendChild(input);
    form.appendChild(send);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var chk = W.masterRequestParams(input.value, c.masterKind);
      if (!chk.ok) { toast(chk.error, 'error'); return; }
      masterAct('master_request', chk.params, function (r) {
        var res = r.result || {};
        c.masterDisplay = '';
        return chk.params.display + 'に申し込みました（相手が受けると弟子になります' + (typeof res.fee === 'number' ? '。謝礼 ' + (res.fee > 0 ? '銀貨' + W.fmtInt(res.fee) : '無料') + '／1年' : '') + '）';
      });
    });
    box.appendChild(form);
    note(box, '相手の流派の段位が「達人」以上で、自分も同じ流派に入っていると申し込めます。');
    // 自分が師匠として
    sec(box, '自分が師匠として');
    var g4 = grp(box);
    if (!mv.canTeach) row(g4, { label: '流派の段位が「達人」になると、弟子をとれます' });
    ['martial', 'magic'].forEach(function (k) {
      var am = mv.asMaster[k];
      if (!am) return;
      row(g4, { label: am.kindName + '（' + am.stageName + '）', sub: am.feeText + (am.full ? '・弟子はいっぱい' : ''), tall: true, value: am.countText });
      // 12-20 破門：master_end { kind, discipleCharId }（古い返事でIDがないときはボタンを出さない）
      mv.disciples[k].forEach(function (d) {
        row(g4, { label: '弟子：' + d.name, cls: 'sub-li', extra: d.charId ? btns([miniBtn('破門', function () {
          confirmSheet(d.name + 'を破門しますか', 'この弟子との師弟の関係が終わります。相手には次に開いたときに知らされます。元に戻すには、また申し込んでもらう必要があります。', '破門する', function () {
            masterAct('master_end', { kind: d.kind, discipleCharId: d.charId }, d.name + 'を破門しました');
          });
        })]) : null });
      });
    });
    if (mv.canTeach) {
      sec(box, '謝礼の額（今：' + W.feeScaleLabel(mv.feeScale) + '）');
      var fs = el('div', 'pick-seg fee-seg');
      W.MASTER_FEE_SCALES.forEach(function (x) {
        var on = mv.feeScale !== null && Math.abs(mv.feeScale - x.value) < 0.001;
        var b = el('button', 'pick-segb' + (on ? ' on' : ''), x.label);
        b.type = 'button';
        b.disabled = state.acting;
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.addEventListener('click', function () {
          if (on) return;
          masterAct('master_set_fee', { scale: x.value }, '謝礼を「' + x.label + '」にしました');
        });
        fs.appendChild(b);
      });
      box.appendChild(fs);
      note(box, 'ふつうの額は（段位の段階＋1）銀貨です。これから弟子になる人と、今の弟子の次の年から効きます。');
    }
    infoBox(box, '師弟の決まり', W.MASTER_NOTES);
    var g5 = grp(box, 'gap');
    row(g5, { label: state.acting ? '読んでいます…' : '一覧を読み直す', disabled: state.acting, onClick: function () { loadMasters(); } });
  }

  function renderEvolution(box) {
    var o = state.open, v = W.evolutionView(o, E), ch = o.character;
    if (!v) { note(box, '進化の情報がサーバーの返事にありません。'); return; }
    // 希少種族の目覚め（生まれ・転生でごくまれに出る）
    if (v.rareOffer) {
      var ro = v.rareOffer;
      sec(box, '眠っている力');
      var hero = el('div', 'place-hero rare-hero');
      var ca = W.continentArt(ch.continent);
      if (ca) hero.style.backgroundImage = 'linear-gradient(rgba(18,14,12,.2), rgba(18,14,12,.7)), ' + artVar('art/bg_' + ca + '.jpg');
      var plate = el('div', 'cover-plate');
      plate.appendChild(el('p', 'cover-name', ro.name));
      plate.appendChild(el('p', 'cover-line', '希少種族' + (ro.theme ? '・' + ro.theme : '') + (ro.ageText ? '・' + ro.ageText : '')));
      plate.appendChild(el('p', 'cover-meta', ro.powerName ? '力「' + ro.powerName + '」' : '希少種族の力'));
      hero.appendChild(plate);
      visEvoRare(hero); // 12-24 見た目の強化
      box.appendChild(hero);
      infoBox(box, null, [ro.powerText ? '「' + ro.powerName + '」' + ro.powerText : null, W.RARE_NOTE, '答えるまで待ちます（自動では選びません）']);
      var pr = padBox(box, 'stack');
      pr.appendChild(btn('目覚めさせる', function () {
        confirmSheet('「' + ro.name + '」に目覚める', '姿と力と寿命が変わります（もとの種族の力は残ります）。取り消せません。', '目覚めさせる', function () {
          act('rare_race_accept', {}, { done: function () { toast('希少種族「' + ro.name + '」に目覚めました'); } });
        });
      }, 'pri'));
      pr.appendChild(btn('眠らせたまま', function () {
        confirmSheet('眠らせたままにする', 'この人生では、もうこの話は出ません。', '眠らせたまま', function () {
          act('rare_race_decline', {}, { done: function () { toast('力は眠らせたままにしました'); } });
        });
      }));
    }
    // 道を選ぶ（両方の道の候補だった・種族の違う子に移った）
    if (v.choice) {
      sec(box, '進む道を選ぶ');
      infoBox(box, null, [v.choice.reasonText, '1回答えると閉じます']);
      var gc = grp(box);
      v.choice.options.forEach(function (op) {
        var b = miniBtn(op.current ? '今の道' : 'この道にする', function () {
          act('evolution_choose_path', { path: op.id }, { done: function () { toast(op.name + 'の道「' + op.formName + '」にしました'); } });
        }, !op.current);
        b.disabled = state.acting;
        row(gc, { label: op.name + 'の道', sub: '「' + op.formName + '」の姿', tall: true, mark: op.current, extra: b });
      });
      var pc = padBox(box, 'top-gap');
      pc.appendChild(btn('今のままでよい', function () {
        act('evolution_choose_path', { path: null }, { done: function () { toast('今の道のままにしました'); } });
      }));
    }
    sec(box, '今の姿');
    var head = el('div', 'pick-info evo-now');
    head.appendChild(el('p', 'pick-info-h', v.form.name));
    head.appendChild(el('p', 'pick-info-l', v.form.line));
    if (v.form.kind !== 'base' && v.form.baseRace) head.appendChild(el('p', 'pick-info-l', 'もとの種族：' + v.form.baseRace));
    box.appendChild(head);
    visEvoNow(head); // 12-24 見た目の強化
    sec(box, '持っている力');
    var gp = grp(box);
    if (!v.powers.length) row(gp, { label: 'ありません' });
    v.powers.forEach(function (p) {
      var r = row(gp, { label: p.name, sub: p.text, tall: true, cls: 'wrap power-li' });
      var tag = el('span', 'v');
      tag.appendChild(el('span', 'pill ' + (p.base ? 'plain' : 'strong'), p.tag));
      r.appendChild(tag);
    });
    if (v.paths.length) {
      sec(box, '進化の道（2つ）');
      visEvoPaths(box); // 12-24 見た目の強化
      var gr = grp(box);
      v.paths.forEach(function (p) {
        row(gr, { label: p.name + 'の道', sub: [p.formsText, p.abilitiesText ? '能力 ' + p.abilitiesText : '', p.role].filter(Boolean).join('・'), tall: true, cls: 'wrap',
          value: p.current ? '今の道' : null, valueCls: p.current ? 'good' : null });
      });
    }
    sec(box, '今なれそうな進化');
    var gk = grp(box);
    if (!v.candidates.length) row(gk, { label: '今はありません', sub: '道の2つの能力の技能が上がると、候補になります', tall: true });
    v.candidates.forEach(function (c) { row(gk, { label: c.name, sub: c.kindText, tall: !!c.kindText, value: c.chanceText }); });
    sec(box, '進化の記録');
    var gh = grp(box);
    if (!v.history.length) row(gh, { label: 'まだありません' });
    v.history.forEach(function (h) { textRow(gh, h.when, h.text); });
    if (v.memoryText) note(box, v.memoryText);
    infoBox(box, '進化の決まり', v.notes);
  }

  /* ---------- 12-20 戦いタブ＋段階② バッチ3：決闘・決闘の設定・決闘の記録・ギルド ----------
   * 値はすべてサーバーの返事（duel・guild・duel_challenge・duel_history・guild_list）。決闘の計算はサーバー。
   * 古いサーバー（duel・guild がない）：戦いタブは塔だけと「段階②から」の札。
   */
  function segButtons(cls, items, isOn, onPick) {
    var seg = el('div', 'pick-seg ' + cls);
    items.forEach(function (x) {
      var on = isOn(x), b = el('button', 'pick-segb' + (on ? ' on' : ''), x.label || x.name);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { onPick(x); });
      seg.appendChild(b);
    });
    return seg;
  }
  function checkRow(g, label, checked, disabled, onChange) {
    var r = el('label', 'li' + (disabled ? ' off' : ''));
    r.appendChild(el('span', null, label));
    var cb = el('input', 'check');
    cb.type = 'checkbox'; cb.checked = !!checked; cb.disabled = !!disabled;
    cb.addEventListener('change', function () { onChange(cb.checked); });
    r.appendChild(cb);
    g.appendChild(r);
    return cb;
  }
  function duelErr(e) { return e instanceof ApiErr ? W.duelErrorMessage(e.code, e.message, e.status) : errText(e); }
  function guildErr(e) { return e instanceof ApiErr ? W.guildErrorMessage(e.code, e.message, e.status) : errText(e); }

  function renderBattleRoot(box) {
    var o = state.open, ch = o.character, sm = W.battleSummary(o, Date.now());
    var tv = W.towerView(o.status), hv = W.huntView(o), bv = W.bossView(o, E), sv = W.strategyView(o);
    var gv = W.gearView(o, E), scv = W.schoolsView(o, E), pills = W.selfPills(o), dv = W.duelStatusView(o.duel, Date.now());
    // 上の札（表紙型）：作戦と逃げる線・今日の決闘・戦えないときの一言
    var hero = el('div', 'place-hero battle-hero');
    var ca = W.continentArt(ch.continent);
    if (ca) hero.style.backgroundImage = 'linear-gradient(rgba(18,14,12,.1), rgba(18,14,12,.65)), ' + artVar('art/bg_' + ca + '.jpg');
    var plate = el('div', 'cover-plate');
    plate.appendChild(el('p', 'cover-name', sv ? '作戦 ' + sv.styleName : '戦いの備え'));
    if (sv) plate.appendChild(el('p', 'cover-line', sv.fleeText + (sv.isDefault ? '（まだ決めていない）' : '')));
    if (dv && dv.todayText) plate.appendChild(el('p', 'cover-line', '決闘 ' + dv.todayText + '・' + dv.recordText));
    if (sm.warning) plate.appendChild(el('p', 'cover-line warn', sm.warning));
    if (sm.protectedText) plate.appendChild(el('p', 'cover-line warn', sm.protectedText));
    hero.appendChild(plate);
    box.appendChild(hero);

    var rc = rowcCtx(); // 12-24 案C
    sec(box, '戦う');
    var g = grp(box, 'cardg');
    if (hv) row(g, { ic: rowcIc('battle.hunt', rc), label: '狩り', value: hv.canHunt ? (hv.autoName ? 'おまかせは' + hv.autoName : '') : '今は戦えない', onClick: function () { go('hunt'); } });
    if (bv) row(g, { ic: rowcIc('battle.boss', rc), label: '大陸の主', value: bv.present ? bv.name : '留守（' + (bv.yearsLeft === null ? '—' : 'あと' + bv.yearsLeft + '年') + '）', onClick: function () { go('boss'); } });
    if (hv) row(g, { ic: rowcIc('battle.spar', rc), label: '騎士団の腕試し', value: '死なない', onClick: function () { go('spar'); } });
    if (tv) row(g, { ic: rowcIc('battle.tower', rc), label: tv.name, value: tv.canClimb ? (tv.next ? '次は' + tv.next + '階・' + tv.percent + '%' : '最上階') : '今は登れない', onClick: function () { go('tower'); } });
    if (W.hasStage3B(o)) row(g, { ic: rowcIc('battle.towerWar', rc), label: '塔の争い', value: W.towerWarRowValue(o, Date.now()), onClick: function () { go('towerWar'); } }); // 12-23 段階③ まとまり②
    if (W.hasDomains(o)) row(g, { ic: rowcIc('battle.towerWar', rc), label: '首都と領地', value: W.domainRowValue(o, Date.now()), onClick: function () { go('domains'); } }); // 12-24 首都と領地
    if (W.hasStage3C(o) && W.canRaidOf(o)) row(g, { ic: rowcIc('battle.raid', rc), label: '襲撃', value: '同じ大陸の人', onClick: function () { go('raid'); } }); // 12-23 段階③ まとまり③④
    if (W.hasStage3D(o) && o.war) row(g, { ic: rowcIc('battle.war', rc), label: '戦争の様子', value: W.warRowValue(o, Date.now()), onClick: function () { go('war'); } }); // 12-23 段階③ まとまり③④
    if (W.hasStage3D(o) && o.tournament) row(g, { ic: rowcIc('battle.tournament', rc), label: '闘技大会', value: W.tournRowValue(o, Date.now()), onClick: function () { go('tournament'); } }); // 12-23 段階③ まとまり③④
    if (dv) row(g, { ic: rowcIc('battle.duel', rc), label: '決闘', value: dv.todayText || '', onClick: function () { go('duel'); } });
    if (!hv && !bv && !tv && !dv) row(g, { label: '今は戦える場所の情報がありません' });
    if (sv || gv || scv) {
      sec(box, '備え');
      var g2 = grp(box, 'cardg');
      if (sv) row(g2, { ic: rowcIc('battle.strategy', rc), label: '作戦', value: sv.text, onClick: function () { go('strategy'); } });
      if (gv) row(g2, { ic: rowcIc('battle.gear', rc), label: '装備と持ち物', value: '着けている ' + gv.wornCount + '/4・持ち物 ' + gv.bagText, onClick: function () { go('gear'); } });
      if (W.hasStage3B(o) && W.crafterOf(o)) row(g2, { ic: rowcIc('battle.craft', rc), label: '作る', value: W.crafterOf(o).profName, onClick: function () { go('craft'); } }); // 12-23 段階③ まとまり②
      if (W.hasStage3C(o)) row(g2, { ic: rowcIc('battle.guards', rc), label: '護衛', value: W.guardRowValue(o, Date.now()), onClick: function () { go('guards'); } }); // 12-23 段階③ まとまり③④
      if (scv) row(g2, { ic: rowcIc('battle.schools', rc), label: '流派と技', value: scv.summary, onClick: function () { go('schools'); } });
      if (scv) row(g2, { ic: rowcIc('battle.masters', rc), label: '師匠と弟子', pill: pills.masters, value: pills.masters ? null : (scv.hasMaster.martial || scv.hasMaster.magic ? '師匠あり' : ''), onClick: function () { go('masters'); } });
    }
    if (dv) {
      sec(box, '記録');
      var g3 = grp(box, 'cardg');
      row(g3, { ic: rowcIc('battle.duelHistory', rc), label: '決闘の記録', value: dv.recordText, onClick: function () { go('duelHistory'); } });
      if (W.hasStage3C(o)) row(g3, { ic: rowcIc('battle.raidHistory', rc), label: '襲撃などの記録', onClick: function () { go('raidHistory'); } }); // 12-23 段階③ まとまり③④
    }
    if (!sm.stage2) later(box, '狩り・大陸の主・決闘・装備・流派は、段階②のサーバーで使えるようになります。');
    lockedSec(box, 'battle');
  }

  /* ---- 決闘 ---- */
  function duelStatusBox(box) {
    var dv = W.duelStatusView(state.open.duel, Date.now());
    if (!dv) return null;
    var info = infoBox(box, '決闘の様子', [dv.todayText, '戦績 ' + dv.recordText, dv.settings ? '決闘の作戦 ' + dv.settings.strategyText : null]);
    if (dv.protectedText) info.appendChild(el('p', 'pick-info-l warn', '◆ ' + dv.protectedText));
    return dv;
  }
  function duelTargetLabel() {
    var t = state.c.duelTarget;
    return t ? (t.display || t.label || '相手') : '';
  }
  function duelLoadPreview() {
    var c = state.c, t = c.duelTarget;
    if (!t) return;
    var pr = W.duelChallengeParams(t, { preview: true });
    if (!pr.ok) { c.duelPreviewErr = pr.error; render(); return; }
    c.duelPreviewErr = null;
    var key = JSON.stringify(pr.params);
    c.duelPreviewFor = key;
    act('duel_challenge', pr.params, {
      done: function (r) {
        if (c !== state.c || c.duelPreviewFor !== key) return;
        c.duelPreview = r.result || null;
        if (!(c.duelPreview && c.duelPreview.itemStakeAllowed)) c.duelStake = false;
      },
      fail: function (e) { if (c === state.c) { c.duelPreview = null; c.duelPreviewErr = duelErr(e); } }
    });
  }
  function renderDuel(box) {
    var o = state.open, c = state.c;
    var dv = duelStatusBox(box);
    if (!dv) { note(box, '決闘の情報がサーバーの返事にありません。'); return; }
    sec(box, '挑む相手（名前#番号）');
    var form = el('form', 'pad row-form');
    form.noValidate = true;
    var input = el('input', 'in');
    input.type = 'text'; input.id = 'duel-display'; input.placeholder = '例：ミナ#0421'; input.autocomplete = 'off';
    input.setAttribute('aria-label', '挑む相手の名前#番号');
    input.value = c.duelTarget && c.duelTarget.display ? c.duelTarget.display : c.duelInput;
    input.addEventListener('input', function () { c.duelInput = input.value; });
    var sendB = el('button', 'btn mini pri', '見込みを見る');
    sendB.type = 'submit';
    sendB.disabled = state.acting;
    form.appendChild(input);
    form.appendChild(sendB);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var d = W.parseFriendDisplay(input.value);
      if (!d.ok) { c.duelPreviewErr = d.error; renderScroll(); return; }
      c.duelInput = d.display;
      c.duelTarget = { display: d.display };
      c.duelPreview = null;
      duelLoadPreview();
    });
    box.appendChild(form);
    if (c.duelTarget && c.duelTarget.charId) note(box, 'チャットから選んだ相手：' + duelTargetLabel() + '（ほかの人は上に名前#番号を入れてください）');
    if (c.duelPreviewErr) note(box, c.duelPreviewErr).classList.add('warn');
    var pv = W.duelPreviewView(c.duelPreview);
    if (pv) {
      var head = el('div', 'tower-head duel-head');
      head.appendChild(el('p', 'mut', '相手'));
      head.appendChild(el('p', 'duel-opp', pv.opponent));
      var line = el('p');
      line.appendChild(document.createTextNode('勝つ見込み '));
      line.appendChild(el('strong', pv.risky ? 'bad' : null, pv.percentText));
      head.appendChild(line);
      var bar = el('span', 'area-bar duel-bar' + (pv.risky ? ' risky' : '')), fill = el('span');
      fill.style.width = (pv.percent === null ? 0 : pv.percent) + '%';
      bar.appendChild(fill);
      head.appendChild(bar);
      box.appendChild(head);
      infoBox(box, null, pv.lines);
      sec(box, 'アイテムを賭ける');
      var gs = grp(box);
      checkRow(gs, 'アイテムを賭けたい', c.duelStake && pv.itemStakeAllowed, !pv.itemStakeAllowed || state.acting, function (v) { c.duelStake = v; });
      if (pv.stakeOffText) note(box, pv.stakeOffText).classList.add('warn');
      note(box, pv.stakeNote);
      sec(box, '今回だけの作戦（なくてもよい）');
      var go2 = grp(box);
      checkRow(go2, '今回だけ作戦を変える', !!c.duelOnce, state.acting, function (v) {
        var base = dv.settings || { style: 'auto', fleeAt: W.DEFAULT_FLEE_AT };
        c.duelOnce = v ? { style: base.style, fleeAt: base.fleeAt } : null;
        renderScroll();
      });
      if (c.duelOnce) {
        box.appendChild(segButtons('duel-style-seg', W.STRATEGY_STYLES, function (x) { return c.duelOnce.style === x.id; }, function (x) { c.duelOnce.style = x.id; renderScroll(); }));
        box.appendChild(segButtons('flee-seg', W.FLEE_OPTIONS, function (f) { return Math.abs(c.duelOnce.fleeAt - f.value) < 0.001; }, function (f) { c.duelOnce.fleeAt = f.value; renderScroll(); }));
        note(box, W.fleeText(c.duelOnce.fleeAt) + '。この1回だけです。');
      }
      var p = padBox(box, 'stack top-gap');
      var b = btn('挑む', function () {
        var target = c.duelTarget, stake = !!(c.duelStake && pv.itemStakeAllowed), once = c.duelOnce;
        confirmSheet(pv.opponent + 'に決闘を挑む', '勝つ見込み ' + pv.percentText + '。負けても死にません（体調が下がるだけ）。' +
          (stake ? 'アイテムを賭けたい（相手も受ける設定のときだけ賭けになります）。' : ''), '挑む', function () {
          var pr = W.duelChallengeParams(target, { itemStake: stake, strategy: once });
          if (!pr.ok) { toast(pr.error, 'error'); return; }
          act('duel_challenge', pr.params, {
            done: function (r) {
              var rv = W.duelResultView(r.result && r.result.duel);
              c.lastBattle.duel = rv;
              if (rv) resultOr(W.rw.fromBattle(rv, r.result && r.result.duel), rv.summary); // 12-24 案A：結果の窓
              setTimeout(duelLoadPreview, 0); // 見込みを読み直す（体調・相手の守りが変わる）
            },
            fail: function (e) { toast(duelErr(e), 'error'); }
          });
        });
      }, 'pri');
      b.disabled = state.acting || dv.todayLeft === 0;
      p.appendChild(b);
      if (dv.todayLeft === 0) p.appendChild(el('p', 'mut center', W.DUEL_ERRORS.daily_limit));
    } else if (!c.duelTarget) {
      note(box, '相手の名前#番号を入れると、勝つ見込みが出ます。チャットの発言の「…」からも挑めます。同じ大陸にいる人にだけ挑めます。');
    } else if (!c.duelPreviewErr) note(box, '見込みを読んでいます…');
    if (c.lastBattle.duel) {
      sec(box, '前回の決闘');
      battleCard(box, c.lastBattle.duel);
      if (c.lastBattle.duel.stakeText) note(box, c.lastBattle.duel.stakeText);
      if (c.lastBattle.duel.protectedText) note(box, c.lastBattle.duel.protectedText);
    }
    var gl = grp(box, 'gap');
    row(gl, { label: '決闘の設定', value: dv.settings ? dv.settings.text : '', onClick: function () { go('duelSettings'); } });
    row(gl, { label: '決闘の記録', value: dv.recordText, onClick: function () { go('duelHistory'); } });
  }

  function renderDuelSettings(box) {
    var o = state.open, c = state.c, dv = W.duelStatusView(o.duel, Date.now()), sv = dv ? dv.settings : null;
    if (!sv) { note(box, '決闘の設定の情報がサーバーの返事にありません。'); return; }
    if (!c.duelSettingsDraft) c.duelSettingsDraft = { useMain: !sv.own, style: sv.style, fleeAt: sv.fleeAt, itemStake: sv.itemStake === 'accept' ? 'accept' : 'decline' };
    var d = c.duelSettingsDraft;
    infoBox(box, '今の決闘の設定', ['作戦 ' + sv.strategyText, 'アイテムを賭けるか ' + sv.itemStakeText]);
    sec(box, '決闘の作戦');
    var g = grp(box);
    row(g, { label: 'ふだんの作戦を使う', sub: W.strategyView(o) ? '今は ' + W.strategyView(o).text : 'ふだんの作戦と同じにします', tall: true, mark: d.useMain, chevron: false,
      onClick: function () { d.useMain = true; renderScroll(); } });
    row(g, { label: '決闘だけの作戦にする', mark: !d.useMain, chevron: false, onClick: function () { d.useMain = false; renderScroll(); } });
    if (!d.useMain) {
      var g2 = grp(box);
      W.STRATEGY_STYLES.forEach(function (x) {
        row(g2, { label: x.name, sub: x.text, tall: true, mark: d.style === x.id, chevron: false, onClick: function () { d.style = x.id; renderScroll(); } });
      });
      sec(box, '逃げる線（体力が何割を切ったら逃げるか）');
      box.appendChild(segButtons('flee-seg', W.FLEE_OPTIONS, function (f) { return Math.abs(d.fleeAt - f.value) < 0.001; }, function (f) { d.fleeAt = f.value; renderScroll(); }));
      note(box, W.fleeText(d.fleeAt) + '。');
    }
    sec(box, 'アイテムを賭ける決闘を挑まれたら');
    var g3 = grp(box);
    row(g3, { label: '受ける', sub: '勝つと相手の装備を1つ取れる。負けると自分の装備を1つ取られる', tall: true, mark: d.itemStake === 'accept', chevron: false, onClick: function () { d.itemStake = 'accept'; renderScroll(); } });
    row(g3, { label: '受けない', mark: d.itemStake === 'decline', chevron: false, onClick: function () { d.itemStake = 'decline'; renderScroll(); } });
    if (sv.itemStake === 'ask') note(box, '今は「そのつど聞く」になっています（ログアウト中は受けない）。');
    var p = padBox(box, 'top-gap');
    p.appendChild(btn('この設定にする', function () {
      act('duel_settings', W.duelSettingsParams(d), {
        done: function () { c.duelSettingsDraft = null; var v = W.duelStatusView(state.open.duel, Date.now()); toast('決闘の設定を「' + (v && v.settings ? v.settings.text : '新しい設定') + '」にしました'); },
        fail: function (e) { toast(duelErr(e), 'error'); }
      });
    }, 'pri'));
    infoBox(box, '決闘の設定の決まり', W.DUEL_SETTINGS_NOTES);
  }

  function loadDuelHistory() {
    var c = state.c;
    c.duelHistoryLoading = true;
    return api('duel_history').then(function (r) { if (c === state.c) { c.duelHistory = r.result; c.duelHistoryErr = null; } },
      function (e) { if (c === state.c) c.duelHistoryErr = duelErr(e); }).then(function () { c.duelHistoryLoading = false; render(); });
  }
  function renderDuelHistory(box) {
    var c = state.c;
    if (!c.duelHistory && !c.duelHistoryLoading && !c.duelHistoryErr) loadDuelHistory();
    if (c.duelHistoryErr) { note(box, c.duelHistoryErr).classList.add('warn'); return; }
    var hv = W.duelHistoryView(c.duelHistory);
    if (!hv) { note(box, '読み込み中…'); return; }
    var g = grp(box, 'gap');
    if (!hv.items.length) row(g, { label: 'まだ決闘の記録はありません' });
    hv.items.forEach(function (x) {
      var open = !!c.duelOpen[x.id];
      var r = row(g, { label: x.text, tall: true, cls: 'wrap duel-li' + (x.won ? ' won' : ' lost'), chevron: false,
        onClick: function () { c.duelOpen[x.id] = !open; renderScroll(); } });
      r.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) x.lines.forEach(function (t) { g.appendChild(el('div', 'li sub-li', t)); });
    });
    note(box, hv.keepText + '。押すと、そのときの様子が出ます。');
  }

  /* ---- ギルド（その他） ---- */
  function loadGuilds() {
    var c = state.c;
    c.guildsLoading = true;
    return api('guild_list').then(function (r) {
      if (c !== state.c) return;
      c.guildList = r.result; c.guildsErr = null; c.guildRooms = r.result && r.result.rooms ? r.result.rooms : null;
      if (state.open && r.result && 'mine' in r.result) state.open.guild = r.result.mine || null;
    }, function (e) { if (c === state.c) c.guildsErr = guildErr(e); }).then(function () { c.guildsLoading = false; render(); });
  }
  // 入る・移る・抜ける（軽い操作：返事に今の中身はないので、自分のギルドだけ入れ替えて一覧を読み直す）
  function guildAct(action, params, okText) {
    if (state.acting) return;
    state.acting = true;
    render();
    api(action, params).then(function (r) {
      if (state.open) state.open.guild = r.result ? (r.result.guild || null) : null;
      toast(okText(r.result || {}));
      if (state.open && !state.open.guild && chat.room === 'guild') chat.room = 'server';
      state.c.guildList = null;
    }, function (e) { toast(guildErr(e), 'error'); }).then(function () {
      state.acting = false;
      loadGuilds();
    });
  }
  function renderGuilds(box) {
    var c = state.c;
    if (!c.guildList && !c.guildsLoading && !c.guildsErr) loadGuilds();
    if (c.guildsErr) { note(box, c.guildsErr).classList.add('warn'); }
    var gv = W.guildListView(c.guildList, E);
    if (!gv) { if (!c.guildsErr) note(box, '読み込み中…'); return; }
    var mine = gv.mine;
    var now = infoBox(box, '今のギルド', [mine ? mine.name : '入っていない', mine ? 'チャットの「' + (gv.roomName || mine.name) + '」で仲間と話せます' : null]);
    if (mine) {
      var act1 = el('div', 'school-act');
      var lb = miniBtn('抜ける', function () {
        confirmSheet(mine.name + 'を抜ける', 'ギルドのチャットも読めなくなります。いつでも入り直せます。', '抜ける', function () {
          guildAct('guild_leave', {}, function (r) { return r.message ? String(r.message) : mine.name + 'を抜けました'; });
        });
      });
      lb.classList.add('danger');
      if (W.govRowValue(state.open) !== null) act1.appendChild(miniBtn('治め方', function () { go('guildGov'); })); // 12-20 段階③
      act1.appendChild(lb);
      now.appendChild(act1);
    }
    if (W.hasStage3B(state.open)) { var gAu = grp(box, 'gap'); row(gAu, { label: '競り（ギルドの買収）', value: W.auctionRowValue(s3c().auc), onClick: function () { go('auctions'); } }); } // 12-23 段階③ まとまり②
    sec(box, '7つのギルド');
    gv.guilds.forEach(function (g) {
      var card = el('div', 'pick-info guild-card' + (g.mine ? ' mine' : ''));
      var head = el('div', 'school-head');
      head.appendChild(el('span', 'school-name', g.fullName));
      visThumb(head, ['guild:' + g.id], 'vis-emb', true, 0.5); // 12-24 見た目の強化
      if (g.mine) head.appendChild(el('span', 'school-stage', '入っている'));
      card.appendChild(head);
      card.appendChild(el('p', 'pick-info-l', '◆ ' + g.continentName + '・' + g.elementName + 'の属性'));
      card.appendChild(el('p', 'pick-info-l', '◆ 得意な職業 ' + g.professionsText));
      card.appendChild(el('p', 'pick-info-l', '◆ 持ち主 ' + g.ownerText + '・' + g.membersText));
      if (!g.mine) {
        var a = el('div', 'school-act');
        var b = miniBtn(g.action === 'switch' ? '移る' : '入る', function () {
          if (g.action === 'switch') {
            confirmSheet(g.name + 'に移る', (mine ? mine.name + 'を抜けて、' : '') + g.name + 'に入ります。前のギルドのチャットは読めなくなります。', '移る', function () {
              guildAct('guild_join', W.guildJoinParams(g.id, true), function (r) { return r.message ? String(r.message) : g.name + 'に移りました'; });
            });
          } else guildAct('guild_join', W.guildJoinParams(g.id, false), function (r) { return r.message ? String(r.message) : g.name + 'に入りました'; });
        }, g.action === 'join');
        b.disabled = state.acting || (state.open.character && state.open.character.alive === false);
        a.appendChild(b);
        if (W.hasStage3C(state.open)) a.appendChild(miniBtn('挑む', function () { go('seize', g.id); })); // 12-23 段階③ まとまり③④：戦いでギルドを奪う
        card.appendChild(a);
      }
      box.appendChild(card);
    });
    infoBox(box, 'ギルドの決まり', gv.notes);
  }

  /* ---------- 12-20 段階③ まとまり①：職業・旅（港と通行証）・世界情勢の地図・年代記・この大陸の目標・ギルドの治め方・税と物価 ----------
   * どれも重い操作（キャラを今まで進める）なので act() で呼び、返事の result を state.c.s3 にしまう。値はすべてサーバーの返事。
   * 古いサーバー（prof・travel などがない返事）には、行を出さない（W.hasStage3）。
   */
  function s3c() { if (!state.c.s3) state.c.s3 = {}; return state.c.s3; }
  function s3Err(e) { s3NotAvail(e); return e instanceof ApiErr ? W.s3ErrorMessage(e.code, e.message, e.status) : errText(e); } // 12-23 段階③ まとまり③④：not_available ならボタンを消す
  function s3Load(action, params, key, pick) {
    s3c()[key + 'Err'] = null;
    return act(action, params || {}, {
      done: function (r) { var c = s3c(); c[key] = pick ? pick(r.result, c[key]) : r.result; c[key + 'Err'] = null; },
      fail: function (e) { s3c()[key + 'Err'] = s3Err(e); }
    });
  }
  // 操作（okText(result) を知らせに出す。after(result) で手元の写しを直す）
  function s3Do(action, params, okText, after) {
    return act(action, params || {}, {
      done: function (r) { var res = r.result || {}; if (after) after(res); var t = okText ? okText(res) : null; if (t) toast(t); },
      fail: function (e) { toast(s3Err(e), 'error'); }
    });
  }
  function s3Missing(box, key, action, label, params) {
    var c = s3c();
    if (c[key + 'Err']) note(box, c[key + 'Err']).classList.add('warn');
    var g = grp(box, 'gap');
    row(g, { label: state.acting ? '読み込み中…' : label, disabled: state.acting, onClick: function () { s3Load(action, params || {}, key); } });
  }
  function s3Enter(page) {
    var c = s3c();
    if (page === 'profs') s3Load('prof_list', {}, 'profs');
    if (page === 'travel') s3Load('travel_status', {}, 'travel');
    if (page === 'worldMap') s3Load('world_map', {}, 'wmap');
    if (page === 'worldGoal') s3Load('world_goal', {}, 'goal');
    if (page === 'chronicle') { // 12-24 段階④：一番乗りの一覧（firsts）・続きがあるか（hasMore）も受け取る
      c.chronDone = false; c.chronTie = false;
      s3Load('chronicle_list', W.s4 ? { includeOpen: true } : {}, 'chron', function (res) {
        c.chron4 = !!(W.s4 && W.s4.isChronicle4(res)); if (res && Array.isArray(res.firsts)) c.chronFirsts = res.firsts; if (res && res.hasMore === false) c.chronDone = true;
        return W.mergeChronicle([], res && res.entries);
      });
    }
    if (page === 'guildGov') s3Load('guild_gov', {}, 'gov');
    if (page === 'tax') s3Load('tax_preview', {}, 'tax');
  }
  function meterEl(ratio, cls) {
    var m = el('span', 'meter' + (cls ? ' ' + cls : '')), f = el('span');
    f.style.width = Math.round(Math.max(0, Math.min(1, ratio || 0)) * 100) + '%';
    m.appendChild(f);
    return m;
  }
  // 入力1つのシート（名前#番号など）。run(value) が false を返したら閉じない
  function inputSheet(o) {
    openSheet({ title: o.title, text: o.text, options: [], note: o.note || '' });
    var box = $('sheet-opts'), input = el('input', 'in');
    input.type = 'text'; input.autocomplete = 'off'; input.placeholder = o.placeholder || ''; input.setAttribute('aria-label', o.label || o.title);
    var ok = el('button', 'btn pri', o.okLabel || '決める');
    ok.type = 'button';
    ok.addEventListener('click', function () { var err = o.run(input.value); if (err) { $('sheet-note').textContent = err; return; } closeSheet(); });
    box.insertBefore(ok, box.firstChild);
    box.insertBefore(input, ok);
    (o.extra || []).forEach(function (x) {
      var b = el('button', 'btn', x.label);
      b.type = 'button';
      b.addEventListener('click', function () { closeSheet(); x.run(); });
      box.insertBefore(b, ok.nextSibling);
    });
  }

  /* ---- 職業 ---- */
  function profTake(p, slot, v) {
    var cur = slot === 'main' ? v.main : v.side;
    var run = function () {
      s3Do('prof_take', { profId: p.id, slot: slot }, function (r) { return r.message ? String(r.message) : p.name + 'を' + (slot === 'main' ? '本業' : '副業') + 'にしました'; },
        function (r) { if (r.prof) s3c().profs = r.prof; });
    };
    if (cur && cur !== p.id) confirmSheet(p.name + 'を' + (slot === 'main' ? '本業' : '副業') + 'にする', '今の' + (slot === 'main' ? '本業（' + v.mainText : '副業（' + v.sideText) + '）から乗り換えます。前の職業の階級は残ります。', '乗り換える', run);
    else run();
  }
  function profQuestAnswer(accept) {
    s3Do('prof_quest', { accept: accept }, function (r) {
      var t = r.result && r.result.text ? String(r.result.text) : (accept ? '昇格の依頼を受けました' : '昇格の依頼を見送りました');
      return rwShow(W.rw.fromProfQuest(r, accept)) ? null : t; // 12-24 案A：結果の窓（出せたらお知らせは出さない）
    },
      function (r) { if (r.prof) s3c().profs = r.prof; });
  }
  function renderProfs(box) {
    var o = state.open, v = W.professionsView(s3c().profs, o, E);
    if (!v) { s3Missing(box, 'profs', 'prof_list', '職業の一覧を読む'); return; }
    var info = infoBox(box, '自分の職業', ['本業 ' + v.mainText, '副業 ' + v.sideText, v.traitText ? '性質 ' + v.traitText : null], 'school-now');
    if (v.hasAny) {
      var a0 = el('div', 'school-act s3-act');
      a0.appendChild(miniBtn('本業と副業を入れ替える', function () {
        s3Do('prof_swap', {}, function () { return '本業と副業を入れ替えました'; }, function (r) { if (r.prof) s3c().profs = r.prof; });
      }));
      info.appendChild(a0);
    }
    if (v.offer) {
      var q = infoBox(box, '昇格の依頼が来ています', [v.offer.title, v.offer.text, v.offer.leftText ? '答えないと あと' + v.offer.leftText + 'で自動で受けます' : null], 'prof-offer');
      var qa = el('div', 'school-act s3-act');
      qa.appendChild(miniBtn('見送る', function () { profQuestAnswer(false); }));
      qa.appendChild(miniBtn('受ける', function () { profQuestAnswer(true); }, true));
      q.appendChild(qa);
    }
    v.groups.forEach(function (g) {
      sec(box, g.name);
      g.items.forEach(function (p) {
        var card = el('div', 'pick-info prof-card' + (p.slot ? ' mine' : '') + (p.canJoin || p.slot ? '' : ' off'));
        var head = el('div', 'school-head');
        head.appendChild(el('span', 'school-name', p.name));
        head.appendChild(el('span', 'school-stage', p.slotName ? p.slotName + '・' + p.rankText : p.rankText));
        card.appendChild(head);
        card.appendChild(el('p', 'pick-info-l', '◆ 能力 ' + (p.abilitiesText || '—')));
        if (p.marks.length) {
          var mk = el('p', 'prof-marks');
          p.marks.forEach(function (m) { mk.appendChild(el('span', 'pill plain', m)); });
          card.appendChild(mk);
        }
        if (p.rank > 0) { var bar = meterEl(p.expRatio, 'school-bar'); card.appendChild(bar); }
        if (p.nextText) card.appendChild(el('p', 'pick-info-l', '◆ ' + p.nextText));
        if (p.carryText) card.appendChild(el('p', 'pick-info-l', '◆ ' + p.carryText));
        if (p.whyText && !p.slot) card.appendChild(el('p', 'pick-info-l warn', '◆ ' + p.whyText));
        var act1 = el('div', 'school-act s3-act');
        if (p.slot) {
          var lb = miniBtn('やめる', function () {
            confirmSheet(p.name + 'をやめる', 'やめても階級は残ります。また就けばそこから続きます。', 'やめる', function () {
              s3Do('prof_leave', { slot: p.slot }, function (r) { return r.message ? String(r.message) : p.name + 'をやめました'; }, function (r) { if (r.prof) s3c().profs = r.prof; });
            });
          });
          lb.classList.add('danger');
          act1.appendChild(lb);
        } else {
          var b1 = miniBtn('副業にする', function () { profTake(p, 'side', v); });
          var b2 = miniBtn('本業にする', function () { profTake(p, 'main', v); }, true);
          b1.disabled = b2.disabled = state.acting || !p.canJoin;
          act1.appendChild(b1); act1.appendChild(b2);
        }
        card.appendChild(act1);
        box.appendChild(card);
      });
    });
    infoBox(box, '職業の決まり', v.notes);
  }

  /* ---- 旅（港と通行証） ---- */
  function passportAct(action, label) {
    s3Do(action, {}, function (r) { return r.message ? String(r.message) : label; }, function (r) { if (r.travel) s3c().travel = r.travel; });
  }
  function doTravel(d, useFree) {
    s3Do('travel', W.travelParams(d.continent, useFree), function (r) { return W.travelDoneText(r, E); }, function () { s3c().travel = null; })
      .then(function (r) { if (r && W.uiCurrent(state.ui) && W.uiCurrent(state.ui).page === 'travel') s3Load('travel_status', {}, 'travel'); });
  }
  function travelSheet(d, v) {
    var opts = [];
    if (v.freeMoveLeft) opts.push({ label: '無料で移る', primary: true, run: function () { doTravel(d, undefined); } });
    if (v.valid) opts.push({ label: v.freeMoveLeft ? '通行証で移る（無料の移動は残す）' : '移る', primary: !v.freeMoveLeft, run: function () { doTravel(d, v.freeMoveLeft ? false : undefined); } });
    if (!opts.length) opts.push({ label: '移る', primary: true, run: function () { doTravel(d, undefined); } });
    openSheet({ title: d.name + 'へ移る', text: W.travelConfirmText(d, v.freeMoveLeft), options: opts,
      note: v.freeMoveLeft && v.valid ? '通行証で移ると、通行料' + (d.tollText || '') + 'を払います' : '' });
  }
  function renderTravel(box) {
    var ch = state.open.character, v = W.travelView(s3c().travel, ch, E);
    if (!v) { s3Missing(box, 'travel', 'travel_status', '旅の様子を読む'); return; }
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '今いる所 ' + v.hereText + '・銀貨 ' + W.fmtInt(ch.money)));
    var info = infoBox(box, '通行証：' + v.passportText, v.lines);
    var a = el('div', 'school-act s3-act');
    if (v.canIssue) a.appendChild(miniBtn('通行証をもらう' + (v.issueFee !== null ? '（銀貨' + W.fmtInt(v.issueFee) + '）' : ''), function () {
      confirmSheet('通行証をもらう', v.issueFee !== null ? '銀貨' + W.fmtInt(v.issueFee) + 'を払います。' : '', 'もらう', function () { passportAct('passport_issue', '通行証が出ました'); });
    }, true));
    if (v.canRenew) a.appendChild(miniBtn('更新する' + (v.renewFee !== null ? '（銀貨' + W.fmtInt(v.renewFee) + '）' : ''), function () {
      confirmSheet('通行証を更新する', v.renewFee !== null ? '銀貨' + W.fmtInt(v.renewFee) + 'を払います。' : '', '更新する', function () { passportAct('passport_renew', '通行証を更新しました'); });
    }, true));
    if (a.firstChild) info.appendChild(a);
    if (v.freeMoveLeft) note(box, '最初の人生だけ、1回は通行証なし・無料で移れます。');
    sec(box, '行き先（港と関所）');
    var g = grp(box);
    v.dests.forEach(function (d) {
      if (d.here) { row(g, { label: d.name, sub: d.portName || ' ', tall: true, value: '今ここ' }); return; }
      row(g, { label: d.name, sub: [d.portName || null, d.tollText ? '通行料 ' + d.tollText : null, d.payToText].filter(Boolean).join('・') || ' ', tall: true,
        disabled: state.acting, onClick: function () { travelSheet(d, v); } });
    });
    infoBox(box, '移動の決まり', v.notes);
  }

  /* ---- 世界情勢の地図・年代記・この大陸の目標 ---- */
  function renderWorldMap(box) {
    var o = state.open, v = W.worldMapView(s3c().wmap, o, E, Date.now());
    if (!v) { s3Missing(box, 'wmap', 'world_map', '世界情勢の地図を読む'); return; }
    if (v.demon) {
      var top = padBox(box, 'top-gap');
      top.appendChild(el('p', 'mut', v.demon.text));
      top.appendChild(meterEl(v.demon.ratio, 'demon'));
      top.appendChild(el('p', 'mut small demon-note', v.demonNote));
    }
    if (v.warText) note(box, v.warText).classList.add('warn');
    visWorldMap(box); // 12-24 見た目の強化
    var grid = el('div', 'wmap');
    v.continents.forEach(function (c) {
      var t = el('div', 'wmap-tile ' + c.stageCls + (c.mine ? ' mine' : ''));
      var head = el('div', 'wmap-head');
      head.appendChild(el('span', 'wmap-name', c.name));
      head.appendChild(el('span', 'pill wmap-stage' + (c.tone ? ' ' + c.tone : ''), c.stageName));
      t.appendChild(head);
      t.appendChild(el('p', 'wmap-ev' + (c.hasEvent ? ' on' : ''), c.eventText));
      if (c.goalRatio !== null) { t.appendChild(meterEl(c.goalRatio, 'wmap-goal')); t.appendChild(el('p', 'wmap-sub', c.goalText)); }
      var sub = [c.mine ? '今いる大陸' : null, c.residentsText ? '居る人 ' + c.residentsText : null].filter(Boolean).join('・');
      if (sub) t.appendChild(el('p', 'wmap-sub', sub));
      if (c.priceText) t.appendChild(el('p', 'wmap-sub', c.priceText));
      grid.appendChild(t);
    });
    box.appendChild(grid);
    var g = grp(box, 'gap');
    if (W.hasDomains(o)) row(g, { label: '首都と領地の地図', value: W.domainRowValue(o, Date.now()), onClick: function () { go('domains'); } }); // 12-24
    row(g, { label: 'この大陸の目標と寄付', onClick: function () { go('worldGoal'); } });
    row(g, { label: '年代記', onClick: function () { go('chronicle'); } });
    row(g, { label: '税と物価', onClick: function () { go('tax'); } });
    infoBox(box, '情勢の効き目', v.notes);
  }
  function renderWorldGoal(box) {
    var o = state.open, ch = o.character, v = W.worldGoalView(s3c().goal, E, Date.now());
    if (!v) { s3Missing(box, 'goal', 'world_goal', 'この大陸の目標を読む'); return; }
    infoBox(box, v.continentName + (v.stageName ? '・' + v.stageName : ''), [v.eventText || '今は目立った出来事がありません', v.goal ? v.goal.text : null]);
    if (v.goal) { var p = padBox(box); p.appendChild(meterEl(v.goal.ratio, 'wmap-goal')); }
    if (v.requests.length) {
      sec(box, '出来事の依頼');
      var g = grp(box);
      v.requests.forEach(function (r) { row(g, { label: r }); });
      note(box, '依頼や魔物退治、寄付が、大陸のみんなの目標の点になります。');
    }
    sec(box, '寄付する');
    var pad = padBox(box);
    pad.appendChild(el('p', 'mut', '手持ち 銀貨' + W.fmtInt(ch.money) + '。寄付は大陸の金庫に入り、目標の点になります。'));
    var form = el('form', 'row-form'), input = el('input', 'in');
    input.type = 'text'; input.inputMode = 'numeric'; input.id = 'donate-amount'; input.autocomplete = 'off'; input.placeholder = '銀貨の額'; input.setAttribute('aria-label', '寄付する銀貨の額');
    var b = miniBtn('寄付する', function () {}, true);
    b.type = 'submit';
    form.appendChild(input); form.appendChild(b);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var d = W.donateParams(input.value, ch.money);
      if (!d.ok) { toast(d.error, 'error'); return; }
      confirmSheet('銀貨' + W.fmtInt(d.amount) + 'を寄付する', W.continentNameOf(E, ch.continent) + 'に寄付します。寄付した銀貨は戻りません。', '寄付する', function () {
        s3Do('world_donate', { amount: d.amount }, function (r) { return W.donateDoneText(r); })
          .then(function (r) { if (r && W.uiCurrent(state.ui) && W.uiCurrent(state.ui).page === 'worldGoal') s3Load('world_goal', {}, 'goal'); });
      });
    });
    pad.appendChild(form);
  }
  function renderChronicle(box) {
    var c = s3c();
    if (!c.chron) { s3Missing(box, 'chron', 'chronicle_list', '年代記を読む'); return; }
    if (c.chronErr) note(box, c.chronErr).classList.add('warn');
    if (W.s4 && c.chron4) renderChronicle4(box, c); // 12-24 段階④：一番乗り・ランキングの行と切り替え（前の分は beforeMs で読む）
    else {
      var v = W.chronicleView(c.chron, state.open.calendar, 540);
      if (!v.items.length) { note(box, 'まだ年代記はありません。'); return; }
      var g = grp(box, 'gap');
      v.items.forEach(function (it) { textRow(g, it.when, it.text); });
    }
    if (!c.chronDone && c.chron.length) {
      var g2 = grp(box, 'gap');
      row(g2, { label: state.acting ? '読み込み中…' : '前の分を読む', disabled: state.acting, onClick: function () { chronOlder(); } });
    }
    note(box, '年代記は世界のみんなで同じです（大きな出来事・情勢の変わり目・戦争・目標の達成' + (c.chron4 ? '・一番乗り・ランキングの1位' : '') + '）。');
  }

  /* ---- ギルドの治め方 ---- */
  function govAct(action, params, okText) {
    return s3Do(action, params, okText, function (r) { if (r.gov) s3c().gov = r.gov; });
  }
  function appointSheet(r) {
    inputSheet({ title: r.name + 'を指名', text: '同じギルドの人を「名前#番号」で入れてください。役職は1人1つです。', placeholder: '名前#1234', okLabel: '指名する',
      run: function (val) {
        var p = W.appointParams(r.slot, val);
        if (!p.ok) return p.error;
        govAct('guild_appoint', p.params, function () { return p.params.target + 'を' + r.name + 'に指名しました'; });
        return null;
      },
      extra: r.holder ? [{ label: '空きにする', run: function () { govAct('guild_appoint', { slot: r.slot, target: null }, function () { return r.name + 'を空きにしました'; }); } }] : [] });
  }
  function policySheet(p) {
    openSheet({ title: '方針：' + p.name, text: '今は「' + p.valueName + '」です。', options: p.options.map(function (op) {
      return { label: op.label, primary: op.value === p.value, run: function () {
        if (op.value === p.value) return;
        govAct('guild_policy', { area: p.area, value: op.value }, function () { return p.name + 'の方針を「' + op.label + '」にしました'; });
      } };
    }) });
  }
  function renderGuildGov(box) {
    var c = s3c(), v = W.govView(c.gov, E, Date.now());
    if (!v) { s3Missing(box, 'gov', 'guild_gov', 'ギルドの治め方を読む'); return; }
    if (c.govErr) note(box, c.govErr).classList.add('warn');
    var info = infoBox(box, v.guildName, ['持ち主 ' + v.ownerText, '自分の役職 ' + v.mySlotText, 'ギルド資産 ' + v.assetsText, '職業の納めの率 ' + v.duesText,
      v.towersText ? '持っている塔 ' + v.towersText : null, v.auctionText, v.contribText !== null ? '自分の貢献 ' + v.contribText : null]);
    if (v.perms.resign) {
      var a = el('div', 'school-act s3-act'), rb = miniBtn('役職をやめる', function () {
        confirmSheet(v.mySlotText + 'をやめる', '役職をやめます。また指名されれば戻れます。', 'やめる', function () { govAct('guild_resign', {}, function () { return '役職をやめました'; }); });
      });
      rb.classList.add('danger');
      a.appendChild(rb); info.appendChild(a);
    }
    sec(box, '役職');
    var g = grp(box);
    v.roles.forEach(function (r) {
      row(g, { label: r.name, value: r.holderText + (r.mine ? '（自分）' : ''), disabled: state.acting, onClick: v.perms.appoint ? function () { appointSheet(r); } : null });
    });
    if (v.perms.appoint) note(box, '役職を押すと指名・空きにできます（ギルド長だけ）。');
    sec(box, '方針');
    var g2 = grp(box);
    v.policies.forEach(function (p) {
      row(g2, { label: p.name, value: p.valueName, disabled: state.acting, onClick: p.canEdit ? function () { policySheet(p); } : null });
    });
    if (v.week) {
      sec(box, '今週の資産の出入り');
      var g3 = grp(box);
      row(g3, { label: '入る', value: v.week.inText, valueCls: 'good' });
      v.week.inLines.forEach(function (x) { row(g3, { label: '　' + x.name, value: x.value }); });
      row(g3, { label: '出る', value: v.week.outText, valueCls: 'bad' });
      v.week.outLines.forEach(function (x) { row(g3, { label: '　' + x.name, value: x.value }); });
      row(g3, { label: '差し引き', value: v.week.netText });
    }
    sec(box, '承認待ちの申し出');
    var g4 = grp(box);
    if (!v.proposals.length) row(g4, { label: 'ありません' });
    v.proposals.forEach(function (p) {
      var r = row(g4, { label: p.title, sub: p.sub || ' ', tall: true, cls: 'wrap' });
      if (p.canApprove) {
        var ab = miniBtn('承認する', function () {
          govAct('guild_approve', { proposalId: p.id }, function (res) { return res.passed ? '承認が集まり、通りました' : '承認しました'; });
        }, true);
        r.appendChild(btns([ab]));
      } else if (p.approved) r.appendChild(el('span', 'v', '承認ずみ'));
    });
    if (v.perms.propose) renderGovPropose(box, v);
    if (v.perms.kick) {
      sec(box, 'メンバーを外す');
      var pk = padBox(box), fk = el('form', 'row-form'), ik = el('input', 'in');
      ik.type = 'text'; ik.autocomplete = 'off'; ik.placeholder = '名前#1234'; ik.id = 'gov-kick'; ik.setAttribute('aria-label', '外す人');
      var kb = miniBtn('外す', function () {}); kb.type = 'submit'; kb.classList.add('danger');
      fk.appendChild(ik); fk.appendChild(kb);
      fk.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var t = W.parseFriendDisplay(ik.value);
        if (!t.ok) { toast(t.error, 'error'); return; }
        confirmSheet(t.display + 'を外す', 'この人をギルドから外します。役職の人は先に承認で解除が要ります。', '外す', function () {
          govAct('guild_kick', { target: t.display }, function (r) { return (r.kicked || t.display) + 'をギルドから外しました'; });
        });
      });
      pk.appendChild(fk);
    }
    if (v.log.length) {
      sec(box, 'ギルドの記録');
      var g5 = grp(box);
      v.log.forEach(function (x) { textRow(g5, x.when, x.text); });
    }
    infoBox(box, 'ギルドの治め方の決まり', v.notes);
  }
  function renderGovPropose(box, v) {
    var c = s3c();
    if (!c.propKind) c.propKind = v.forms[0].kind;
    var f = v.forms.filter(function (x) { return x.kind === c.propKind; })[0] || v.forms[0];
    sec(box, '申し出る（承認が要る）');
    box.appendChild(segButtons('gov-seg', v.forms, function (x) { return x.kind === f.kind; }, function (x) { c.propKind = x.kind; renderScroll(); }));
    var pad = padBox(box), form = el('form', 'row-form gov-form');
    var mk = function (id, ph, label) {
      var i = el('input', 'in'); i.type = 'text'; i.autocomplete = 'off'; i.id = id; i.placeholder = ph; i.setAttribute('aria-label', label);
      if (f.unit !== 'target') i.inputMode = 'decimal';
      form.appendChild(i); return i;
    };
    var i1 = mk('gov-prop-1', f.unit === 'target' ? '名前#1234' : (f.unit === 'silver' ? '銀貨' : (f.unit === 'tax' ? 'プレイヤー ％' : '％')), f.label);
    var i2 = f.unit === 'tax' ? mk('gov-prop-2', 'ギルド ％', 'ギルドの税率') : null;
    var b = miniBtn('申し出る', function () {}, true); b.type = 'submit';
    form.appendChild(b);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var pp = W.proposeParams(f.kind, { value: i1.value, value2: i2 ? i2.value : '' });
      if (!pp.ok) { toast(pp.error, 'error'); return; }
      var what = f.label + '：' + W.proposalPayloadText(f.kind, pp.params.payload);
      confirmSheet('申し出る', what + '。役職の人の承認が集まると通ります。', '申し出る', function () {
        govAct('guild_propose', pp.params, function (r) { return r.passed ? '申し出が通りました' : '申し出ました（承認待ち）'; });
      });
    });
    pad.appendChild(el('p', 'mut', f.label + (f.unit === 'percent' || f.unit === 'tax' ? '（％で入れる）' : (f.unit === 'silver' ? '（銀貨）' : '（名前#番号）'))));
    pad.appendChild(form);
    note(box, '決められる範囲の外だと、サーバーが範囲を知らせます。');
  }

  /* ---- 税と物価 ---- */
  function renderTax(box) {
    var o = state.open, v = W.taxView(s3c().tax, o, E, Date.now());
    if (!v) { s3Missing(box, 'tax', 'tax_preview', '税の見込みを読む'); return; }
    sec(box, '税（' + v.continentName + '）');
    var g = grp(box);
    v.lines.forEach(function (x) { row(g, { label: x.label, value: x.value }); });
    if (v.exemptText) note(box, v.exemptText);
    note(box, v.allowanceNote);
    if (v.priceLines.length) {
      sec(box, '物価と報酬の倍率（' + v.continentName + '）');
      var g2 = grp(box);
      v.priceLines.forEach(function (x) { row(g2, { label: x.label, value: x.value }); });
    }
    var g3 = grp(box, 'gap');
    row(g3, { label: '大陸ごとの物価（世界情勢の地図）', onClick: function () { go('worldMap'); } });
    infoBox(box, '税と物価の決まり', v.notes);
  }
  /* ---------- 段階③ まとまり① ここまで ---------- */
  /* ---------- 12-23 段階③ まとまり②：塔の争い・競り・作る（職人）・市場と店・トレード ----------
   * どれも重い操作（キャラを今まで進める）なので act() で呼び、返事の result を state.c.s3 にしまう。値はすべてサーバーの返事。
   * 古いサーバー（towerWar がない返事）には、行を出さない（W.hasStage3B）。
   */
  function s3bErr(area, e) { s3NotAvail(e); return e instanceof ApiErr ? W.s3ErrorMessage(e.code, e.message, e.status, area) : errText(e); } // 12-23 段階③ まとまり③④
  function s3bLoad(action, params, key, area, pick) {
    s3c()[key + 'Err'] = null;
    return act(action, params || {}, {
      done: function (r) { var c = s3c(); c[key] = pick ? pick(r.result, c[key]) : r.result; c[key + 'Err'] = null; },
      fail: function (e) { s3c()[key + 'Err'] = s3bErr(area, e); }
    });
  }
  function s3bDo(action, params, area, okText, after) {
    return act(action, params || {}, {
      done: function (r) { var res = r.result || {}; if (after) after(res); var t = okText ? okText(res) : null; if (t) toast(t); },
      fail: function (e) { toast(s3bErr(area, e), 'error'); }
    });
  }
  function s3bMissing(box, key, action, label, area, params) {
    var c = s3c();
    if (c[key + 'Err']) note(box, c[key + 'Err']).classList.add('warn');
    var g = grp(box, 'gap');
    row(g, { label: state.acting ? '読み込み中…' : label, disabled: state.acting, onClick: function () { s3bLoad(action, params || {}, key, area); } });
  }
  function onPage(page) { var cur = W.uiCurrent(state.ui); return !!cur && cur.page === page; }
  // 返事のたびに：届いているトレードの数・受け取り待ちの知らせ
  function s3bApply(r) {
    if (!r || !state.c) return;
    if (typeof r.tradesWaiting === 'number') s3c().tradesWaiting = r.tradesWaiting;
    if (r.payoutsClaimed) state.payoutNote = W.payoutsText(r.payoutsClaimed);
  }
  function s3bPayoutToast(merge) {
    var t = state.payoutNote;
    if (!t) return;
    state.payoutNote = null;
    var n = $('notice'), cur = merge && !n.hidden && noticeKind === 'ok' ? n.textContent : '';
    toast(cur ? cur + '。' + t : t);
  }
  function s3bEnter(page) {
    var c = s3c();
    if (page === 'towerWar') s3bLoad('tower_war', {}, 'tw', 'tower');
    if (page === 'auctions') s3bLoad('auction_list', {}, 'auc', 'auction');
    if (page === 'craft') { c.craftPlan = null; c.craftPlanErr = null; s3bLoad('materials', {}, 'mats', 'craft').then(function (r) { if (r && onPage('craft')) craftReplan(); }); }
    if (page === 'market') s3bLoad('market_browse', {}, 'mkt', 'market');
    if (page === 'marketList') { c.mlSel = null; if (!c.mkt) s3bLoad('market_browse', {}, 'mkt', 'market'); }
    if (page === 'trades') s3bLoad('trade_list', {}, 'trades', 'trade');
  }
  function cardEl(box, head, pillText, cls) {
    var card = el('div', 'pick-info s3b-card' + (cls ? ' ' + cls : ''));
    var h = el('div', 'school-head');
    h.appendChild(el('span', 'school-name', head));
    if (pillText) h.appendChild(el('span', 'school-stage', pillText));
    card.appendChild(h);
    box.appendChild(card);
    return card;
  }
  function cardLine(card, text, cls) { if (text) card.appendChild(el('p', 'pick-info-l' + (cls ? ' ' + cls : ''), '◆ ' + text)); }
  function moneyNow() { var ch = state.open && state.open.character; return ch && typeof ch.money === 'number' ? ch.money : 0; }
  // 銀貨の額を入れる行（id・ボタンの文字・送るとき）
  function amountForm(parent, id, ph, label, btnLabel, onAmount) {
    var form = el('form', 'row-form'), input = el('input', 'in');
    input.type = 'text'; input.inputMode = 'numeric'; input.id = id; input.autocomplete = 'off'; input.placeholder = ph; input.setAttribute('aria-label', label);
    var b = miniBtn(btnLabel, function () {}, true);
    b.type = 'submit';
    form.appendChild(input); form.appendChild(b);
    form.addEventListener('submit', function (ev) { ev.preventDefault(); onAmount(input.value); });
    parent.appendChild(form);
    return form;
  }

  /* ---- 塔の争い ---- */
  function twReload() { if (onPage('towerWar')) s3bLoad('tower_war', {}, 'tw', 'tower'); }
  function towerEventSheet(v) {
    var pickEvent = function (t) {
      openSheet({ title: t.name + 'の塔で良い出来事を起こす', text: '今の期間に1回だけ。その大陸に良い出来事が始まります。', options: v.events.map(function (e) {
        return { label: e.name + (e.sizeName ? '（' + e.sizeName + '）' : ''), run: function () {
          confirmSheet(e.name + 'を起こす', t.name + 'で「' + e.name + '」を起こします。今の期間はもう起こせなくなります。', '起こす', function () {
            s3bDo('tower_event', { eventId: e.id, continent: t.continent }, 'tower', W.towerEventDoneText).then(function (r) { if (r) twReload(); });
          });
        } };
      }) });
    };
    if (v.eventTowers.length === 1) { pickEvent(v.eventTowers[0]); return; }
    openSheet({ title: 'どの塔で起こすか', text: '', options: v.eventTowers.map(function (t) { return { label: t.name + 'の塔', run: function () { pickEvent(t); } }; }) });
  }
  function renderTowerWar(box) {
    var o = state.open, c = s3c(), v = W.towerWarView(c.tw, o, E, Date.now());
    if (!v) { s3bMissing(box, 'tw', 'tower_war', '塔の争いを読む', 'tower'); return; }
    if (c.twErr) note(box, c.twErr).classList.add('warn');
    var info = infoBox(box, v.myGuildText, [v.periodText, v.targetText ? 'ねらう塔 ' + v.targetText : null].concat(v.perkLines), 'school-now');
    var a = el('div', 'school-act s3-act');
    if (v.canSetTarget) a.appendChild(miniBtn('ねらう塔を決める', function () {
      openSheet({ title: 'ねらう塔', text: 'ギルドの人の点（ログアウト中も）が、この塔に集まります。', options: v.targetOptions.map(function (t) {
        return { label: t.label, primary: t.continent === v.myTarget, run: function () {
          if (t.continent === v.myTarget) return;
          s3bDo('tower_target', { continent: t.continent }, 'tower', function () { return 'ねらう塔を「' + t.label + '」にしました'; },
            function (r) { if (r.gov) c.gov = r.gov; }).then(function (r) { if (r) twReload(); });
        } };
      }) });
    }));
    if (v.eventTowers.length && v.events.length) a.appendChild(miniBtn('良い出来事を起こす', function () { towerEventSheet(v); }, true));
    if (a.firstChild) info.appendChild(a);
    if (v.canDonate) {
      sec(box, '寄付（塔の点になる）');
      var pad = padBox(box);
      pad.appendChild(el('p', 'mut', '手持ち 銀貨' + W.fmtInt(moneyNow()) + '。' + v.donateNote + '。'));
      amountForm(pad, 'tw-donate', '銀貨の額', '寄付する銀貨の額', '寄付する', function (raw) {
        var d = W.donateParams(raw, moneyNow());
        if (!d.ok) { toast(d.error, 'error'); return; }
        confirmSheet('銀貨' + W.fmtInt(d.amount) + 'を寄付する', '自分のギルドの資産に入り、塔の点になります。戻りません。上限をこえた分は受け取りません。', '寄付する', function () {
          s3bDo('tower_donate', { amount: d.amount }, 'tower', W.towerDonateDoneText).then(function (r) { if (r) twReload(); });
        });
      });
    }
    sec(box, '7つの塔');
    v.towers.forEach(function (t) {
      var card = cardEl(box, t.name + 'の塔', t.holderName, 'tw-card' + (t.mine ? ' mine' : '') + (t.target ? ' target' : ''));
      var marks = [t.here ? '今いる大陸' : null, t.target ? 'ねらう塔' : null, t.mine ? '自分のギルドの塔' : null, t.eventUsed ? '良い出来事は使った' : null].filter(Boolean);
      if (marks.length) {
        var mk = el('p', 'prof-marks');
        marks.forEach(function (m) { mk.appendChild(el('span', 'pill plain', m)); });
        card.appendChild(mk);
      }
      cardLine(card, [t.ownerText, t.sinceText].filter(Boolean).join('・'));
      cardLine(card, t.ratesText);
      var list = el('div', 'tw-ranks');
      t.rows.forEach(function (r) {
        var line = el('div', 'tw-rank' + (r.mine ? ' mine' : ''));
        line.appendChild(el('span', 'tw-no', r.rank + '位'));
        var m = el('span', 'tw-main');
        m.appendChild(el('span', 'tw-name', r.name));
        m.appendChild(el('span', 'tw-parts', r.partsText));
        line.appendChild(m);
        line.appendChild(el('span', 'tw-total', r.totalText));
        list.appendChild(line);
      });
      if (t.rows.length) card.appendChild(list); else cardLine(card, 'まだ点を取ったギルドはありません');
      cardLine(card, t.dailyText);
    });
    if (v.historyText) note(box, v.historyText);
    if (v.weightsText) note(box, v.weightsText);
    infoBox(box, '塔の争いの決まり', v.notes);
  }

  /* ---- 競り ---- */
  function aucReload() { if (onPage('auctions')) s3bLoad('auction_list', {}, 'auc', 'auction'); }
  function renderAuctions(box) {
    var o = state.open, c = s3c(), v = W.auctionsView(c.auc, o, E, Date.now());
    if (!v) { s3bMissing(box, 'auc', 'auction_list', '競りを読む', 'auction'); return; }
    if (c.aucErr) note(box, c.aucErr).classList.add('warn');
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '手持ち 銀貨' + W.fmtInt(moneyNow())));
    if (v.ownedText) note(box, v.ownedText);
    sec(box, '開いている競り');
    if (!v.auctions.length) { var g0 = grp(box); row(g0, { label: '今はありません' }); }
    v.auctions.forEach(function (a) {
      var card = cardEl(box, a.name, a.reasonText, 'auc-card' + (a.leading ? ' mine' : ''));
      [a.minText, a.highestText, a.nextMinText, a.leftText, a.myHoldText].forEach(function (t) { cardLine(card, t); });
      if (a.leading) cardLine(card, '今は自分がいちばん高い入札です', 'good');
      if (a.canBid) {
        amountForm(card, 'auc-bid-' + a.guildId, a.nextMin !== null ? W.fmtInt(a.nextMin) + '以上' : '銀貨の額', a.name + 'への入札の額', '入札する', function (raw) {
          var p = W.auctionBidParams(raw, a.nextMin, moneyNow(), a.myHold);
          if (!p.ok) { toast(p.error, 'error'); return; }
          confirmSheet(a.name + 'に入札する', W.auctionBidConfirmText(a, p.amount), '入札する', function () {
            s3bDo('auction_bid', { guildId: a.guildId, amount: p.amount }, 'auction', function () { return '銀貨' + W.fmtInt(p.amount) + 'で入札しました'; }).then(function (r) { if (r) aucReload(); });
          });
        });
      }
    });
    sec(box, 'ギルドの最低価格');
    var g = grp(box);
    v.guilds.forEach(function (x) {
      var r = row(g, { label: x.name, sub: [x.ownerText, x.minText, x.feeText, x.protectedText].filter(Boolean).join('・'), tall: true, cls: 'wrap auc-li',
        value: x.open ? '競り中' : (x.mine ? '自分のギルド' : null) });
      if (x.canOpen) {
        var b = miniBtn('競りを始める', function () {
          confirmSheet(x.name + 'を競りに出す', W.auctionOpenConfirmText(x), '始める', function () {
            s3bDo('auction_open', { guildId: x.guildId }, 'auction', function () { return x.name + 'の競りを始めました'; }).then(function (res) { if (res) aucReload(); });
          });
        }, true);
        b.disabled = state.acting || x.poor;
        r.appendChild(btns([b]));
      }
    });
    infoBox(box, '競りの決まり', v.notes);
  }

  /* ---- 作る（職人） ---- */
  function craftDraft(cr) {
    var c = s3c();
    var tps = W.craftTemplatesFor(cr.slot);
    if (!c.craftDraft || !tps.some(function (t) { return t.id === c.craftDraft.templateId; })) c.craftDraft = { templateId: tps.length ? tps[0].id : null, targetQuality: null, element: null };
    return c.craftDraft;
  }
  function craftReplan() {
    var o = state.open, cr = W.crafterOf(o);
    if (!cr) return;
    var d = craftDraft(cr), c = s3c();
    c.craftPlan = null;
    s3bLoad('craft_plan', W.craftParams(d), 'craftPlan', 'craft');
  }
  function renderCraft(box) {
    var o = state.open, c = s3c(), cr = W.crafterOf(o);
    if (!cr) {
      note(box, '物を作れるのは、本業か副業が鍛冶師・防具師・細工師・錬金術師のときです。');
      if (W.hasStage3(o)) { var g0 = grp(box, 'gap'); row(g0, { label: '職業', onClick: function () { go('profs'); } }); }
      return;
    }
    var mv = W.materialsView(c.mats);
    if (!mv) { s3bMissing(box, 'mats', 'materials', '素材を読む', 'craft'); return; }
    if (c.matsErr) note(box, c.matsErr).classList.add('warn');
    infoBox(box, cr.profName + (cr.rank ? '（階級' + cr.rank + '）' : '') + '：' + cr.slotName + 'を作る',
      [mv.repText ? '家の銘 ' + mv.repText : null].concat(mv.repLines), 'school-now');
    var d = craftDraft(cr);
    sec(box, '作る型');
    box.appendChild(segButtons('craft-seg', W.craftTemplatesFor(cr.slot), function (t) { return t.id === d.templateId; }, function (t) {
      if (t.id === d.templateId) return;
      d.templateId = t.id; craftReplan();
    }));
    if (cr.takesElement) {
      var el0 = W.continentElement(E, o.character.continent);
      if (el0) {
        sec(box, '属性');
        var els = [{ id: null, label: 'なし' }, { id: el0, label: W.ELEMENT_NAMES[el0] + '（この大陸）' }];
        box.appendChild(segButtons('craft-seg', els, function (x) { return x.id === d.element; }, function (x) {
          if (x.id === d.element) return;
          d.element = x.id; craftReplan();
        }));
      }
    }
    sec(box, 'ねらう品質');
    var pad = padBox(box);
    pad.appendChild(el('p', 'mut', '空にすると、素材と階級でいちばん上をねらいます。' + (d.targetQuality ? '今は品質' + d.targetQuality + '。' : '')));
    var form = el('form', 'row-form'), qi = el('input', 'in');
    qi.type = 'text'; qi.inputMode = 'numeric'; qi.id = 'craft-quality'; qi.autocomplete = 'off'; qi.placeholder = 'おまかせ'; qi.setAttribute('aria-label', 'ねらう品質');
    if (d.targetQuality) qi.value = String(d.targetQuality);
    var qb = miniBtn('見積もる', function () {}); qb.type = 'submit';
    form.appendChild(qi); form.appendChild(qb);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var s = String(qi.value || '').trim();
      if (!s) { d.targetQuality = null; craftReplan(); return; }
      var q = Number(s.replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); }));
      if (!(q >= 1 && q <= 10) || Math.floor(q) !== q) { toast('品質は1〜10の数で入れてください', 'error'); return; }
      d.targetQuality = q; craftReplan();
    });
    pad.appendChild(form);
    var pv = W.craftPlanView(c.craftPlan);
    sec(box, '見積もり（' + W.templateName(d.templateId) + '）');
    if (c.craftPlanErr) note(box, c.craftPlanErr).classList.add('warn');
    if (!pv) {
      if (!c.craftPlanErr) { var g1 = grp(box); row(g1, { label: state.acting ? '見積もり中…' : '見積もる', disabled: state.acting, onClick: craftReplan }); }
    } else {
      infoBox(box, null, [pv.capText, pv.expectedText, pv.completionText, pv.feeText, pv.elementText, pv.useLines.length ? '素材 ' + pv.useLines.join('・') : null,
        pv.usesBoss ? '主の素材を使います' : null, pv.maxPriceText]);
      var p2 = padBox(box, 'stack');
      var b = btn('作る', function () {
        confirmSheet('「' + W.templateName(d.templateId) + '」を作る', W.craftConfirmText(pv), '作る', function () {
          s3bDo('craft', W.craftParams(d), 'craft', W.craftDoneText).then(function (r) {
            if (r && onPage('craft')) s3bLoad('materials', {}, 'mats', 'craft').then(function (r2) { if (r2 && onPage('craft')) craftReplan(); });
          });
        });
      }, 'pri');
      b.disabled = state.acting || (pv.fee !== null && pv.fee > moneyNow());
      p2.appendChild(b);
    }
    sec(box, '素材');
    var g = grp(box);
    if (!mv.items.length) row(g, { label: 'まだありません' });
    mv.items.forEach(function (m) { row(g, { label: m.name, sub: m.gradeText || null, tall: !!m.gradeText, value: '×' + W.fmtInt(m.count) }); });
    infoBox(box, '作るときの決まり', W.CRAFT_NOTES);
  }

  /* ---- 市場と店 ---- */
  function mktReload() { if (onPage('market')) s3bLoad('market_browse', {}, 'mkt', 'market'); }
  function renderMarket(box) {
    var o = state.open, c = s3c(), v = W.marketView(c.mkt, o, Date.now(), c.mktSort || 'cheap');
    if (!v) { s3bMissing(box, 'mkt', 'market_browse', '市場を読む', 'market'); return; }
    if (c.mktErr) note(box, c.mktErr).classList.add('warn');
    var money = moneyNow();
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', [W.continentNameOf(E, o.character.continent) + 'の市場', '銀貨 ' + W.fmtInt(money), W.priceText(o.prices && o.prices.price), v.stallText].filter(Boolean).join('・')));
    var p0 = padBox(box, 'stack');
    p0.appendChild(btn('市場に出す', function () { go('marketList'); }, 'pri'));
    sec(box, '自分の出品（' + v.my.length + (v.perSeller ? '/' + v.perSeller : '') + '）');
    var g1 = grp(box);
    if (!v.my.length) row(g1, { label: 'ありません' });
    v.my.forEach(function (l) {
      var r = itemRow(g1, { name: l.name, quality: l.quality, sub: l.priceText + '・' + l.sub });
      r.classList.add('wrap');
      var wb = miniBtn('取り下げる', function () {
        s3bDo('market_withdraw', { listingId: l.id }, 'market', function () { return '取り下げました（品は持ち物に戻りました）'; }).then(function (res) { if (res) mktReload(); });
      });
      r.appendChild(btns([wb]));
    });
    sec(box, '並んでいる品（' + v.listings.length + '）');
    box.appendChild(segButtons('mkt-seg', [{ id: 'cheap', label: '安い順' }, { id: 'quality', label: '品質順' }], function (x) { return x.id === (c.mktSort || 'cheap'); },
      function (x) { c.mktSort = x.id; renderScroll(); }));
    var g2 = grp(box);
    if (!v.listings.length) row(g2, { label: '今は品がありません' });
    v.listings.forEach(function (l) {
      var r = itemRow(g2, { name: l.name, quality: l.quality, sub: l.sub });
      r.classList.add('wrap');
      r.appendChild(el('span', 'v mkt-price', l.priceText));
      var bb = miniBtn('買う', function () {
        confirmSheet('「' + l.name + '」を買う', '銀貨' + W.fmtInt(l.price) + 'を払います。取り消せません。', '買う', function () {
          s3bDo('market_buy', { listingId: l.id }, 'market', function (res) { return W.marketBuyDoneText(res, l.name); }).then(function (res) { if (res) mktReload(); });
        });
      }, true);
      bb.disabled = state.acting || l.price === null || l.price > money;
      r.appendChild(btns([bb]));
    });
    if (v.shops.length) {
      sec(box, '店');
      var g3 = grp(box);
      v.shops.forEach(function (s) { row(g3, { label: s.label, value: s.shelfText }); });
    }
    if (W.isMerchant(o) || v.myShop) renderMyShop(box, v);
    infoBox(box, '市場の決まり', [v.limitsText].concat(v.notes));
  }
  function renderMyShop(box, v) {
    sec(box, '自分の店（商人）');
    var g = grp(box);
    if (!v.myShop) {
      row(g, { label: '店を開く', disabled: state.acting, onClick: function () {
        s3bDo('shop_open', {}, 'market', function (r) { return '店を開きました' + (r.shop && typeof r.shop.capacity === 'number' ? '（棚' + r.shop.capacity + '）' : ''); }).then(function (r) { if (r) mktReload(); });
      } });
      note(box, 'ほかの人の品を預かって売り、委託料を受け取ります。');
      return;
    }
    row(g, { label: '委託料', value: v.myShop.commissionText, disabled: state.acting, onClick: function () {
      inputSheet({ title: '委託料を変える', text: '売れたときに受け取る割合を％で入れてください（決められる範囲はサーバーが確かめます）。', placeholder: '％', okLabel: '変える',
        run: function (val) {
          var p = W.commissionParams(val);
          if (!p.ok) return p.error;
          s3bDo('shop_commission', p.params, 'market', function () { return '委託料を' + W.pctText(p.params.rate) + 'にしました'; }).then(function (r) { if (r) mktReload(); });
          return null;
        } });
    } });
    row(g, { label: '棚', value: v.myShop.shelfText });
    var r = row(g, { label: '店を閉じる', danger: true, chevron: false, disabled: state.acting, onClick: function () {
      confirmSheet('店を閉じる', '並んでいる品は売った人に戻ります（ほかの人の分は、その人が次に開いたとき）。', '閉じる', function () {
        s3bDo('shop_close', {}, 'market', function (res) { return '店を閉じました' + (typeof res.returned === 'number' && res.returned ? '（品' + res.returned + 'つを戻しました）' : ''); }).then(function (x) { if (x) mktReload(); });
      });
    } });
    return r;
  }
  function renderMarketList(box) {
    var o = state.open, c = s3c(), srcs = W.listingSources(o, E), mv = W.marketView(c.mkt, o, Date.now(), 'cheap');
    var sel = srcs.filter(function (s) { return s.kind + ':' + s.id === c.mlSel; })[0] || null;
    if (!c.mlShop) c.mlShop = null;
    sec(box, '出す品');
    var g = grp(box);
    if (!srcs.length) row(g, { label: '出せる品がありません（持ち物の装備と素材）' });
    srcs.forEach(function (s) {
      var key = s.kind + ':' + s.id;
      var r = row(g, { label: s.name, sub: s.sub || ' ', tall: true, cls: 'item-li', mark: key === c.mlSel, onClick: function () { c.mlSel = key === c.mlSel ? null : key; renderScroll(); } });
      if (s.kind === 'item') { var q = el('span', 'q-badge q' + (s.quality || 0), s.quality ? String(s.quality) : ''); q.setAttribute('aria-hidden', 'true'); r.insertBefore(q, r.firstChild); }
    });
    if (mv && mv.shops.length > 1) {
      sec(box, '出す店');
      var shops = mv.shops.filter(function (s) { return s.kind !== 'npc'; });
      var opts = [{ id: null, label: '大陸の世話役' }].concat(shops.map(function (s) { return { id: s.id, label: s.label.replace(/（.*$/, '') }; }));
      box.appendChild(segButtons('mkt-seg', opts, function (x) { return x.id === c.mlShop; }, function (x) { c.mlShop = x.id; renderScroll(); }));
    }
    var shop = mv ? mv.shops.filter(function (s) { return c.mlShop ? s.id === c.mlShop : s.kind === 'npc'; })[0] || null : null;
    sec(box, '値段');
    var pad = padBox(box);
    pad.appendChild(el('p', 'mut', sel ? '「' + sel.name + '」' + (sel.kind === 'item' && typeof sel.sellValue === 'number' ? '（店に売ると銀貨' + W.fmtInt(sel.sellValue) + '）' : '') : '上の一覧から品を選んでください。'));
    var form = el('form', 'row-form ml-form'), pi = el('input', 'in');
    pi.type = 'text'; pi.inputMode = 'numeric'; pi.id = 'ml-price'; pi.autocomplete = 'off'; pi.placeholder = '銀貨'; pi.setAttribute('aria-label', '値段（銀貨）');
    form.appendChild(pi);
    var ci = null;
    if (sel && sel.kind === 'material') {
      ci = el('input', 'in ml-count'); ci.type = 'text'; ci.inputMode = 'numeric'; ci.id = 'ml-count'; ci.autocomplete = 'off'; ci.placeholder = '数（1）'; ci.setAttribute('aria-label', '出す数');
      form.appendChild(ci);
    }
    var b = miniBtn('出す', function () {}, true); b.type = 'submit'; b.disabled = state.acting || !sel;
    form.appendChild(b);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var p = W.marketListParams(sel, { price: pi.value, count: ci ? ci.value : '' }, c.mlShop);
      if (!p.ok) { toast(p.error, 'error'); return; }
      confirmSheet('市場に出す', W.marketListConfirmText(sel, p.params, shop, mv ? mv.stallText : null), '出す', function () {
        s3bDo('market_list', p.params, 'market', W.marketListDoneText, function () { c.mlSel = null; }).then(function (r) {
          if (!r || !onPage('marketList')) return;
          state.ui = W.uiBack(state.ui); render();
          if (onPage('market')) s3bLoad('market_browse', {}, 'mkt', 'market');
        });
      });
    });
    pad.appendChild(form);
    note(box, '値段の範囲（目安の値段から決まる）はサーバーが確かめます。範囲の外だと、範囲を知らせます。');
  }

  /* ---- トレード ---- */
  function trReload() { if (onPage('trades')) s3bLoad('trade_list', {}, 'trades', 'trade'); }
  function tradeCard(box, t, incoming) {
    var card = cardEl(box, (incoming ? t.who + 'から' : t.who + 'へ'), t.kindText, 'tr-card');
    cardLine(card, t.giveTitle + '：' + t.giveLines.join('・'));
    cardLine(card, t.getTitle + '：' + t.getLines.join('・'));
    cardLine(card, [t.statusText, t.leftText].filter(Boolean).join('・'));
    if (!t.open) return card;
    var a = el('div', 'school-act s3-act');
    if (incoming) {
      a.appendChild(miniBtn('断る', function () {
        s3bDo('trade_respond', { tradeId: t.id, accept: false }, 'trade', function () { return '断りました'; }).then(function (r) { if (r) trReload(); });
      }));
      a.appendChild(miniBtn('受ける', function () {
        confirmSheet(t.who + 'の' + t.kindText + 'を受ける', '受けると、すぐ持ち物が入れ替わります。' + t.giveTitle + '：' + t.giveLines.join('・') + '。' + t.getTitle + '：' + t.getLines.join('・') + '。', '受ける', function () {
          s3bDo('trade_respond', { tradeId: t.id, accept: true }, 'trade', function () { return t.kindText + 'が成立しました'; }).then(function (r) { if (r) trReload(); });
        });
      }, true));
    } else {
      a.appendChild(miniBtn('取り消す', function () {
        s3bDo('trade_cancel', { tradeId: t.id }, 'trade', function () { return '申し込みを取り消しました'; }).then(function (r) { if (r) trReload(); });
      }));
    }
    card.appendChild(a);
    return card;
  }
  function renderTrades(box) {
    var o = state.open, c = s3c(), v = W.tradesView(c.trades, o, Date.now());
    if (!v) { s3bMissing(box, 'trades', 'trade_list', 'トレードを読む', 'trade'); return; }
    if (c.tradesErr) note(box, c.tradesErr).classList.add('warn');
    sec(box, '届いた申し込み（' + v.incoming.length + '）');
    if (!v.incoming.length) { var g0 = grp(box); row(g0, { label: 'ありません' }); }
    v.incoming.forEach(function (t) { tradeCard(box, t, true); });
    if (v.outgoing.length) {
      sec(box, '自分の申し込み');
      v.outgoing.forEach(function (t) { tradeCard(box, t, false); });
    }
    renderTradeForm(box);
    infoBox(box, 'トレードの決まり', v.notes);
  }
  function renderTradeForm(box) {
    var o = state.open, c = s3c(), srcs = W.listingSources(o, E);
    var d = c.trDraft || (c.trDraft = { target: '', giveSilver: '', wantSilver: '', giveItems: [], giveMaterials: {} });
    sec(box, '申し込む');
    var pad = padBox(box);
    var mk = function (id, ph, label, key, numeric) {
      var i = el('input', 'in'); i.type = 'text'; i.id = id; i.autocomplete = 'off'; i.placeholder = ph; i.setAttribute('aria-label', label);
      if (numeric) i.inputMode = 'numeric';
      i.value = d[key] || '';
      i.addEventListener('input', function () { d[key] = i.value; });
      return i;
    };
    var f = el('form', 'tr-form');
    var l1 = el('label', 'tr-l', '相手'); l1.appendChild(mk('tr-target', '名前#1234（同じ大陸の人）', 'トレードの相手', 'target')); f.appendChild(l1);
    var l2 = el('label', 'tr-l', '出す銀貨'); l2.appendChild(mk('tr-give-silver', '0', '出す銀貨', 'giveSilver', true)); f.appendChild(l2);
    var l3 = el('label', 'tr-l', 'ほしい銀貨'); l3.appendChild(mk('tr-want-silver', '0', 'ほしい銀貨', 'wantSilver', true)); f.appendChild(l3);
    var sb = btn('申し込む', function () {}, 'pri'); sb.type = 'submit';
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var p = W.tradeParams(d);
      if (!p.ok) { toast(p.error, 'error'); return; }
      var myItems = {};
      srcs.forEach(function (s) { if (s.kind === 'item') myItems[s.id] = { name: s.name }; });
      confirmSheet(p.params.want.silver ? 'トレードを申し込む' : '贈り物をする', W.tradeConfirmText(p.params, myItems), '申し込む', function () {
        s3bDo('trade_propose', p.params, 'trade', function () { return '申し込みました（10分で消えます）'; }, function () { c.trDraft = null; }).then(function (r) { if (r) trReload(); });
      });
    });
    pad.appendChild(f);
    if (srcs.length) {
      sec(box, '出す品（えらぶ）');
      var g = grp(box);
      srcs.forEach(function (s) {
        if (s.kind === 'item') {
          var on = d.giveItems.indexOf(s.id) >= 0;
          row(g, { label: s.name, sub: s.sub || ' ', tall: true, mark: on, onClick: function () {
            if (on) d.giveItems = d.giveItems.filter(function (u) { return u !== s.id; }); else d.giveItems.push(s.id);
            renderScroll();
          } });
        } else {
          var n = d.giveMaterials[s.id] || 0;
          row(g, { label: s.name, sub: '持っている ' + s.sub + (n ? '・出す ' + n : ''), tall: true, mark: n > 0, onClick: function () {
            d.giveMaterials[s.id] = n >= s.count ? 0 : n + 1; // 押すたびに1つずつ増やす。持っている数をこえると0に戻す
            renderScroll();
          } });
        }
      });
      if (srcs.some(function (s) { return s.kind === 'material'; })) note(box, '素材は押すたびに1つずつ増えます（持っている数をこえると0に戻ります）。');
    }
    var p2 = padBox(box, 'stack');
    p2.appendChild(sb);
    sb.addEventListener('click', function () { f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    sb.type = 'button';
    note(box, '相手の装備をほしいときは、相手から申し込んでもらってください（相手の持ち物はここから選べません）。');
  }
  /* ---------- 段階③ まとまり② ここまで ---------- */
  /* ---------- 12-23 段階③ まとまり③④：勢力・懸賞金と手配書・襲撃・護衛・ギルドを奪う・戦争・総力戦・魔王・闘技大会 ----------
   * どれも重い操作（キャラを今まで進める）なので act() で呼び、返事の result を state.c.s3 にしまう。値はすべてサーバーの返事。
   * 古いサーバー（factions・war・tournament がない返事）には、行を出さない（W.hasStage3C・W.hasStage3D）。
   * 人を襲う・捕まえる・総力戦は、見込み（preview: true）を読んでから、確かめのカードを通して送る。
   */
  // 段階③の画面で not_available が来たら、その画面のボタンを消して「この機能はまだ使えません」だけ出す
  function s3NotAvail(e) {
    if (!(e instanceof ApiErr) || e.code !== 'not_available') return;
    var cur = W.uiCurrent(state.ui);
    if (cur && W.isStage3Page(cur.page)) { var c = s3c(); (c.offPages || (c.offPages = {}))[cur.page] = true; }
  }
  function s3OffPage(page) { var c = state.c && state.c.s3; return !!(c && c.offPages && c.offPages[page]); }
  function s3cErr(area, e) { s3NotAvail(e); return e instanceof ApiErr ? W.s3cErrorMessage(area, e.code, e.message, e.status) : errText(e); }
  function s3cLoad(action, params, key, area, pick) {
    s3c()[key + 'Err'] = null;
    return act(action, params || {}, {
      done: function (r) { var c = s3c(); c[key] = pick ? pick(r.result, c[key]) : r.result; c[key + 'Err'] = null; },
      fail: function (e) { s3c()[key + 'Err'] = s3cErr(area, e); }
    });
  }
  function s3cDo(action, params, area, okText, after) {
    return act(action, params || {}, {
      done: function (r) { var res = r.result || {}; if (after) after(res); var t = okText ? okText(res) : null; if (t) toast(t); },
      fail: function (e) { toast(s3cErr(area, e), 'error'); }
    });
  }
  function s3cMissing(box, key, action, label, area, params) {
    var c = s3c();
    if (c[key + 'Err']) note(box, c[key + 'Err']).classList.add('warn');
    var g = grp(box, 'gap');
    row(g, { label: state.acting ? '読み込み中…' : label, disabled: state.acting, onClick: function () { s3cLoad(action, params || {}, key, area); } });
  }
  function curArg() { var cur = W.uiCurrent(state.ui); return cur ? cur.arg : null; }
  function s3cEnter(page) {
    var c = s3c(), arg = curArg();
    if (c.offPages) delete c.offPages[page];
    if (page === 'factions') s3cLoad('faction_status', {}, 'fac', 'faction');
    if (page === 'wanted') { c.huntPv = null; c.huntPvErr = null; s3cLoad('faction_status', {}, 'fac', 'faction').then(function () { if (onPage('wanted')) s3cLoad('wanted_list', {}, 'wl', 'wanted'); }); }
    if (page === 'raid') { c.raidPv = null; c.raidPvErr = null; s3cLoad('raid_targets', {}, 'rt', 'raid'); }
    if (page === 'raidHistory') s3cLoad('raid_history', {}, 'rh', 'raid');
    if (page === 'deals') { c.dealPlace = c.dealPlace || 'town'; c.dealsFor = c.dealPlace; c.deals = null; c.dealIn = null; freeLoad('deal_list', { place: c.dealPlace }, 'deals'); }
    if (page === 'npc' && state.open.dealsWaiting !== undefined && arg) { c.dealsFor = arg; c.deals = null; freeLoad('deal_list', { npc: arg }, 'deals'); }
    if (page === 'band') { c.band = null; c.bandDraft = null; c.bandEdit = false; freeLoad('band_get', {}, 'band'); }
    if (page === 'guards') s3cLoad('guard_offers', {}, 'go', 'guard');
    if (page === 'seize') { c.sc = null; c.scErr = null; if (arg) s3cLoad('seize_check', { guildId: arg }, 'sc', 'seize'); }
    if (page === 'war') s3cLoad('war_status', {}, 'ws', 'war');
    if (page === 'domains') { c.dmap = c.dmap || null; domLoadMap(c.dmap && c.dmap.continent); } // 12-24 首都と領地
    if (page === 'domain' && arg) s3cLoad('domain_detail', { id: arg }, 'dom', 'domain');
    if (page === 'domainWar' && arg) { c.dpv = null; domPreview(arg); }
    if (page === 'totalWar') { c.twPv = null; c.twPvErr = null; if (arg) s3cLoad('total_war_challenge', { guildId: arg, preview: true }, 'twPv', 'war'); }
    if (page === 'tournament') s3cLoad('tournament_status', {}, 'tn', 'tourn');
    if (page === 'tournamentResults') { c.trNum = null; trLoad(arg); }
  }
  function chanceHead(box, who, pv) {
    var head = el('div', 'tower-head duel-head');
    head.appendChild(el('p', 'mut', '相手'));
    head.appendChild(el('p', 'duel-opp', who));
    var line = el('p');
    line.appendChild(document.createTextNode('勝つ見込み '));
    line.appendChild(el('strong', pv.risky ? 'bad' : null, pv.percentText));
    head.appendChild(line);
    box.appendChild(head);
    return head;
  }
  function lastFight(box, key, title) {
    var b = s3c()[key];
    if (!b) return;
    sec(box, title || '前回の戦い');
    battleCard(box, b);
  }

  /* ---- 勢力 ---- */
  function facReload() { if (onPage('factions')) s3cLoad('faction_status', {}, 'fac', 'faction'); }
  function factionDone(r) { var c = s3c(); if (r && r.factions && c.fac) Object.keys(r.factions).forEach(function (k) { c.fac[k] = r.factions[k]; }); }
  function levelSheet(title, text, levels, labelOf, run) {
    openSheet({ title: title, text: text, options: levels.map(function (lv) { return { label: labelOf(lv), run: function () { run(lv); } }; }) });
  }
  function renderFactions(box) {
    var o = state.open, c = s3c(), v = W.factionsView(c.fac, o, Date.now());
    if (!v) { s3cMissing(box, 'fac', 'faction_status', '勢力を読む', 'faction'); return; }
    if (c.facErr) note(box, c.facErr).classList.add('warn');
    if (v.exposedText) note(box, v.exposedText).className = 'note warn s3c-exposed';
    v.factions.forEach(function (f) {
      var card = cardEl(box, f.name, f.member ? '入っている' : null, 'fac-card' + (f.member ? ' mine' : '') + (f.id === 'demon' ? ' demon' : ''));
      visThumb(card.firstChild, ['faction:' + f.id], 'vis-emb', true, 0.5); // 12-24 見た目の強化
      cardLine(card, f.rankText);
      if (f.pointsText) { cardLine(card, f.pointsText); card.appendChild(meterEl(f.ratio, 'school-bar')); }
      cardLine(card, f.pastText);
      cardLine(card, f.blockedText, 'warn');
      if (f.id === 'demon' && f.member) cardLine(card, 'このことは、あなたの画面にしか出ません');
      var a = el('div', 'school-act s3-act');
      if (f.member && f.canLeave) {
        var lb = miniBtn('抜ける', function () {
          confirmSheet(f.name + 'を抜ける', W.factionLeaveConfirmText(f.id), '抜ける', function () {
            s3cDo('faction_leave', { factionId: f.id }, 'faction', function (r) { return r.message ? String(r.message) : f.name + 'を抜けました'; }, factionDone).then(function (r) { if (r) facReload(); });
          });
        });
        lb.classList.add('danger');
        a.appendChild(lb);
      }
      if (!f.member) {
        var jb = miniBtn('入る', function () {
          confirmSheet(f.name + 'に入る', W.factionJoinConfirmText(f.id), '入る', function () {
            s3cDo('faction_join', { factionId: f.id }, 'faction', function (r) { return r.message ? String(r.message) : f.name + 'に入りました'; }, factionDone).then(function (r) { if (r) facReload(); });
          });
        }, true);
        jb.disabled = state.acting || !f.canJoin;
        a.appendChild(jb);
      }
      if (a.firstChild) card.appendChild(a);
    });
    if (v.perkLines.length) infoBox(box, '今の得', v.perkLines);
    if (v.exposeText) note(box, v.exposeText);
    v.requests.forEach(function (rq) {
      sec(box, rq.factionName + 'の依頼');
      var g = grp(box);
      rq.list.forEach(function (x) {
        row(g, { label: x.name, value: rq.levels.length ? '段1〜' + rq.levels.length : '', disabled: state.acting, onClick: function () {
          levelSheet(x.name, '段が高いほど報酬が多い（銀貨は大陸の金庫から。金庫が減ると報酬も減る）。', rq.levels, function (lv) { return '段' + lv.level + '・' + lv.silverText; }, function (lv) {
            s3cDo('faction_request', { factionId: rq.factionId, requestId: x.id, level: lv.level }, 'faction', W.requestDoneText, factionDone).then(function (r) { if (r) facReload(); });
          });
        } });
      });
    });
    if (v.requests.length || v.shady) worldNote(box);
    if (v.shady) {
      sec(box, '裏の依頼（懸賞金が上がる）');
      var gs = grp(box);
      v.shady.jobs.forEach(function (j) {
        row(gs, { label: j.name, sub: '成功の見込み ' + j.successText, tall: true, disabled: state.acting, onClick: function () {
          levelSheet(j.name, '成功の見込み ' + j.successText + '。受けると懸賞金が上がります。', j.levels, function (lv) { return lv.text; }, function (lv) {
            confirmSheet(j.name + '（段' + lv.level + '）を受ける', W.shadyConfirmText(j, lv), '受ける', function () {
              s3cDo('shady_job', { jobId: j.id, level: lv.level }, 'faction', W.shadyDoneText).then(function (r) { if (r) facReload(); });
            });
          });
        } });
      });
    }
    var gl = grp(box, 'gap');
    row(gl, { label: '懸賞金と手配書', value: W.wantedRowValue(o) || '', onClick: function () { go('wanted'); } });
    if (v.limits.length) infoBox(box, '今日の回数', v.limits);
    infoBox(box, '勢力の決まり', v.notes);
    lockedSec(box, 'factions');
  }

  /* ---- 懸賞金と手配書 ---- */
  function wlReload() { if (onPage('wanted')) s3cLoad('wanted_list', {}, 'wl', 'wanted'); }
  function huntPreview(t) {
    var c = s3c();
    c.huntFor = t; c.huntPv = null; c.huntPvErr = null;
    s3cLoad('bounty_hunt', W.targetParams(t, { preview: true }), 'huntPv', 'wanted');
  }
  function renderWanted(box) {
    var o = state.open, c = s3c(), f = o.factions, mv = W.myWantedView(f, c.fac);
    if (mv) {
      var info = infoBox(box, '自分の手配度：' + mv.name + (mv.dots ? ' ' + mv.dots : ''), ['懸賞金 ' + mv.bountyText, mv.nextText].concat(mv.effects), 'wanted-me' + (mv.level ? ' on' : ''));
      if (mv.exposed) info.appendChild(el('p', 'pick-info-l warn', '◆ 正体が知られた魔王軍：すべてのギルドの敵'));
      if (mv.canPay) {
        var a = el('div', 'school-act s3-act');
        a.appendChild(miniBtn('払って消す（銀貨' + W.fmtInt(mv.payCost) + '）', function () {
          confirmSheet('懸賞金を払って消す', W.bountyPayConfirmText(mv.payCost), '払う', function () {
            s3cDo('bounty_pay', {}, 'wanted', function (r) { return r.message ? String(r.message).replace(/。$/, '') : '懸賞金を消しました'; }, function (r) { factionDone(r); if (s3c().fac) s3c().fac.payOff = null; })
              .then(function (r) { if (r) wlReload(); });
          });
        }, true));
        info.appendChild(a);
      }
    }
    var v = W.wantedListView(c.wl, E);
    if (!v) { s3cMissing(box, 'wl', 'wanted_list', '手配書を読む', 'wanted'); infoBox(box, '懸賞金の決まり', W.WANTED_NOTES); return; }
    if (c.wlErr) note(box, c.wlErr).classList.add('warn');
    sec(box, v.continentName + 'の手配書');
    var g = grp(box);
    if (!v.rows.length) row(g, { label: '今は手配されている人はいません' });
    v.rows.forEach(function (x) {
      var r = row(g, { label: x.label, sub: x.levelText + (x.dots ? ' ' + x.dots : '') + '・懸賞金 ' + x.bountyText, tall: true, cls: 'wrap' + (x.exposedDemon ? ' exposed' : ''), value: x.mine ? 'あなた' : null });
      if (!x.mine) {
        var b = miniBtn('捕まえる', function () { huntPreview(x); }, true);
        b.disabled = state.acting;
        var b2 = miniBtn('調べる', function () {
          var cost = c.fac && typeof c.fac.investigateCost === 'number' ? c.fac.investigateCost : null;
          confirmSheet(x.label + 'を騎士団に調べてもらう', W.investigateConfirmText(x.label, cost), '調べてもらう', function () {
            s3cDo('investigate', W.targetParams(x), 'wanted', W.investigateDoneText).then(function (res) { if (res) wlReload(); });
          });
        });
        b2.disabled = state.acting || x.exposedDemon;
        r.appendChild(btns([b2, b]));
      }
    });
    if (c.huntPvErr) note(box, c.huntPvErr).classList.add('warn');
    var pv = W.huntPreviewView(c.huntPv);
    if (pv && c.huntFor) {
      sec(box, '捕まえに行く');
      chanceHead(box, pv.opponent, pv);
      infoBox(box, null, ['懸賞金 ' + pv.bountyText, pv.exposedDemon ? '正体が知られた魔王軍：倒すと相手は必ず死にます' : null,
        pv.todayLeft !== null ? '今日あと' + pv.todayLeft + '回' : null]);
      var p = padBox(box, 'stack top-gap');
      var hb = btn('捕まえに行く', function () {
        var t = c.huntFor;
        confirmSheet(pv.opponent + 'を捕まえに行く', W.huntConfirmText(pv), '行く', function () {
          s3cDo('bounty_hunt', W.targetParams(t), 'wanted', function (r) { var h = r.hunt || {}; return (h.opponent || '相手') + '：' + (h.won ? '捕まえた' : '捕まえられなかった'); },
            function (r) { var cc = s3c(); cc.lastHunt = W.huntResultCard(r.hunt); cc.huntPv = null; cc.huntFor = null; }).then(function (r) { if (r) wlReload(); });
        });
      }, 'pri');
      hb.disabled = state.acting || pv.todayLeft === 0;
      p.appendChild(hb);
    }
    lastFight(box, 'lastHunt', '前回の捕まえる');
    var gl = grp(box, 'gap');
    row(gl, { label: '騎士団に調べてもらう（名前#番号）', disabled: state.acting, onClick: function () {
      inputSheet({ title: '騎士団に調べてもらう', text: '魔王軍ではないかと疑う人を入れてください。', placeholder: '例：ミナ#0421', label: '調べてもらう人の名前#番号', okLabel: '次へ', run: function (raw) {
        var d = W.parseFriendDisplay(raw);
        if (!d.ok) return d.error;
        var cost = c.fac && typeof c.fac.investigateCost === 'number' ? c.fac.investigateCost : null;
        setTimeout(function () {
          confirmSheet(d.display + 'を騎士団に調べてもらう', W.investigateConfirmText(d.display, cost), '調べてもらう', function () {
            s3cDo('investigate', { target: d.display }, 'wanted', W.investigateDoneText).then(function (res) { if (res) wlReload(); });
          });
        }, 0);
        return null;
      } });
    } });
    if (W.hasStage3C(o)) row(gl, { label: '勢力', value: W.factionRowValue(o) || '', onClick: function () { go('factions'); } });
    infoBox(box, '懸賞金の決まり', W.WANTED_NOTES);
  }

  /* ---- 襲撃 ---- */
  function rtReload() { if (onPage('raid')) s3cLoad('raid_targets', s3c().raidAs ? { as: s3c().raidAs } : {}, 'rt', 'raid'); }
  function raidPreview(t, as) {
    var c = s3c();
    c.raidFor = t; c.raidPv = null; c.raidPvErr = null;
    s3cLoad('raid', W.targetParams(t, { as: as, preview: true }), 'raidPv', 'raid');
  }
  function renderRaid(box) {
    var o = state.open, c = s3c(), v = W.raidTargetsView(c.rt, E), f = o.factions || {};
    if (!W.canRaidOf(o)) { note(box, '襲えるのは盗賊ギルドか魔王軍の人だけです。'); var g0 = grp(box, 'gap'); row(g0, { label: '勢力', onClick: function () { go('factions'); } }); return; }
    if (!v) { s3cMissing(box, 'rt', 'raid_targets', '襲える相手を読む', 'raid'); return; }
    if (c.rtErr) note(box, c.rtErr).classList.add('warn');
    var both = !!(f.members && f.members.bandit && f.members.demon);
    if (both) {
      box.appendChild(segButtons('raid-as-seg', [{ id: 'bandit', name: '盗賊として' }, { id: 'demon', name: '魔王軍として' }], function (x) { return x.id === v.as; }, function (x) {
        if (x.id === v.as) return;
        c.raidAs = x.id; c.raidPv = null; c.raidFor = null;
        s3cLoad('raid_targets', { as: x.id }, 'rt', 'raid');
      }));
    }
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', v.asText + '・今日あと' + (v.todayLeft === null ? '—' : v.todayLeft) + '回'));
    sec(box, '同じ大陸の人');
    var g = grp(box);
    if (!v.rows.length) row(g, { label: '今は襲える人がいません' });
    v.rows.forEach(function (x) {
      var r = row(g, { label: x.label, sub: [x.canRaid ? '見込み ' + x.percentText : x.whyText, x.guardText, x.wantedText].filter(Boolean).join('・'), tall: true, cls: 'wrap' + (x.canRaid ? '' : ' off') });
      if (x.canRaid) {
        var b = miniBtn('見込み', function () { raidPreview(x, v.as); }, true);
        b.disabled = state.acting || v.todayLeft === 0;
        r.appendChild(btns([b]));
      }
    });
    if (c.raidPvErr) note(box, c.raidPvErr).classList.add('warn');
    var pv = W.raidPreviewView(c.raidPv);
    if (pv && c.raidFor) {
      sec(box, '襲う');
      chanceHead(box, pv.opponent, pv);
      infoBox(box, null, [pv.asText, pv.guardsText, pv.todayLeft !== null ? '今日あと' + pv.todayLeft + '回' : null]);
      var p = padBox(box, 'stack top-gap');
      var rb = btn('襲う', function () {
        var t = c.raidFor, as = pv.as;
        confirmSheet(pv.opponent + 'を襲う', W.raidConfirmText(pv), '襲う', function () {
          s3cDo('raid', W.targetParams(t, { as: as }), 'raid', function (r) { var x = r.raid || {}; return (x.opponent || '相手') + '：' + (x.won ? '襲撃に成功した' : '襲撃は失敗した'); },
            function (r) { var cc = s3c(); cc.lastRaid = W.raidResultCard(r.raid); cc.raidPv = null; cc.raidFor = null; }).then(function (r) { if (r) rtReload(); });
        });
      }, 'pri');
      rb.disabled = state.acting || pv.todayLeft === 0;
      p.appendChild(rb);
    }
    lastFight(box, 'lastRaid', '前回の襲撃');
    var gl = grp(box, 'gap');
    row(gl, { label: '襲撃などの記録', onClick: function () { go('raidHistory'); } });
    row(gl, { label: '作戦', value: 'ログアウト中に襲われたときも、この作戦で戦います', tall: true, onClick: function () { go('strategy'); } });
    infoBox(box, '襲撃の決まり', W.RAID_NOTES);
  }
  function renderRaidHistory(box) {
    var c = s3c(), list = W.raidHistoryView(c.rh, Date.now());
    if (!list) { s3cMissing(box, 'rh', 'raid_history', '記録を読む', 'raid'); return; }
    if (c.rhErr) note(box, c.rhErr).classList.add('warn');
    note(box, '襲撃・捕まえる・ギルドを奪う・騎士団の調査の記録（30日）。');
    if (!list.length) { var g0 = grp(box); row(g0, { label: 'まだ記録はありません' }); return; }
    list.forEach(function (x) {
      var card = cardEl(box, x.kind + '：' + x.title, x.outcomeText, 'rh-card' + (x.mine ? ' mine' : ''));
      cardLine(card, [x.when, x.silverText].filter(Boolean).join('・'));
      x.lines.slice(0, 6).forEach(function (t) { card.appendChild(el('p', 'battle-line', t)); });
    });
  }

  /* ---- 護衛 ---- */
  function goReload() { if (onPage('guards')) s3cLoad('guard_offers', {}, 'go', 'guard'); }
  function renderGuards(box) {
    var o = state.open, c = s3c(), v = W.guardsView(c.go, o, Date.now());
    if (!v) { s3cMissing(box, 'go', 'guard_offers', '護衛を読む', 'guard'); return; }
    if (c.goErr) note(box, c.goErr).classList.add('warn');
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '手持ち 銀貨' + W.fmtInt(moneyNow())));
    sec(box, '雇っている護衛');
    var gm = grp(box);
    if (!v.mine.length) row(gm, { label: 'いません' });
    v.mine.forEach(function (k) { row(gm, { label: k.text, value: k.leftText }); });
    if (v.hasGuard) {
      var p0 = padBox(box);
      var eb = btn('護衛をやめる', function () {
        confirmSheet('護衛をやめる', '残りの時間の分は戻りません（前払いです）。', 'やめる', function () {
          s3cDo('guard_end', {}, 'guard', function () { return '護衛をやめました'; }).then(function (r) { if (r) goReload(); });
        });
      }, 'danger');
      p0.appendChild(eb);
    }
    if (v.exposed) note(box, '正体が知られた魔王軍は、護衛を雇えません。').classList.add('warn');
    var hire = function (x) {
      confirmSheet(x.label + 'を雇う', W.guardHireConfirmText(x, v), '雇う', function () {
        s3cDo('guard_hire', W.guardHireParams(x), 'guard', function (r) { return r.message ? String(r.message).replace(/。$/, '') : '護衛を雇いました'; }).then(function (r) { if (r) goReload(); });
      });
    };
    if (v.players.length) {
      sec(box, '引き受けている騎士団のプレイヤー（' + v.hoursText + '）');
      var gp = grp(box);
      v.players.forEach(function (x) { row(gp, { label: x.label, value: x.feeText, disabled: state.acting || v.hasGuard || v.exposed, onClick: function () { hire(x); } }); });
    }
    sec(box, '騎士団の兵（' + v.hoursText + '）');
    var gn = grp(box);
    v.npc.forEach(function (x) { row(gn, { label: x.label, value: x.feeText, disabled: state.acting || v.hasGuard || v.exposed, onClick: function () { hire(x); } }); });
    if (v.hasGuard) note(box, '今の護衛が終わってから、ほかの護衛を雇えます。');
    if (v.isKnight) {
      sec(box, '護衛を引き受ける（騎士団の人）');
      var gk = grp(box);
      checkRow(gk, 'ほかの人の護衛を引き受ける', v.offering, state.acting, function (on) {
        s3cDo('guard_available', { on: on }, 'guard', function (r) { return r.available ? '護衛を引き受けます（1日 銀貨' + W.fmtInt(r.feePerDay) + '）' : '護衛を引き受けるのをやめました'; }).then(function (r) { if (r) goReload(); });
      });
      note(box, '料金は騎士団の階級で決まります。');
    }
    infoBox(box, '護衛の決まり', v.notes);
  }

  /* ---- ギルドを奪う ---- */
  function renderSeize(box, gid) {
    var c = s3c(), v = W.seizeView(c.sc, Date.now());
    if (!gid) { note(box, 'ギルドを選んでください（その他 → ギルド）。'); return; }
    if (!v) { s3cMissing(box, 'sc', 'seize_check', '見込みを読む', 'seize', { guildId: gid }); return; }
    if (c.scErr) note(box, c.scErr).classList.add('warn');
    chanceHead(box, v.guildName + '（' + v.ownerText + '）', v);
    infoBox(box, null, [v.guardsCount ? '持ち主の護衛 ' + v.guardsCount + '人' : '持ち主の護衛はいません'].concat(v.guardLines, [v.budgetText, v.protectedText]));
    if (!v.can) note(box, v.whyText).classList.add('warn');
    var p = padBox(box, 'stack top-gap');
    var b = btn('挑む', function () {
      confirmSheet(v.guildName + 'に挑む', W.seizeConfirmText(v), '挑む', function () {
        s3cDo('seize', { guildId: gid }, 'seize', function (r) { var s = r.seize || {}; return s.won ? (s.guildName || 'ギルド') + 'の長になりました' : (s.guildName || 'ギルド') + 'を奪えませんでした'; },
          function (r) { var cc = s3c(); cc.lastSeize = W.seizeResultCard(r.seize); state.c.guildList = null; })
          .then(function (r) { if (r && onPage('seize')) s3cLoad('seize_check', { guildId: gid }, 'sc', 'seize'); });
      });
    }, 'pri');
    b.disabled = state.acting || !v.can;
    p.appendChild(b);
    lastFight(box, 'lastSeize', '前回の挑戦');
    infoBox(box, 'ギルドを奪う決まり', v.notes);
  }

  /* ---- 戦争の様子・総力戦・魔王に挑む ---- */
  function wsReload() { if (onPage('war')) s3cLoad('war_status', {}, 'ws', 'war'); }
  function renderWar(box) {
    var o = state.open, c = s3c(), v = W.warView(c.ws, o, E, Date.now());
    if (!v || !c.ws) { s3cMissing(box, 'ws', 'war_status', '戦争の様子を読む', 'war'); return; }
    if (c.wsErr) note(box, c.wsErr).classList.add('warn');
    var info = infoBox(box, v.phaseText + (v.timeText ? '（' + v.timeText + '）' : ''), [v.demonText, v.roleText, v.weakText, v.challengesText], 'war-now ' + v.phase);
    info.appendChild(meterEl(v.demonRatio, 'school-bar war-bar'));
    if (v.phase === 'active') note(box, '戦争中は物価と魔物の強さが上がります。').classList.add('warn');
    sec(box, '魔王と幹部格');
    var gk = grp(box);
    if (v.kingText) row(gk, { label: '魔王', value: v.kingText });
    if (v.cadreText) row(gk, { label: v.cadreText, value: '' });
    v.cadre.filter(function (x) { return x.text !== '—'; }).forEach(function (x) { row(gk, { label: x.name, value: x.text }); });
    if (!v.canKing && v.kingWhyText) note(box, '魔王に挑む：' + v.kingWhyText);
    if (v.canKing) {
      var pk = padBox(box);
      var kb = btn('魔王に挑む', function () {
        confirmSheet('魔王に挑む', '決闘で魔王に挑みます。勝つと魔王になります。負けても死にません。', '挑む', function () {
          s3cDo('king_challenge', {}, 'war', function (r) { return r.won ? '魔王に勝ち、新しい魔王になった' : '魔王に挑んだが敗れた'; }, function (r) { s3c().lastKing = W.kingResultCard(r); }).then(function (r) { if (r) wsReload(); });
        });
      }, 'pri');
      kb.disabled = state.acting;
      pk.appendChild(kb);
    }
    if (!v.canGuildKing && v.guildKingWhyText) note(box, 'ギルドで魔王に挑む：' + v.guildKingWhyText);
    if (v.canGuildKing) {
      var pg = padBox(box);
      var gb = btn('ギルドで魔王に挑む', function () {
        confirmSheet('ギルドで魔王に挑む', '守る5人で魔王と戦います。勝つと魔王軍はしばらく弱まります。1日1回です。', '挑む', function () {
          s3cDo('guild_king_challenge', { guildId: v.myGuildId }, 'war', function (r) { return r.guildWon ? 'ギルドが魔王を倒した' : '魔王に退けられた'; },
            function (r) { s3c().lastKing = W.guildKingResultCard(r, (v.guilds.filter(function (g) { return g.mine; })[0] || {}).name); }).then(function (r) { if (r) wsReload(); });
        });
      }, 'pri');
      gb.disabled = state.acting;
      pg.appendChild(gb);
    }
    lastFight(box, 'lastKing', '前回の魔王との戦い');
    sec(box, '自分のギルドの守る5人');
    if (v.myOrderText) note(box, v.myOrderText);
    if (v.lineup) {
      var gl = grp(box);
      v.lineup.forEach(function (x) { row(gl, { label: x.order + '番目 ' + x.label + (x.me ? '（あなた）' : ''), value: x.kindText + '・' + x.powerText }); });
    } else note(box, v.lineupNote);
    sec(box, '7つのギルド');
    v.guilds.forEach(function (g) {
      var card = cardEl(box, g.name, g.continentName, 'war-card' + (g.mine ? ' mine' : '') + (g.collapsed ? ' collapsed' : ''));
      cardLine(card, g.assetsText);
      cardLine(card, g.lossText);
      cardLine(card, g.collapsedText, 'warn');
      if (v.isDemon && v.canTotalWar && g.canChallenge) {
        var a = el('div', 'school-act s3-act');
        var b = miniBtn('総力戦', function () { go('totalWar', g.guildId); }, true);
        b.disabled = state.acting;
        a.appendChild(b);
        card.appendChild(a);
      } else if (v.isDemon && v.canTotalWar && g.whyText) cardLine(card, g.whyText);
    });
    if (v.logLines.length) {
      sec(box, '記録');
      var gr = grp(box);
      v.logLines.forEach(function (x) { textRow(gr, x.when, x.text); });
    }
    infoBox(box, '戦争の決まり', v.notes);
  }
  /* ===== 12-24 首都と領地 ここから ===== */
  function goBack() { state.ui = W.uiBack(state.ui); render(); }
  function domLoadMap(c) { return s3cLoad('domain_map', c ? { continent: c } : {}, 'dmap', 'domain'); }
  function domDo(action, params, okText) { return s3cDo(action, params, 'domain', okText, function (r) { if (r.detail) s3c().dom = r.detail; s3c().dmapStale = true; }); }
  /* 首都と領地の絵。svg の地図の中は domPic（足元の高さと幅で置く）、ふつうの所は domIc */
  function domPic(src, cx, bottom, w, cls) {
    return svg('image', { href: src || '', x: cx - w / 2, y: bottom - w, width: w, height: w, class: cls || 'dom-pic', 'aria-hidden': 'true' });
  }
  function domIc(key, cls) {
    var i = el('i', 'dom-ic' + (cls ? ' ' + cls : '')), src = W.domArt(key);
    i.setAttribute('aria-hidden', 'true');
    if (src) i.style.backgroundImage = 'url("' + src + '")';
    return i;
  }
  function renderDomains(box) {
    var c = s3c(), v = W.domainMapView(c.dmap, Date.now());
    if (!v) { s3cMissing(box, 'dmap', 'domain_map', '領地の地図を読む', 'domain'); return; }
    if (c.dmapErr) note(box, c.dmapErr).classList.add('warn');
    if (c.dmapStale && !state.acting) { c.dmapStale = false; setTimeout(function () { if (onPage('domains')) domLoadMap(v.continent); }, 0); } // 領地を変えたあと戻ってきたら読み直す
    v.wars.forEach(function (w) { var g0 = grp(box, 'gap'); row(g0, { label: w.text, tall: true, cls: w.bad ? 'dom-war bad' : 'dom-war', onClick: function () { go('domain', w.id); } }); });
    if (v.rest) note(box, v.rest).classList.add('warn');
    box.appendChild(segEl('dom-conts', Object.keys(W.CONTINENT_NAMES).map(function (id) { return { id: id, label: W.CONTINENT_NAMES[id], on: id === v.continent }; }), function (id) { c.domSel = null; domLoadMap(id); }));
    var wrap = el('div', 'dom-map');
    var art = W.continentArt(v.continent);
    if (art) wrap.style.backgroundImage = 'linear-gradient(rgba(24,18,14,.62), rgba(24,18,14,.72)), ' + artVar('art/bg_' + art + '.jpg');
    var s = svg('svg', { viewBox: '0 -3 100 107', class: 'dom-svg', role: 'group', 'aria-label': W.CONTINENT_NAMES[v.continent] + 'の首都と領地の地図' });
    v.lines.forEach(function (l) { s.appendChild(svg('line', { x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, class: 'dom-road' + (l.cap ? ' cap' : '') + (l.mine ? ' mine' : '') })); });
    var CW = v.capital.w, cg = svg('g', { class: 'dom-node cap', tabindex: 0, role: 'button', 'aria-label': v.capital.name + '（首都）・' + v.capital.guildName + 'の本拠' });
    cg.appendChild(svg('circle', { cx: v.capital.x, cy: v.capital.y, r: 10, class: 'dom-hit' }));
    cg.appendChild(svg('ellipse', { cx: v.capital.x, cy: v.capital.y + 10 - CW * 0.24, rx: CW * 0.52, ry: CW * 0.27, class: 'dom-base' }));
    cg.appendChild(domPic(v.capArt, v.capital.x, v.capital.y + 10, CW));
    var ct = svg('text', { x: v.capital.lx, y: v.capital.ly, 'text-anchor': 'middle', class: 'dom-name cap' }); ct.textContent = v.capital.name;
    var card = el('div', 'vis-map-card dom-card'), nodes = {};
    var show = function (id) {
      c.domSel = id; Object.keys(nodes).forEach(function (k) { nodes[k].classList.toggle('sel', k === (id || 'cap')); });
      clear(card);
      var k = id && v.card(id), hd = el('div', 'vis-map-card-h');
      hd.appendChild(domIc(k ? k.art : 'cap_' + v.continent, 'big'));
      hd.appendChild(el('span', 'vis-map-card-name', k ? k.title : v.capital.name));
      (k ? k.pills : ['首都']).forEach(function (t) { hd.appendChild(el('span', 'pill', t)); });
      card.appendChild(hd);
      (k ? k.lines : [v.capital.guildName + 'の本拠です', '首都は戦争では取れません']).forEach(function (t) { card.appendChild(el('p', 'vis-map-card-l', t)); });
      var a = el('div', 'vis-map-card-a');
      a.appendChild(k ? miniBtn('くわしく見る', function () { go('domain', id); }, true) : miniBtn('ギルドを見る', function () { go('guilds'); }));
      card.appendChild(a);
    };
    var put = function (g, y, id, open) {
      g.addEventListener('click', function () { show(open); });
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); show(open); } });
      nodes[id] = g; drawn.push([y, g]);
    }, drawn = [], names = svg('g', { 'aria-hidden': 'true' }); // 名前は建物に隠れないよう、一番上に重ねる
    put(cg, v.capital.y, 'cap', null);
    v.nodes.forEach(function (n) {
      var g = svg('g', { class: 'dom-node ' + n.cls + (n.war ? ' war' : ''), tabindex: 0, role: 'button', 'aria-label': n.label }), foot = n.foot;
      g.appendChild(svg('circle', { cx: n.x, cy: n.y, r: 9, class: 'dom-hit' }));
      g.appendChild(svg('ellipse', { cx: n.x, cy: foot - n.w * 0.24, rx: n.w * 0.54, ry: n.w * 0.29, class: 'dom-base' })); // 持ち主の色の台
      if (n.art) g.appendChild(domPic(n.art, n.x, foot, n.w));
      if (n.flag) g.appendChild(domPic(n.flag, Math.min(95, n.x + n.w * 0.44), foot - n.w * 0.1, 10, 'dom-flag'));
      if (n.war) g.appendChild(domPic(W.domArt('mark_war'), n.x, foot - n.w * 0.66, 11, 'dom-warmark'));
      var t = svg('text', { x: n.lx, y: n.ly, 'text-anchor': 'middle', class: 'dom-name' }); t.textContent = n.name; names.appendChild(t);
      put(g, n.y, n.id, n.id);
    });
    drawn.sort(function (a, b) { return a[0] - b[0]; }).forEach(function (x) { s.appendChild(x[1]); }); // 奥（上）から順に置く
    names.appendChild(ct); s.appendChild(names);
    wrap.appendChild(s); box.appendChild(wrap);
    var lg = el('div', 'dom-legend');
    v.kinds.forEach(function (x) { var i = el('span', 'dom-lg'); i.appendChild(domIc(x.key)); i.appendChild(document.createTextNode(x.name)); lg.appendChild(i); });
    var lg2 = el('div', 'dom-legend');
    v.sides.forEach(function (x) { var i = el('span', 'dom-lg'); i.appendChild(x.art ? domIc(x.art) : el('span', 'dom-lgd ' + x.cls)); i.appendChild(document.createTextNode(x.name)); lg2.appendChild(i); });
    box.appendChild(card); box.appendChild(lg); box.appendChild(lg2); // 選んだ所の札は地図のすぐ下
    show(c.domSel && v.card(c.domSel) ? c.domSel : null);
    sec(box, 'あなたの領地 ' + v.countText);
    if (v.overText) note(box, v.overText); // 数の上限はない
    if (v.mine.length) { var g1 = grp(box); v.mine.forEach(function (m) { row(g1, { label: m.label, sub: m.sub, tall: true, value: m.value, hot: m.idle, onClick: function () { go('domain', m.id); } }); }); }
    else note(box, 'まだ領地がありません。地図で領地を選ぶと、領主になる方法が出ます。');
    if (v.banners) {
      sec(box, '派閥');
      var g2 = grp(box);
      v.banners.forEach(function (b) { row(g2, { label: b.name + (b.on ? '（今）' : ''), sub: W.DOM_BANNER_TEXT[b.id] + (!b.on && !b.ok ? '。' + b.message : ''), tall: true, onClick: b.on || !b.ok ? undefined : function () {
        confirmSheet('派閥を' + b.name + 'にする', W.DOM_BANNER_TEXT[b.id] + '。変えたあと、現実7日は変えられません。', b.name + 'にする', function () { domDo('domain_banner', { banner: b.id }, function () { return '派閥を' + b.name + 'にした'; }).then(function (r) { if (r) domLoadMap(v.continent); }); });
      } }); });
      if (v.exposed) note(box, '魔王軍だと知られています。ギルドの領主は、隣でなくても攻めてきます。').classList.add('warn');
    }
    if (v.log.length) { sec(box, 'この大陸の動き'); var g3 = grp(box); v.log.forEach(function (x) { textRow(g3, x.when, x.text); }); }
    infoBox(box, '領地の決まり', W.DOM_NOTES);
  }
  function renderDomain(box, id) {
    var c = s3c(), v = c.dom && c.dom.id === id ? W.domainDetailView(c.dom, Date.now()) : null;
    if (!v) { s3cMissing(box, 'dom', 'domain_detail', '領地を読む', 'domain', { id: id }); return; }
    if (c.domErr) note(box, c.domErr).classList.add('warn');
    var head = el('div', 'tower-head dom-head'), hp = el('div', 'dom-hpic');
    hp.appendChild(domIc(v.art, 'huge')); if (v.side && v.side[1]) hp.appendChild(domIc(v.side[1], 'hflag')); head.appendChild(hp);
    head.appendChild(el('p', 'mut', W.CONTINENT_NAMES[v.continent] + '・' + v.sizeText)); head.appendChild(el('p', 'rank-title', v.name)); head.appendChild(el('p', null, '領主 ' + v.ownerText));
    box.appendChild(head);
    var info = infoBox(box, '情勢 ' + v.stage + '（' + v.mood + '）', [v.lord && v.lord.driftText, v.traitText, v.fortText, v.neighborText, v.protectText]);
    info.insertBefore(meterEl(v.mood / 100, 'wmap-goal'), info.children[1] || null);
    if (v.war) note(box, v.war).classList.add('warn');
    var L = v.lord;
    if (!L) {
      sec(box, '発展'); var gd = grp(box); v.dev.forEach(function (d) { row(gd, { label: d.name, value: d.level + ' / ' + d.max + '段' }); });
      sec(box, '領主になる'); var p = padBox(box, 'stack');
      if (v.vacant) domWay(p, '任命を受ける（功績' + v.claim.merit + '・無料）', v.claim, function () { confirmSheet(v.name + 'の領主になる', '任命は一生に1回です。', '任命を受ける', function () { domDo('domain_claim', { id: v.id }, function () { return v.name + 'の領主になった'; }); }); });
      if (v.vacant || v.npc) domWay(p, '銀貨' + W.fmtInt(v.buy.price) + 'で買う', v.buy, function () { confirmSheet(v.name + 'を買う', '銀貨' + W.fmtInt(v.buy.price) + 'を払って領主になります。', '買う', function () { domDo('domain_buy', { id: v.id }, function () { return v.name + 'の領主になった'; }); }); });
      if (!v.vacant) domWay(p, '宣戦する（銀貨' + W.fmtInt(v.declare.fee) + 'から）', v.declare, function () { c.dwar = { n: 0, rank: 1 }; go('domainWar', v.id); });
    } else {
      sec(box, '蔵'); var pg = padBox(box); pg.appendChild(el('p', null, L.cofferText)); pg.appendChild(el('p', 'mut', L.incomeText));
      amountForm(pg, 'dom-amount', '銀貨の額', '蔵に入れる銀貨の額', '蔵に入れる', function (t) { var a = W.domainAmount(t, moneyNow()); if (!a.ok) { toast(a.error, 'error'); return; } domDo('domain_money', { id: v.id, amount: a.amount }, function () { return '銀貨' + W.fmtInt(a.amount) + 'を蔵に入れた'; }); });
      if (L.coffer >= 1) { var pt = padBox(box); pt.appendChild(btn('蔵の銀貨を全部受け取る', function () { domDo('domain_money', { id: v.id, amount: -L.coffer }, function () { return '銀貨' + W.fmtInt(L.coffer) + 'を受け取った'; }); })); }
      sec(box, '情勢'); box.appendChild(segEl('dom-tax', L.tax, function (k) { domDo('domain_policy', { id: v.id, tax: k }, function () { return '税を変えた'; }); }));
      note(box, '税を重くすると上がりは増えますが、情勢が下がります。');
      var g1 = grp(box);
      row(g1, { label: '見回り', sub: '情勢が上がりやすくなる。1年に銀貨' + W.fmtInt(L.patrolCost), tall: true, value: L.patrol ? 'している' : 'していない', onClick: function () { domDo('domain_policy', { id: v.id, patrol: !L.patrol }, function () { return L.patrol ? '見回りをやめた' : '見回りを始めた'; }); } });
      row(g1, { label: '祭りを開く', sub: '情勢 +' + L.festival.mood + '・銀貨' + W.fmtInt(L.festival.cost) + '・ゲーム3年に1回', tall: true, value: !L.festival.ready ? '今年は休み' : '', onClick: L.festival.ready && L.coffer >= L.festival.cost ? function () { domDo('domain_festival', { id: v.id }, function () { return '祭りを開いた'; }); } : undefined });
      sec(box, '改革'); if (L.jobText) note(box, L.jobText);
      var g2 = grp(box); L.reforms.forEach(function (x) { row(g2, { label: x.label, sub: W.DOM_REFORM_TEXT[x.key] + '。' + x.sub, tall: true, onClick: x.can ? function () { confirmSheet(x.name + 'の改革', x.sub + 'かかります。改革は一度に1つです。', '始める', function () { domDo('domain_reform', { id: v.id, key: x.key }, function () { return x.name + 'の改革を始めた'; }); }); } : undefined }); });
      sec(box, '軍事'); var g3 = grp(box); L.army.forEach(function (x) { row(g3, { label: x.label, sub: x.sub, tall: true, onClick: x.can ? function () { var q = { id: v.id }; q[x.id] = x.to; domDo('domain_army', q, function () { return '備えを固めた'; }); } : undefined }); });
      note(box, '改革・軍事・祭りの銀貨は、領地の蔵から払います。');
      var pz = padBox(box, 'top-gap'); pz.appendChild(btn('領地を手放す', function () { confirmSheet(v.name + 'を手放す', '蔵の銀貨は受け取れますが、領地は戻りません。', '手放す', function () { s3cDo('domain_giveup', { id: v.id }, 'domain', function () { return v.name + 'を手放した'; }).then(function (r) { if (r) { s3c().dom = null; s3c().dmapStale = true; goBack(); } }); }); }));
    }
    if (v.log.length) { sec(box, '記録'); var gl = grp(box); v.log.forEach(function (x) { textRow(gl, x.when, x.text); }); }
  }
  function domWay(p, label, st, run) { var b = btn(label, run, st.ok ? 'pri' : ''); if (!st.ok) b.disabled = true; p.appendChild(b); if (!st.ok && st.message) p.appendChild(el('p', 'mut', st.message.replace(/。$/, ''))); }
  function domPreview(id) { var c = s3c(), w = c.dwar || (c.dwar = { n: 0, rank: 1 }); return s3cLoad('domain_declare', { id: id, preview: true, mercs: w.n, mercRank: w.rank }, 'dpv', 'domain'); }
  function renderDomainWar(box, id) {
    var c = s3c(), d = c.dom && c.dom.id === id ? c.dom : null, pv = c.dpv && c.dpv.id === id ? W.domainPreviewView(c.dpv) : null, w = c.dwar || (c.dwar = { n: 0, rank: 1 });
    if (!d) { s3cMissing(box, 'dom', 'domain_detail', '領地を読む', 'domain', { id: id }); return; }
    if (c.dpvErr) note(box, c.dpvErr).classList.add('warn');
    if (pv) { var h = el('div', 'tower-head'); h.appendChild(el('p', 'mut', d.name + 'の決戦')); h.appendChild(el('p', 'tower-floor' + (pv.risky ? ' bad' : ''), '勝つ見込み ' + pv.chance)); h.appendChild(el('p', 'mut', '今の備えのまま戦ったとき')); box.appendChild(h); infoBox(box, null, [pv.mineText, pv.foeText, pv.costText, pv.whenText]); }
    sec(box, '兵を雇う');
    var nums = []; for (var i = 0; i <= d.declare.mercMax; i++) nums.push({ id: i, label: i ? i + '隊' : '雇わない', on: w.n === i });
    box.appendChild(segEl('dom-mercn', nums, function (n) { w.n = n; domPreview(id); }));
    if (w.n) { var rs = []; for (var k = 1; k <= d.declare.mercRankMax; k++) rs.push({ id: k, label: '強さ' + k, on: w.rank === k }); box.appendChild(segEl('dom-mercr', rs, function (n) { w.rank = n; domPreview(id); })); note(box, '1隊 銀貨' + W.fmtInt(d.declare.mercCosts[w.rank - 1]) + '。今回の決戦だけ加わります。'); }
    var p = padBox(box, 'stack top-gap'), b = btn('宣戦する', function () {
      confirmSheet(d.name + 'に宣戦する', (pv ? pv.costText + '。' : '') + '24時間後に決戦です。取り消せません。', '宣戦する', function () { domDo('domain_declare', { id: id, mercs: w.n, mercRank: w.rank }, function (r) { return r.exposed ? '宣戦した。魔王軍だと知られた' : '宣戦した'; }).then(function (r) { if (r) { c.dpv = null; goBack(); } }); });
    }, 'pri');
    b.disabled = state.acting || !pv; p.appendChild(b);
    note(box, '準備の間に、相手も備えを固めることがあります。負けても死にません。');
  }
  /* ===== 12-24 首都と領地 ここまで ===== */
  function renderTotalWar(box, gid) {
    var c = s3c(), pv = W.totalWarPreviewView(c.twPv);
    if (!gid) { note(box, '戦争の様子からギルドを選んでください。'); return; }
    if (!pv) { s3cMissing(box, 'twPv', 'total_war_challenge', '見込みを読む', 'war', { guildId: gid, preview: true }); lastFight(box, 'lastWar', '前回の総力戦'); return; }
    if (c.twPvErr) note(box, c.twPvErr).classList.add('warn');
    chanceHead(box, pv.guildName + 'の守る' + pv.lineup.length + '人', pv);
    if (pv.warning) note(box, pv.warning).className = 'note warn s3c-exposed';
    var g = grp(box);
    pv.lineup.forEach(function (x) { row(g, { label: x.order + '番目 ' + x.label, value: x.kindText + '・' + x.powerText }); });
    infoBox(box, null, [pv.multText, '挑むと正体が知られ、すべてのギルドの敵になります', '負けると必ず死にます']);
    var p = padBox(box, 'stack top-gap');
    var b = btn('総力戦を挑む', function () {
      openSheet({ title: pv.guildName + 'に総力戦を挑む', text: W.totalWarConfirmText(pv), note: '取り消せません。',
        options: [{ label: '挑む', primary: true, run: function () {
          s3cDo('total_war_challenge', { guildId: gid }, 'war', function (r) { var w = r.war || {}; return w.won ? (w.guildName || 'ギルド') + 'を勝ち抜いた' : '総力戦で止められた'; },
            function (r) { var cc = s3c(); cc.lastWar = W.totalWarResultCard(r.war); cc.twPv = null; cc.ws = null; });
        } }] });
    }, 'pri');
    b.disabled = state.acting;
    p.appendChild(b);
    lastFight(box, 'lastWar', '前回の総力戦');
  }

  /* ---- 闘技大会・大会の結果 ---- */
  function tnReload() { if (onPage('tournament')) s3cLoad('tournament_status', {}, 'tn', 'tourn'); }
  function tnSet(params, okText) {
    s3cDo('tournament_settings', params, 'tourn', function () { return okText; }).then(function (r) { if (r) tnReload(); });
  }
  function renderTournament(box) {
    var o = state.open, c = s3c(), v = W.tournView(c.tn, o, E, Date.now());
    if (!v) { s3cMissing(box, 'tn', 'tournament_status', '闘技大会を読む', 'tourn'); return; }
    if (c.tnErr) note(box, c.tnErr).classList.add('warn');
    sec(box, '次の大会');
    var g = grp(box);
    v.nextLines.forEach(function (x) { row(g, { label: x.label, sub: x.value, tall: true }); });
    sec(box, '出る設定');
    var gs = grp(box);
    checkRow(gs, '大会に出る', v.entered, state.acting, function (on) { tnSet({ enter: on }, on ? '大会に出ます' : '大会に出ません'); });
    note(box, '大会の作戦：' + v.strategyText);
    box.appendChild(segButtons('tourn-style-seg', [{ id: null, name: '決闘の作戦' }].concat(W.STRATEGY_STYLES), function (x) { return x.id === v.strategyStyle; }, function (x) {
      if (x.id === v.strategyStyle || state.acting) return;
      tnSet(W.tournSettingsParams(undefined, x.id), x.id ? '大会の作戦を「' + x.name + '」にしました' : '大会は決闘の作戦で戦います');
    }));
    sec(box, '王者と称号');
    var gc = grp(box);
    v.championLines.forEach(function (t) { row(gc, { label: t }); });
    v.titleLines.forEach(function (t) { row(gc, { label: 'あなたの称号', value: t }); });
    [['continental', v.lastContinental], ['world', v.lastWorld]].forEach(function (pair) {
      var last = pair[1];
      if (!last) return;
      sec(box, last.title);
      var gl = grp(box);
      last.rows.forEach(function (x) { row(gl, { label: x.label, value: x.value }); });
      row(gl, { label: '結果をくわしく見る', onClick: function () { go('tournamentResults', pair[0]); } });
    });
    if (!v.lastContinental) { var g0 = grp(box, 'gap'); row(g0, { label: '大陸大会の結果を見る', onClick: function () { go('tournamentResults', 'continental'); } }); }
    if (v.prizeLines.length) infoBox(box, '賞金', v.prizeLines);
    infoBox(box, '闘技大会の決まり', v.notes);
  }
  function trLoad(kind) {
    var c = s3c(), p = { kind: kind === 'world' ? 'world' : 'continental' };
    if (c.trNum) p.number = c.trNum;
    c.tr = null;
    return s3cLoad('tournament_results', p, 'tr', 'tourn');
  }
  function renderTournamentResults(box, kind) {
    var c = s3c(), v = W.tournResultsView(c.tr, E);
    var nav = function () {
      var p = padBox(box, 'top-gap');
      var cur = v ? v.number : c.trNum;
      var pb = miniBtn('‹ 前の回', function () { c.trNum = cur - 1; trLoad(kind); });
      pb.disabled = state.acting || !(cur > 1);
      var nb = miniBtn('次の回 ›', function () { c.trNum = cur + 1; trLoad(kind); });
      nb.disabled = state.acting || !cur;
      p.appendChild(btns([pb, nb]));
    };
    if (!v) {
      if (c.trErr) note(box, c.trErr).classList.add('warn');
      if (c.trNum) nav();
      var g0 = grp(box, 'gap');
      row(g0, { label: state.acting ? '読み込み中…' : (c.trNum ? 'いちばん新しい回を見る' : '結果を読む'), disabled: state.acting, onClick: function () { c.trNum = null; trLoad(kind); } });
      return;
    }
    var info = infoBox(box, v.title, [v.when, v.entrantsText, v.championText, v.poolText], 'school-now');
    info.classList.add('tr-head');
    nav();
    sec(box, '順位');
    var gs = grp(box);
    v.standings.forEach(function (x) { row(gs, { label: x.label, value: x.value }); });
    if (v.payouts.length) {
      sec(box, '賞金と功績');
      var gp = grp(box);
      v.payouts.forEach(function (x) { row(gp, { label: x.label, value: x.value }); });
    }
    sec(box, '組み合わせ');
    v.rounds.forEach(function (rd) {
      var card = cardEl(box, rd.no + '回戦', null, 'tr-round');
      rd.matches.forEach(function (m) {
        var line = el('p', 'tr-match');
        line.appendChild(el('span', null, m.text));
        if (m.winner) line.appendChild(el('span', 'tr-win', '勝ち ' + m.winner));
        card.appendChild(line);
      });
    });
  }
  /* ---------- 段階③ まとまり③④ ここまで ---------- */
  /* ===== 12-24 段階④（称号・アルバム・年代記・ランキング）ここから =====
   * 称号・アルバム・ランキングは軽い操作（title_list・title_equip・album_get・album_visibility・ranking_get。返事に今の中身はない）なので api() で呼び、
   * result を state.c.s4 にしまう。年代記（chronicle_list）は段階③の重い操作のまま（renderChronicle）。値はすべてサーバーの返事。
   * 古いサーバー（重い返事に stage4 がない）には、行を出さない（W.s4.hasStage4）。not_available は段階③と同じく画面のボタンを消す。
   */
  var S4 = W.s4 || null;
  function s4c() { if (!state.c.s4) state.c.s4 = {}; return state.c.s4; }
  function s4On() { return !!S4 && S4.hasStage4(state.open); }
  function s4Err(area, e) { s3NotAvail(e); return e instanceof ApiErr ? S4.errorMessage(area, e.code, e.message, e.status) : errText(e); }
  // 読む（同じ key を読んでいる間は2回呼ばない）。pick(result, 前の値) で入れ方を変える
  function s4Load(action, params, key, area, pick) {
    var c = s4c(), cc = state.c;
    if (c[key + 'Loading']) return Promise.resolve(null);
    c[key + 'Loading'] = true; c[key + 'Err'] = null;
    return api(action, params || {}).then(function (r) { if (cc === state.c) c[key] = pick ? pick(r.result, c[key]) : r.result; return r; },
      function (e) { if (cc === state.c) c[key + 'Err'] = s4Err(area, e); return null; })
      .then(function (r) { c[key + 'Loading'] = false; render(); return r; });
  }
  // 変える（付け替え・公開）。同時に2つは動かさない
  function s4Do(action, params, area, done) {
    if (state.acting) return Promise.resolve(null);
    state.acting = true;
    render();
    return api(action, params || {}).then(function (r) { if (done) done(r.result || {}); return r; }, function (e) { toast(s4Err(area, e), 'error'); return null; })
      .then(function (r) { state.acting = false; render(); return r; });
  }
  function s4Missing(box, key, label, run) {
    var c = s4c();
    if (c[key + 'Err']) note(box, c[key + 'Err']).classList.add('warn');
    var g = grp(box, 'gap');
    row(g, { label: c[key + 'Loading'] ? '読み込み中…' : label, disabled: !!c[key + 'Loading'], onClick: run });
  }
  function s4Enter(page) {
    if (!S4 || S4.PAGE_IDS.indexOf(page) < 0) return;
    var c = s4c(), arg = curArg(), o = state.open;
    if (page === 'titles') s4Load('title_list', {}, 'titles', 'title');
    if (page === 'titleInfo' && !c.titles) s4Load('title_list', {}, 'titles', 'title');
    if (page === 'album') {
      s4Load('album_get', {}, 'albumMe', 'album');
      var b = S4.brief(o);
      if (b && b.lineageId) s4Load('album_get', { lineageId: b.lineageId }, 'albumLin', 'album');
    }
    if (page === 'albumLife' && arg === 'me' && !c.albumMe) s4Load('album_get', {}, 'albumMe', 'album');
    if (page === 'albumView') {
      var m = /^(p|npc):(.+)$/.exec(String(arg || ''));
      c.albumOther = null; c.albumOtherErr = null; c.albumOtherKey = arg;
      if (m) s4Load('album_get', m[1] === 'p' ? { display: m[2] } : { npcId: m[2] }, 'albumOther', 'album');
    }
    if (page === 'firsts' && !s3c().chronFirsts) s3Load('chronicle_list', { includeOpen: true }, 'chronF', function (res) { if (res && Array.isArray(res.firsts)) s3c().chronFirsts = res.firsts; return res; });
    if (page === 'rankingBoard') {
      if (!c.rk || c.rk.cat !== arg) c.rk = { cat: S4.rankCategory(arg) ? arg : 'merit', scope: 'all', periodId: null };
      c.rank = null;
      rkLoad();
    }
  }
  // 順位表を読む（部門・範囲・期間を続けて変えても、最後に頼んだものだけを入れる）
  function rkLoad() {
    var c = s4c(), rk = c.rk, cc = state.c, seq = (c.rankSeq = (c.rankSeq || 0) + 1);
    c.rankLoading = true; c.rankErr = null;
    return api('ranking_get', S4.rankingParams(rk.cat, rk.scope, rk.periodId)).then(function (r) { if (cc === state.c && seq === c.rankSeq) c.rank = r.result; },
      function (e) { if (cc === state.c && seq === c.rankSeq) c.rankErr = s4Err('ranking', e); })
      .then(function () { if (seq === c.rankSeq) c.rankLoading = false; render(); });
  }
  function s4RankTitle(cur) {
    if (!S4 || !cur || cur.page !== 'rankingBoard') return null;
    var cat = S4.rankCategory(cur.arg), rk = state.c && state.c.s4 ? state.c.s4.rk : null;
    return cat ? cat.name + '・' + S4.rankScopeName(cat.id, rk && rk.cat === cat.id ? rk.scope : 'all', E) : null;
  }
  function s4AlbumName(cur) {
    if (!S4 || !cur || (cur.page !== 'albumLife' && cur.page !== 'albumView')) return null;
    var s = albumSrc(cur.arg);
    return s && s.visible !== false && s.life && s.life.name ? s.life.name + 'のアルバム' : null;
  }
  function segEl(cls, list, onPick) {
    var seg = el('div', 'pick-seg ' + cls);
    list.forEach(function (x) {
      var b = el('button', 'pick-segb' + (x.on ? ' on' : ''), x.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', x.on ? 'true' : 'false');
      b.addEventListener('click', function () { onPick(x.id); });
      seg.appendChild(b);
    });
    return seg;
  }

  /* ---- 称号 ---- */
  function renderTitles(box) {
    var c = s4c(), v = S4.titlesView(c.titles, state.open);
    if (!v) { s4Missing(box, 'titles', '称号を読む', function () { s4Load('title_list', {}, 'titles', 'title'); }); return; }
    if (c.titlesErr) note(box, c.titlesErr).classList.add('warn');
    var now = infoBox(box, '今つけている称号', [v.equipped ? v.equipped.name : 'つけていない', v.effectsText ? '効果：' + v.effectsText : null], 'title-now');
    now.appendChild(el('p', 'title-sample', v.sample));
    if (v.empty) note(box, v.emptyText);
    v.groups.forEach(function (gr) {
      sec(box, gr.head);
      var g = grp(box);
      gr.rows.forEach(function (t) {
        row(g, { label: t.name, sub: t.sub || (t.blockedText ? '今は付けられない' : null), tall: !!(t.sub || t.blockedText), pill: t.equipped ? 'つけている' : null,
          cls: 'title-li title-' + gr.kind + (t.blocked ? ' blocked' : ''), onClick: function () { go('titleInfo', t.id); } });
      });
    });
    if (v.locked.length) {
      sec(box, 'まだの称号');
      var gl = grp(box), open = !!c.lockedOpen;
      var tg = row(gl, { label: (open ? 'たたむ' : 'ひらく') + '（' + v.locked.length + '個）', chevron: false, onClick: function () { c.lockedOpen = !open; renderScroll(); } });
      tg.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) v.locked.forEach(function (t) {
        row(gl, { label: t.name, sub: [t.categoryName, t.rarityName, t.effText].filter(Boolean).join('・') || null, tall: true, cls: 'title-locked' + (t.secret ? ' secret' : ''),
          onClick: function () { openSheet({ title: t.name, text: '条件：' + (t.cond || '？？？'), options: [], note: t.effText ? '付けている間：' + t.effText : '' }); } });
      });
    }
    infoBox(box, '称号の決まり', v.notes);
  }
  function renderTitleInfo(box, id) {
    var c = s4c(), v = S4.titleInfoView(c.titles, id, state.open);
    if (!v) {
      if (c.titlesErr) note(box, c.titlesErr).classList.add('warn');
      note(box, c.titlesLoading || !c.titles ? '読み込み中…' : 'その称号は見つかりません');
      return;
    }
    var card = infoBox(box, v.name, v.lines, 'title-card title-' + v.kind + (v.equipped ? ' mine' : ''));
    card.appendChild(el('p', 'title-sample', v.sample));
    if (v.blockedText) note(box, v.blockedText).classList.add('warn');
    var p = padBox(box, 'stack');
    var b = btn(v.buttonLabel, function () {
      s4Do('title_equip', v.params, 'title', function (r) {
        var a = S4.applyTitleEquip(c.titles, state.open && state.open.stage4, r);
        c.titles = a.res;
        if (state.open && a.brief) state.open.stage4 = a.brief;
        toast(S4.titleEquipDoneText(r, v.equipped));
      });
    }, v.equipped ? null : 'pri');
    b.disabled = state.acting || !v.canPress;
    p.appendChild(b);
  }

  /* ---- アルバム ---- */
  function myDisplay() { return state.open && state.open.player ? state.open.player.display : ''; }
  function albumSrc(arg) {
    var c = s4c();
    if (arg === 'me') return c.albumMe || null;
    var m = /^lin:(\d+)$/.exec(String(arg || ''));
    if (m) {
      var x = c.albumLin && Array.isArray(c.albumLin.lives) ? c.albumLin.lives[Number(m[1])] : null;
      return x ? { visible: true, life: x.life, ownerDisplay: x.ownerDisplay, ownerKind: x.ownerKind, entries: x.entries } : null;
    }
    return c.albumOtherKey === arg ? c.albumOther : null;
  }
  function albumErrKey(arg) { return arg === 'me' ? 'albumMe' : (/^lin:/.test(String(arg || '')) ? 'albumLin' : 'albumOther'); }
  function renderAlbum(box) {
    var c = s4c(), o = state.open, me = myDisplay();
    sec(box, '今の人生');
    if (c.albumMeErr) note(box, c.albumMeErr).classList.add('warn');
    var g = grp(box), mv = S4.albumLifeView(c.albumMe, o.calendar, me);
    if (!mv) row(g, { label: c.albumMeLoading ? '読み込み中…' : 'アルバムを読む', disabled: !!c.albumMeLoading, onClick: function () { s4Load('album_get', {}, 'albumMe', 'album'); } });
    else row(g, { label: mv.visible ? mv.name : (o.character ? o.character.name : '今の人生'), tall: true,
      sub: mv.visible ? [mv.lifeText, mv.items.length + '件', mv.visName].filter(Boolean).join('・') : mv.emptyText, onClick: function () { go('albumLife', 'me'); } });
    var b = S4.brief(o), lid = b ? b.lineageId : null;
    if (lid) {
      sec(box, '家系' + (o.character && o.character.familyName ? '（' + o.character.familyName + '家）' : ''));
      if (c.albumLinErr) note(box, c.albumLinErr).classList.add('warn');
      var lv = S4.albumLineageView(c.albumLin, me), g2 = grp(box);
      if (!lv) row(g2, { label: c.albumLinLoading ? '読み込み中…' : '家系のアルバムを読む', disabled: !!c.albumLinLoading, onClick: function () { s4Load('album_get', { lineageId: lid }, 'albumLin', 'album'); } });
      else {
        if (!lv.lives.length) row(g2, { label: lv.emptyText });
        lv.lives.forEach(function (x) { row(g2, { label: x.gen + '代目 ' + x.name, sub: x.sub, tall: true, cls: x.mine ? 'mine' : null, onClick: function () { go('albumLife', 'lin:' + x.idx); } }); });
        if (lv.hiddenText) note(box, lv.hiddenText);
      }
    } else note(box, '家系は、孤児や転生した人が結婚して家名を決めてから数えます。');
    infoBox(box, 'アルバムの決まり', S4.ALBUM_NOTES);
  }
  function renderAlbumLife(box, arg) {
    var c = s4c(), o = state.open, key = albumErrKey(arg), v = S4.albumLifeView(albumSrc(arg), o.calendar, myDisplay());
    if (c[key + 'Err']) note(box, c[key + 'Err']).classList.add('warn');
    if (!v) {
      if (c[key + 'Loading']) note(box, '読み込み中…');
      else if (arg === 'me') s4Missing(box, 'albumMe', 'アルバムを読む', function () { s4Load('album_get', {}, 'albumMe', 'album'); });
      else note(box, 'このアルバムは読めませんでした。');
      return;
    }
    if (!v.visible) { note(box, v.emptyText); return; }
    var cover = el('div', 'alb-cover');
    cover.appendChild(el('p', 'alb-name', v.name));
    cover.appendChild(el('p', 'mut', [v.lifeText, v.owner, v.mine ? v.visName : null].filter(Boolean).join('・')));
    box.appendChild(cover);
    if (!v.items.length) note(box, v.emptyText);
    var g = grp(box, 'gap alb-list');
    v.items.forEach(function (it) {
      var tr = textRow(g, it.when + (it.label ? '　' + it.label : ''), it.text);
      tr.classList.add(it.big ? 'alb-big' : 'alb-small');
      if (it.kind) tr.classList.add('alb-' + it.kind);
      if (it.vis) visEventRow(tr, it.vis, it.big ? 'good' : null);
    });
    if (v.droppedText) note(box, v.droppedText);
    if (v.mine && (arg === 'me' || /^lin:/.test(String(arg)))) albumVisForm(box, v, arg);
  }
  function setLocalVis(charId, vis) {
    var c = s4c();
    if (c.albumMe && c.albumMe.life && c.albumMe.life.charId === charId) c.albumMe.life.visibility = vis;
    if (c.albumLin && Array.isArray(c.albumLin.lives)) c.albumLin.lives.forEach(function (x) { if (x && x.life && x.life.charId === charId) x.life.visibility = vis; });
  }
  function albumVisForm(box, v, arg) {
    var c = s4c(), draft = c.visDraft && c.visDraft.arg === arg ? c.visDraft.v : v.visibility;
    sec(box, '公開の設定');
    box.appendChild(segEl('alb-vis-seg', S4.ALBUM_VIS.map(function (x) { return { id: x.id, label: x.label, on: x.id === draft }; }), function (id) { c.visDraft = { arg: arg, v: id }; renderScroll(); }));
    var lab = (S4.ALBUM_VIS.filter(function (x) { return x.id === draft; })[0] || {}).label || '';
    var p = padBox(box, 'stack');
    var b = btn(draft === v.visibility ? '今は「' + v.visName + '」です' : '「' + lab + '」にする', function () {
      var params = S4.albumVisParams(v.charId, draft, v.lifeNumber);
      if (!params) return;
      s4Do('album_visibility', params, 'album', function (r) { setLocalVis(r.charId || v.charId, r.visibility || draft); c.visDraft = null; toast(S4.albumVisDoneText(r)); });
    }, 'pri');
    b.disabled = state.acting || draft === v.visibility;
    p.appendChild(b);
    note(box, '公開：だれでも見られます。フレンドだけ：フレンドの人だけ。非公開：自分だけ。');
  }

  /* ---- 年代記（段階④：一番乗り・ランキングの行、時刻の順で前を読む） ---- */
  function chronOlder() {
    var c = s3c(), tie = !!c.chronTie;
    var params = S4 ? S4.chroniclePageParams(c.chron, tie) : { before: c.chron && c.chron.length ? c.chron[c.chron.length - 1].n : null };
    return s3Load('chronicle_list', params, 'chron', function (res, prev) {
      if (!S4) { var add0 = res && Array.isArray(res.entries) ? res.entries : [], m0 = W.mergeChronicle(prev, add0); if (m0.length === (prev || []).length) s3c().chronDone = true; return m0; }
      var a = S4.chronicleAfterPage(prev, res, tie), cc = s3c();
      if (res && Array.isArray(res.firsts)) cc.chronFirsts = res.firsts;
      if (S4.isChronicle4(res)) cc.chron4 = true;
      cc.chronTie = a.retryTie;
      if (a.done) cc.chronDone = true;
      return a.list;
    }).then(function () { var cc = s3c(); if (cc.chronTie && !cc.chronDone && onPage('chronicle')) return chronOlder(); });
  }
  function renderChronicle4(box, c) {
    var v = S4.chronicle4View(c.chron, state.open.calendar, c.chronFilter || 'all', E);
    box.appendChild(segEl('chron-seg', v.filters, function (id) { c.chronFilter = id; renderScroll(); }));
    if (c.chronFirsts) { var gF = grp(box, 'gap'); var fv = S4.firstsView(c.chronFirsts, state.open.calendar); row(gF, { label: '一番乗りの一覧', value: fv ? fv.takenText.replace('記録された一番乗り ', '') : '', onClick: function () { go('firsts'); } }); }
    if (!v.items.length) note(box, v.emptyText);
    var g = grp(box, 'gap chron-list');
    v.items.forEach(function (it) {
      var tr = textRow(g, it.when, it.text);
      if (it.cls) tr.classList.add(it.cls);
      if (it.mine) { tr.classList.add('chron-mine'); tr.appendChild(el('span', 'mut chron-mine-l', it.mineText)); }
      if (it.kind === 'first') visThumb(tr, ['evc:growth'], 'vis-ev-pic', true, 0.5, true);
    });
  }
  function renderFirsts(box) {
    var c = s3c(), v = S4 ? S4.firstsView(c.chronFirsts, state.open.calendar) : null;
    if (!v) { if (c.chronFErr) note(box, c.chronFErr).classList.add('warn'); else note(box, state.acting ? '読み込み中…' : '一番乗りの一覧は、年代記を開くと読めます。'); return; }
    var head = el('div', 'tower-head');
    head.appendChild(el('p', 'mut', '世界でただ1人'));
    head.appendChild(el('p', 'tower-floor', v.takenText));
    box.appendChild(head);
    if (!v.rows.length) note(box, v.emptyText);
    var g = grp(box, 'gap firsts-list');
    v.rows.forEach(function (r) { row(g, { label: r.name, sub: [r.kindName, r.when].filter(Boolean).join('・') || null, tall: true, value: r.holderText, valueCls: r.taken ? (r.hidden ? 'mut' : null) : 'mut', cls: 'first-li' + (r.taken ? ' taken' : '') }); });
    if (!v.openListed) note(box, 'まだだれも届いていない一番乗りは、今はこの一覧に出ません。');
    infoBox(box, '一番乗りの決まり', v.notes);
  }

  /* ---- ランキング ---- */
  function renderRankings(box) {
    var nowP = S4.periodIdOf(Date.now());
    var head = el('div', 'tower-head rank-head');
    head.appendChild(el('p', 'mut', nowP < 0 ? '最初の集計' : '今の期間の締め'));
    head.appendChild(el('p', 'tower-floor', W.dateTimeText(S4.periodEndMs(Math.max(0, nowP)), 540)));
    box.appendChild(head);
    sec(box, '部門');
    var g = grp(box);
    S4.RANK_CATEGORIES.forEach(function (cat) { row(g, { label: cat.name, sub: cat.unit, tall: true, cls: 'rank-cat', onClick: function () { go('rankingBoard', cat.id); } }); });
    infoBox(box, 'ランキングの決まり', W.s4.rankingView({ category: 'merit', rows: [] }, E, Date.now(), '').notes);
  }
  function renderRankingBoard(box, cat) {
    var c = s4c(), rk = c.rk || { cat: cat, scope: 'all', periodId: null };
    var scopes = S4.rankScopes(rk.cat, E);
    if (scopes.length > 1) {
      var pick = function (id) { rk.scope = id; c.rank = null; rkLoad(); renderScroll(); };
      [['all', 'continent'], ['race']].forEach(function (gps, i) {
        var list = scopes.filter(function (s) { return gps.indexOf(s.group) >= 0; }).map(function (s) { return { id: s.id, label: s.label, on: s.id === rk.scope }; });
        box.appendChild(segEl('rank-seg ' + (i ? 'rank-seg-race' : 'rank-seg-all'), list, pick));
      });
    }
    if (c.rankErr) note(box, c.rankErr).classList.add('warn');
    var v = S4.rankingView(c.rank, E, Date.now(), myDisplay(), rk.scope);
    if (!v) { if (!c.rankErr) note(box, '読み込み中…'); else s4Missing(box, 'rank', 'もう一度読む', rkLoad); return; }
    var head = el('div', 'tower-head rank-head');
    head.appendChild(el('p', 'mut', v.closedText || '集計'));
    head.appendChild(el('p', 'rank-title', v.title));
    if (v.nextText) head.appendChild(el('p', 'mut', v.nextText));
    box.appendChild(head);
    var nav = el('div', 'school-act rank-nav');
    var bp = miniBtn('‹ 前の期', function () { rk.periodId = v.prev; c.rank = null; rkLoad(); renderScroll(); });
    bp.disabled = v.prev === null || !!c.rankLoading;
    var bn = miniBtn('次の期 ›', function () { rk.periodId = v.next; c.rank = null; rkLoad(); renderScroll(); });
    bn.disabled = v.next === null || !!c.rankLoading;
    nav.appendChild(bp); nav.appendChild(bn);
    if (rk.periodId !== null) nav.appendChild(miniBtn('いちばん新しい期', function () { rk.periodId = null; c.rank = null; rkLoad(); renderScroll(); }));
    box.appendChild(nav);
    if (v.empty) note(box, v.emptyText);
    if (v.countText) sec(box, v.countText);
    var g = grp(box, 'rank-list'), personal = !!(S4.rankCategory(v.category) || {}).personal;
    v.rows.forEach(function (r) {
      var link = personal && (r.kind === 'player' || r.npcId) ? function () { go('albumView', r.kind === 'player' ? 'p:' + r.name : 'npc:' + r.npcId); } : null;
      var rr = row(g, { label: r.name, sub: r.titleText, tall: !!r.titleText, value: r.valueText, cls: 'rank-li' + (r.mine ? ' mine' : '') + (r.top ? ' top top' + r.place : '') + (r.kind === 'npc' ? ' npc' : ''),
        onClick: link || undefined, chevron: false });
      rr.insertBefore(el('span', 'rank-place', r.placeText), rr.firstChild);
      if (r.valueFull) rr.title = r.valueFull;
    });
    if (v.meText) note(box, v.meText).classList.add('rank-me');
    note(box, v.unitText + '。' + (personal ? '名前を押すと、その人のアルバム（公開しているとき）を見られます。' : ''));
  }
  /* ===== 12-24 段階④ ここまで ===== */
  var ROOT_RENDER = { home: renderHomeRoot, act: renderActRoot, battle: renderBattleRoot, fam: renderFamRoot, more: renderMoreRoot };
  var PAGE_RENDER = {
    pending: renderPending, offline: renderOffline, abilities: renderAbilities, records: renderRecords,
    train: function (box) { renderActionList(box, 'train', 'train', '行う'); },
    request: function (box) { renderActionList(box, 'request', 'request', '受ける'); },
    tower: renderTower, policy: renderPolicy,
    spouse: renderSpouse, kids: renderKids, board: renderBoard, npcs: renderNpcs, npc: renderNpc, famSettings: renderFamSettings,
    afterDeath: renderAfterDeath, notify: renderNotify, blocks: renderBlocks,
    // 12-20 段階② バッチ1
    hunt: renderHunt, boss: renderBoss, spar: renderSpar, strategy: renderStrategy, starter: renderStarter,
    gear: renderGear, item: renderItem, shop: renderShop,
    // 12-20 段階② バッチ2
    schools: renderSchools, techniques: renderTechniques, masters: renderMasters, evolution: renderEvolution,
    // 12-20 段階② バッチ3
    duel: renderDuel, duelSettings: renderDuelSettings, duelHistory: renderDuelHistory, guilds: renderGuilds,
    // 12-20 段階③ まとまり①
    profs: renderProfs, travel: renderTravel, worldMap: renderWorldMap, worldGoal: renderWorldGoal, chronicle: renderChronicle, guildGov: renderGuildGov, tax: renderTax,
    // 12-23 段階③ まとまり②
    towerWar: renderTowerWar, auctions: renderAuctions, craft: renderCraft, market: renderMarket, marketList: renderMarketList, trades: renderTrades,
    // 12-23 段階③ まとまり③④
    factions: renderFactions, wanted: renderWanted, raid: renderRaid, raidHistory: renderRaidHistory, guards: renderGuards, deals: renderDeals, band: renderBand, seize: renderSeize, war: renderWar,
    totalWar: renderTotalWar, domains: renderDomains, domain: renderDomain, domainWar: renderDomainWar, tournament: renderTournament, tournamentResults: renderTournamentResults,
    // 12-24 段階④
    titles: renderTitles, titleInfo: renderTitleInfo, album: renderAlbum, albumLife: renderAlbumLife, albumView: renderAlbumLife, firsts: renderFirsts,
    rankings: renderRankings, rankingBoard: renderRankingBoard
  };

  /* ---------------- チャット（工程10：サーバー・大陸・フレンド。Supabase Realtime で新しい発言をすぐ受け取る） ----------------
   * - 発言の一覧・送る・通報・フレンドは septinent-api（chat_list / chat_send / chat_report / friend_*）。返事は state.open に入れない。
   * - ブロックは今までの block（キャラを進める操作）なので act() を通す。
   * - Realtime：チャットを開いている間は今の部屋（サーバー・大陸）を受け取る。フレンドの1対1は、ページを開いている間ずっと受け取る
   *   （閉じているあいだに届いたフレンドの発言をボタンの数字で知らせるため）。つながり直したら chat_list で読み直す。
   */
  var CHAT_TABLE = 'septinent_chat_messages';
  var chat = null;
  function freshChat() {
    return { open: false, room: 'server', friendKey: null, friendName: null, cache: {}, more: {}, loading: null, error: null,
      friends: null, friendsLoading: false, blocked: [], blockedLoaded: false, unread: 0, unreadFriends: {}, sending: false, busy: false,
      roomChan: null, roomChanKey: null, friendChan: null, rtNote: null, chanSeq: 0,
      // 12-20 段階② バッチ3：市場の注意書き・待つ秒・最後に送った時刻
      marketNotice: null, marketRate: 30, marketLastMs: null, marketTick: null };
  }
  chat = freshChat();

  function chatChar() { return state.open && state.open.character ? state.open.character : null; }
  function chatS2() { return W.chatStage2(state.open, state.c ? state.c.guildRooms : null); }
  function chatParams() { return W.chatRoomParams(chat.room, chatChar(), chat.room === 'friend' ? chat.friendKey : null, chatS2()); }
  function chatRoomList() { return W.chatRooms(E, chatChar(), chatS2()); }
  // 今の部屋がもうない（ギルドを抜けた）ときはサーバーの部屋へ
  function fixRoom() { if (!chatRoomList().some(function (r) { return r.id === chat.room; })) { chat.room = 'server'; chat.friendKey = null; chat.friendName = null; } }
  function chatErr(e) { return e instanceof ApiErr ? W.chatErrorMessage(e.code, e.message, e.status, chat.room, chat.marketRate) : errText(e); }
  // ギルドの部屋が使えない（抜けた・ほかの所で抜けた）：部屋を閉じてサーバーの部屋へ
  function guildRoomGone(msg) {
    if (state.open) state.open.guild = null;
    if (state.c) { state.c.guildRooms = null; state.c.guildList = null; }
    chat.room = 'server';
    renderChat();
    enterRoom();
    setChatMsg(msg, 'error');
  }
  function marketWait() { return chat.room === 'market' ? W.marketWaitLeft(chat.marketLastMs, Date.now(), chat.marketRate) : 0; }
  function startMarketTick() {
    if (chat.marketTick) return;
    chat.marketTick = setInterval(function () {
      if (!chat.open || marketWait() <= 0) { clearInterval(chat.marketTick); chat.marketTick = null; }
      if (chat.open) renderChatCount();
    }, 1000);
  }
  function chatApi(action, params) { return api(action, params); } // 返事は state.open に入れない（チャットの返事には character がない）
  function setChatMsg(text, kind) { var x = $('chat-msg'); x.textContent = text || ''; x.className = 'msg pad' + (kind ? ' ' + kind : ''); x.hidden = !text; }

  function renderBadge() {
    var t = W.badgeText(chat.unread), b = $('chat-badge');
    b.textContent = t;
    b.hidden = !t;
    $('btn-chat').setAttribute('aria-label', 'チャットを開く' + (t ? '（新しい発言 ' + t + '）' : ''));
  }

  /* ---- Realtime（postgres_changes の INSERT。RLS が効くので、入れる部屋の発言だけ届く） ---- */
  function makeChannel(filter, isFriend) {
    var name = 'spt-chat-' + (isFriend ? 'friend' : 'room') + '-' + (++chat.chanSeq);
    var seen = false;
    var c = sb.channel(name).on('postgres_changes', { event: 'INSERT', schema: 'public', table: CHAT_TABLE, filter: filter }, onChatRow);
    c.subscribe(function (status) {
      if (status === 'SUBSCRIBED') {
        chat.rtNote = null;
        // つながった（つながり直した）ら、そのあいだの発言を読み直す
        var p = chatParams();
        if (chat.open && p && (isFriend ? p.room === 'friend' : p.room !== 'friend')) loadCurrent();
        seen = true;
      } else {
        var t = W.realtimeStatusText(status);
        if (t) chat.rtNote = t;
      }
      if (chat.open) renderChatNote();
    });
    return c;
  }
  function dropChannel(c) { if (c) { try { sb.removeChannel(c); } catch (e) { /* もう閉じている */ } } }
  function syncSubs() {
    var home = W.decideView(state) === 'home' && !!state.session;
    if (home && !chat.friendChan) chat.friendChan = makeChannel('room=eq.friend', true);
    if (!home && chat.friendChan) { dropChannel(chat.friendChan); chat.friendChan = null; }
    var p = chat.open && home ? chatParams() : null;
    var key = p && p.room !== 'friend' ? W.realtimeFilter(p) : null;
    if (key !== chat.roomChanKey) {
      dropChannel(chat.roomChan);
      chat.roomChan = key ? makeChannel(key, false) : null;
      chat.roomChanKey = key;
    }
  }
  function onChatRow(payload) {
    var ch = chatChar();
    var m = W.messageFromRow(payload && payload.new, ch ? [ch.charId] : []);
    if (!m || W.visibleMessages([m], chat.blocked).length === 0) return;
    var key = W.messageCacheKey(m), cur = W.chatCacheKey(chatParams());
    if (chat.cache[key]) chat.cache[key] = W.mergeMessages(chat.cache[key], [m], Date.now());
    var looking = chat.open && cur === key && !$('chat').hidden;
    if (!looking && m.room === 'friend' && !m.mine) {
      if (!chat.open) chat.unread++;
      chat.unreadFriends[m.friend] = (chat.unreadFriends[m.friend] || 0) + 1;
      renderBadge();
    }
    if (chat.open) { if (looking) renderChatBody(true); else renderChatRooms(); if (chat.room === 'friend' && !chat.friendKey) renderChatBody(false); }
  }

  /* ---- 読み込み ---- */
  function loadCurrent() {
    var p = chatParams();
    if (!p) return Promise.resolve();
    var key = W.chatCacheKey(p);
    chat.loading = key;
    if (!chat.cache[key]) renderChatBody(false);
    return chatApi('chat_list', p).then(function (r) {
      chat.cache[key] = W.mergeMessages(chat.cache[key], r.result.messages, Date.now());
      chat.more[key] = !!r.result.hasMore;
      chat.error = null;
      if (p.room === 'market') {
        if (typeof r.result.notice === 'string' && r.result.notice) chat.marketNotice = r.result.notice;
        if (typeof r.result.rateSeconds === 'number' && r.result.rateSeconds > 0) chat.marketRate = r.result.rateSeconds;
      }
    }, function (e) {
      if (e instanceof ApiErr && e.code === 'not_member' && p.room === 'guild') { chat.loading = null; guildRoomGone(chatErr(e)); return; }
      chat.error = chatErr(e);
    }).then(function () {
      if (chat.loading === key) chat.loading = null;
      if (chat.open && W.chatCacheKey(chatParams()) === key) { renderChatBody(true); renderChatNote(); renderChatCount(); }
    });
  }
  function loadOlder() {
    var p = chatParams(), key = W.chatCacheKey(p), list = chat.cache[key] || [];
    if (!p || !list.length) return;
    var body = $('chat-body'), h0 = body.scrollHeight;
    chatApi('chat_list', Object.assign({ before: list[0].atMs }, p)).then(function (r) {
      chat.cache[key] = W.mergeMessages(list, r.result.messages, Date.now(), 1000);
      chat.more[key] = !!r.result.hasMore;
      renderChatBody(false);
      body.scrollTop = body.scrollHeight - h0;
    }, function (e) { setChatMsg(errText(e), 'error'); });
  }
  function loadBlocked() {
    return chatApi('block_list').then(function (r) {
      chat.blocked = r.result.blocked.map(function (b) { return b.display; });
      chat.blockedLoaded = true;
    }, function () { /* 一覧が読めなくても、サーバーの chat_list はブロックした人を除いて返す */ });
  }
  function loadFriends() {
    chat.friendsLoading = true;
    return chatApi('friend_list').then(function (r) { chat.friends = r.result; chat.error = null; }, function (e) { chat.error = errText(e); })
      .then(function () { chat.friendsLoading = false; if (chat.open) renderChat(); });
  }

  /* ---- 開く・閉じる・部屋の切り替え ---- */
  function openChat() {
    chat.open = true;
    chat.unread = 0;
    renderBadge();
    setChatMsg('');
    renderChat();
    $('chat').hidden = false;
    $('btn-chat-close').focus();
    if (!chat.blockedLoaded) loadBlocked().then(function () { if (chat.open) renderChatBody(false); });
    enterRoom();
  }
  function closeChat() {
    chat.open = false;
    $('chat').hidden = true;
    syncSubs();
  }
  function enterRoom() {
    setChatMsg('');
    syncSubs();
    if (chat.room === 'friend' && !chat.friendKey) { loadFriends(); return; }
    if (chat.room === 'friend' && chat.friendKey) { delete chat.unreadFriends[chat.friendKey]; }
    loadCurrent();
  }
  function goRoom(id) {
    chat.room = id;
    chat.friendKey = null; chat.friendName = null;
    renderChat();
    enterRoom();
  }
  function openTalk(f) {
    chat.room = 'friend'; chat.friendKey = f.key; chat.friendName = f.display;
    renderChat();
    enterRoom();
  }

  /* ---- 描く ---- */
  function renderChat() {
    fixRoom();
    renderChatHead();
    renderChatRooms();
    renderChatBody(true);
    renderChatForm();
    renderChatNote();
  }
  function renderChatHead() {
    var talk = chat.room === 'friend' && chat.friendKey;
    var back = $('btn-chat-back');
    back.hidden = !talk;
    $('chat-title').textContent = talk ? chat.friendName : 'チャット';
    var more = $('btn-chat-talk-more');
    more.hidden = !talk;
  }
  function renderChatRooms() {
    var box = $('chat-rooms');
    clear(box);
    var anyFriendUnread = Object.keys(chat.unreadFriends).length > 0;
    chatRoomList().forEach(function (r) {
      var on = chat.room === r.id;
      var b = el('button', 'room' + (on ? ' on' : '') + (r.live ? '' : ' off'), r.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (r.id === 'friend' && anyFriendUnread && !on) b.appendChild(el('span', 'dot', '●'));
      b.addEventListener('click', function () { goRoom(r.id); });
      box.appendChild(b);
    });
  }
  function renderChatNote() {
    var n = $('chat-rt');
    n.textContent = chat.rtNote || '';
    n.hidden = !chat.rtNote;
    // 市場：サーバーの注意書きを部屋の上にいつも出す
    var mk = $('chat-notice');
    if (mk) {
      var show = chat.room === 'market' && !!chat.marketNotice && !!chatParams();
      mk.textContent = show ? chat.marketNotice : '';
      mk.hidden = !show;
    }
  }
  function renderChatForm() {
    var p = chatParams();
    var ch = chatChar();
    var canSend = !!p && !!ch && ch.alive !== false;
    $('chat-form').hidden = !canSend;
    if (canSend) renderChatCount();
  }
  function renderChatCount() {
    var c = W.chatCount($('chat-input').value);
    var x = $('chat-count');
    x.textContent = c.text;
    x.className = 'chat-count' + (c.over ? ' over' : '');
    var wait = marketWait(), sb2 = $('btn-chat-send');
    sb2.textContent = wait > 0 ? 'あと' + wait + '秒' : '送る';
    sb2.disabled = chat.sending || c.empty || c.over || wait > 0;
    if (wait > 0) startMarketTick();
  }
  function renderChatBody(toBottom) {
    var body = $('chat-body');
    var atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    clear(body);
    var live = chatRoomList().filter(function (r) { return r.id === chat.room; })[0];
    body.className = 'chat-body';
    if (live && !live.live) { renderChatLater(body); return; }
    if (chat.room === 'friend' && !chat.friendKey) { renderFriends(body); return; }
    var p = chatParams(), key = W.chatCacheKey(p), list = W.visibleMessages(chat.cache[key] || [], chat.blocked);
    if (chat.error && !list.length) { body.appendChild(el('p', 'msg error pad', chat.error)); return; }
    if (!chat.cache[key]) { body.appendChild(el('p', 'mut center chat-wait', '読み込み中…')); return; }
    if (chat.more[key]) {
      var older = el('button', 'btn link chat-older', 'もっと前を読む');
      older.type = 'button';
      older.addEventListener('click', loadOlder);
      body.appendChild(older);
    }
    if (!list.length) {
      body.appendChild(el('p', 'mut center chat-wait', chat.room === 'friend' ? 'まだ発言はありません。最初のひとことをどうぞ。'
        : (chat.room === 'market' ? 'この7日間の声かけはありません。送れるのは' + chat.marketRate + '秒に1回です。' : 'この7日間の発言はありません。')));
    }
    var now = Date.now();
    list.forEach(function (m) { body.appendChild(messageEl(m, now)); });
    body.appendChild(el('p', 'mut small center chat-keep', '発言は7日たつと消えます'));
    if (toBottom || atBottom) body.scrollTop = body.scrollHeight;
  }
  function messageEl(m, now) {
    var row = el('div', 'msg-row' + (m.mine ? ' mine' : ''));
    var head = el('div', 'msg-head');
    head.appendChild(el('span', 'msg-who', m.mine ? 'あなた' : m.sender));
    head.appendChild(el('span', 'msg-time', W.chatTimeText(m.atMs, now)));
    if (!m.mine) {
      var more = el('button', 'msg-more', '…');
      more.type = 'button';
      more.setAttribute('aria-label', m.sender + 'の発言のメニュー');
      more.addEventListener('click', function () { messageMenu(m); });
      head.appendChild(more);
    }
    row.appendChild(head);
    row.appendChild(el('p', 'msg-text', m.body));
    return row;
  }
  function renderChatLater(body) {
    body.className = 'chat-body center-body';
    var guild = chat.room === 'guild';
    body.appendChild(el('span', 'pill', '段階②から'));
    body.appendChild(el('p', 'big', (guild ? 'ギルド' : '市場') + 'のチャット'));
    body.appendChild(el('p', 'mut', guild ? '同じギルドの仲間だけが話せる場所です。ギルドに入る仕組みと一緒に段階②で作ります。'
      : '売りたい物・買いたい物を声かけする場所です。市場の仕組みと一緒に段階②で作ります。'));
  }

  /* ---- 発言の「…」：ブロック・通報（どちらも確かめてから） ---- */
  function messageMenu(m) {
    var opts = [];
    // 12-20 段階② バッチ3：この人に挑む（決闘の画面へ。相手は発言の senderCharId）
    if (!m.mine && m.senderCharId && state.open && state.open.duel) opts.push({ label: 'この人に挑む', primary: true, run: function () { duelFromChat(m); } });
    opts.push({ label: 'ブロックする', run: function () { confirmBlock({ targetCharId: m.senderCharId }, m.sender); } });
    opts.push({ label: '通報する', run: function () { confirmReport(m); } });
    openSheet({ title: m.sender, text: '「' + m.body + '」', options: opts });
  }
  function duelFromChat(m) {
    closeChat();
    var c = state.c;
    c.duelTarget = { charId: m.senderCharId, label: m.sender };
    c.duelInput = m.sender;
    c.duelPreview = null; c.duelPreviewErr = null; c.duelStake = false; c.duelOnce = null;
    state.ui = W.uiGoTab(state.ui, 'battle');
    go('duel');
    duelLoadPreview();
  }
  function confirmBlock(params, display) {
    confirmSheet(display + 'をブロックしますか',
      'この人の発言が見えなくなり、フレンドと申請も消えます。相手には知らせません。「その他」の「ブロックした人」で解除できます。', 'ブロックする', function () {
        act('block', params, { done: function () {
          if (chat.blocked.indexOf(display) < 0) chat.blocked.push(display);
          if (chat.room === 'friend' && chat.friendName === display) { chat.friendKey = null; chat.friendName = null; }
          chat.friends = null;
          state.c.blocks = null;
          toast(display + 'をブロックしました');
          if (chat.open) { renderChat(); enterRoom(); }
        } });
      });
  }
  function confirmReport(m) {
    confirmSheet('この発言を通報しますか', m.sender + '「' + m.body + '」。何人かから通報された発言は、みんなから見えなくなります。通報したことは相手に知らせません。', '通報する', function () {
      chatApi('chat_report', { messageId: m.id }).then(function (r) {
        if (r.result.hidden) { // 隠れた発言は手元の一覧からも外す
          Object.keys(chat.cache).forEach(function (k) { chat.cache[k] = chat.cache[k].filter(function (x) { return x.id !== m.id; }); });
          if (chat.open) renderChatBody(false);
        }
        toast(r.result.already ? 'この発言はもう通報しています' : (r.result.hidden ? '通報しました。この発言は見えなくなりました' : '通報しました'));
      }, function (e) { toast(errText(e), 'error'); });
    });
  }

  /* ---- 送る ---- */
  $('chat-input').addEventListener('input', renderChatCount);
  $('chat-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var p = chatParams();
    var chk = W.checkChatBody($('chat-input').value);
    if (!p) return;
    if (!chk.ok) { setChatMsg(chk.error, 'error'); return; }
    var wait = marketWait();
    if (wait > 0) { setChatMsg(W.chatErrorMessage('rate_limited', 'wait ' + wait + 's', 429, 'market', chat.marketRate), 'error'); return; }
    chat.sending = true;
    renderChatCount();
    setChatMsg('');
    var key = W.chatCacheKey(p);
    chatApi('chat_send', Object.assign({ body: chk.body }, p)).then(function (r) {
      chat.cache[key] = W.mergeMessages(chat.cache[key] || [], [r.result.message], Date.now());
      if (p.room === 'market') chat.marketLastMs = Date.now();
      $('chat-input').value = '';
      if (chat.open && W.chatCacheKey(chatParams()) === key) renderChatBody(true);
    }, function (e) {
      if (e instanceof ApiErr && e.code === 'not_member' && p.room === 'guild') { guildRoomGone(chatErr(e)); return; }
      if (e instanceof ApiErr && e.code === 'rate_limited' && p.room === 'market') chat.marketLastMs = W.marketRetryAt(e.message, Date.now(), chat.marketRate);
      setChatMsg(chatErr(e), 'error');
    }).then(function () {
      chat.sending = false;
      renderChatCount();
      $('chat-input').focus();
    });
  });

  /* ---- フレンド ---- */
  function friendAct(action, params, okText) {
    if (chat.busy) return;
    chat.busy = true;
    setChatMsg('');
    chatApi(action, params).then(function (r) {
      if (okText) toast(typeof okText === 'function' ? okText(r.result) : okText);
      return loadFriends();
    }, function (e) { setChatMsg(errText(e), 'error'); }).then(function () { chat.busy = false; if (chat.open) renderChat(); });
  }
  function renderFriends(body) {
    body.className = 'chat-body list-body';
    var f = chat.friends;
    sec(body, 'フレンド申請を送る（名前#番号）');
    var form = el('form', 'pad row-form');
    form.noValidate = true;
    var input = el('input', 'in');
    input.type = 'text'; input.id = 'friend-display'; input.placeholder = '例：レン#0421'; input.autocomplete = 'off';
    input.setAttribute('aria-label', '申請する相手の名前#番号');
    var sendB = el('button', 'btn mini pri', '申請');
    sendB.type = 'submit';
    sendB.disabled = chat.busy;
    form.appendChild(input);
    form.appendChild(sendB);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var d = W.parseFriendDisplay(input.value);
      if (!d.ok) { setChatMsg(d.error, 'error'); return; }
      friendAct('friend_request', { display: d.display }, function (res) {
        return res.autoAccepted ? res.friend.display + 'とフレンドになりました' : d.display + 'に申請しました';
      });
    });
    body.appendChild(form);
    if (!f) { body.appendChild(el('p', 'mut center chat-wait', chat.error ? chat.error : '読み込み中…')); return; }

    if (f.incoming.length) {
      sec(body, '届いた申請');
      var g = grp(body);
      f.incoming.forEach(function (q) {
        row(g, { label: q.display, extra: btns([
          miniBtn('受ける', function () { friendAct('friend_respond', { requestId: q.requestId, accept: true }, q.display + 'とフレンドになりました'); }, true),
          miniBtn('断る', function () { friendAct('friend_respond', { requestId: q.requestId, accept: false }, '断りました（相手には知らせません）'); }),
          miniBtn('…', function () { confirmBlock({ requestId: q.requestId }, q.display); })
        ]) });
      });
    }
    sec(body, 'フレンド（' + f.friends.length + '/' + f.max + '人）');
    var g2 = grp(body);
    if (!f.friends.length) row(g2, { label: 'まだいません。名前#番号で申請できます。' });
    f.friends.forEach(function (x) {
      var n = chat.unreadFriends[x.key];
      row(g2, { label: x.display, pill: n ? W.badgeText(n) : null, value: n ? null : '話す', onClick: function () { openTalk(x); } });
    });
    if (f.outgoing.length) {
      sec(body, '送った申請（返事待ち）');
      var g3 = grp(body);
      f.outgoing.forEach(function (q) {
        row(g3, { label: q.display, extra: btns([miniBtn('取り消す', function () {
          friendAct('friend_respond', { requestId: q.requestId, accept: false }, '申請を取り消しました');
        })]) });
      });
    }
    note(body, '1対1の発言は2人だけが読めます。発言は7日たつと消えます。');
  }
  // 1対1の相手の「…」：外す・ブロック
  $('btn-chat-talk-more').addEventListener('click', function () {
    var key = chat.friendKey, name = chat.friendName;
    if (!key) return;
    openSheet({ title: name, options: [
      { label: 'フレンドから外す', run: function () {
        confirmSheet(name + 'をフレンドから外しますか', '1対1の発言も読めなくなります。相手には知らせません。', '外す', function () {
          chatApi('friend_remove', { friend: key }).then(function () {
            toast(name + 'をフレンドから外しました');
            chat.friendKey = null; chat.friendName = null; chat.friends = null;
            if (chat.open) { renderChat(); enterRoom(); }
          }, function (e) { setChatMsg(errText(e), 'error'); });
        });
      } },
      { label: 'ブロックする', run: function () { confirmBlock({ friend: key }, name); } }
    ] });
  });
  $('btn-chat-back').addEventListener('click', function () { goRoom('friend'); });

  $('btn-chat').addEventListener('click', openChat);
  $('btn-chat-close').addEventListener('click', function () { closeChat(); $('btn-chat').focus(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    if (!$('sheet').hidden) closeSheet();
    else if (!$('chat').hidden) closeChat();
  });

  render();
})();
