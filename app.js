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
    var r = el(o.onClick ? 'button' : (o.tag || 'div'), 'li' + (o.tall ? ' tall' : '') + (o.danger ? ' danger' : '') + (o.cls ? ' ' + o.cls : ''));
    if (o.onClick) { r.type = 'button'; r.addEventListener('click', o.onClick); if (o.disabled) r.disabled = true; }
    if (o.sub) {
      var m = el('span', 'li-main');
      if (o.when) m.appendChild(el('span', 'when', o.when));
      m.appendChild(el('span', null, o.label));
      m.appendChild(el('span', 'mut', o.sub));
      r.appendChild(m);
    } else r.appendChild(el('span', null, o.label));
    if (o.value !== undefined && o.value !== null && o.value !== '') r.appendChild(el('span', 'v' + (o.valueCls ? ' ' + o.valueCls : ''), o.value));
    if (o.pill) { var v = el('span', 'v'); v.appendChild(el('span', 'pill strong', o.pill)); r.appendChild(v); }
    if (o.mark !== undefined) r.appendChild(el('span', 'mark', o.mark ? '✓' : ''));
    if (o.extra) r.appendChild(o.extra);
    if (o.onClick && o.chevron !== false) r.appendChild(el('span', 'chev', '›'));
    g.appendChild(r);
    return r;
  }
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
    state.open = r;
  }

  function doOpen() {
    if (!state.session) return Promise.resolve();
    return enqueue(async function () {
      try {
        applyResponse(await api('open'));
        state.openError = null;
        state.lastOpenMs = Date.now();
        if (noticeKind === 'conn') setNotice('');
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
      else if (W.decideView(state) === 'home') renderBar(); // 行動力は時間で戻る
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
      plate.appendChild(el('p', 'cover-line', '下のカードを横にすべらせて選べます。'));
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

  /* ---------------- アプリの画面 ---------------- */
  function ctxTitles() {
    var o = state.open, ch = o.character, cur = W.uiCurrent(state.ui), npc = null;
    if (cur && cur.page === 'npc' && state.c.npcs) npc = state.c.npcs.filter(function (x) { return x.slot === cur.arg; })[0];
    var it = cur && cur.page === 'item' ? W.findGearItem(o, cur.arg, E) : null;
    return { towerName: o.status && o.status.tower ? o.status.tower.towerName : null, continentName: W.continentNameOf(E, ch.continent),
      npcName: npc ? npc.name + '・' + npc.familyName : null, itemName: it ? it.item.name : null };
  }
  function renderApp() {
    renderStage();
    renderBar();
    renderTabs();
    renderScroll();
    if (state.ceremonyPending) {
      state.ceremonyPending = false;
      var items = W.pendingItems(state.open, Date.now());
      if (items.length && items[0].uid === 'coming_of_age') openPendingSheet(items[0]);
    }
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
    badges.appendChild(el('span', 'pill strong', '階級 ' + (ch.rank ? ch.rank.name : '—')));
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
    var ap = W.liveActionPoints(o.status, Date.now());
    $('bar-ap').textContent = ap ? '行動力 ' + ap.points : '';
  }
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
  }

  function renderScroll() {
    var sc = $('scroll'), cur = W.uiCurrent(state.ui);
    var key = state.ui.tab + '/' + state.ui.stack.map(function (x) { return x.page + ':' + x.arg; }).join('/');
    var keep = key === state.scrollKey ? sc.scrollTop : 0;
    state.scrollKey = key;
    clear(sc);
    sc.setAttribute('data-page', cur ? cur.page : state.ui.tab);
    var fn = cur ? PAGE_RENDER[cur.page] : ROOT_RENDER[state.ui.tab];
    if (fn) fn(sc, cur ? cur.arg : null);
    sc.scrollTop = keep;
  }

  /* ---------- ホーム ---------- */
  function renderHomeRoot(box) {
    var o = state.open, ch = o.character;
    // 数字の列（銀貨・行動力・保留・記録）
    var ap = W.liveActionPoints(o.status, Date.now()), pendN = W.pendingItems(o, Date.now()).length;
    var stats = el('div', 'home-stats');
    [['ic ic-silver', W.fmtInt(ch.money), '銀貨'], ['ic ic-stamina', ap ? String(ap.points) : '—', '行動力'],
     ['ic ic-ui-act', String(pendN), '保留'], ['ic ic-calendar', String((ch.log || []).length), '記録']].forEach(function (x) {
      var s = el('span', 'home-stat');
      s.appendChild(icon(x[0]));
      s.appendChild(el('b', null, x[1]));
      s.appendChild(el('small', null, x[2]));
      stats.appendChild(s);
    });
    box.appendChild(stats);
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
    sec(box, '世界');
    var g3 = grp(box);
    var cal = W.worldCalendar(o);
    row(g3, { label: (cal.year === null ? '' : W.yearText(cal.year)) + (cal.season ? ' ' + cal.season : ''), value: W.worldLine(E, o) });
    var tr = W.treasuryText(o, E);
    if (tr) row(g3, { label: tr.label, sub: tr.multText, tall: true, value: tr.value, valueCls: tr.low ? 'bad' : null });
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
    s.abilities.forEach(function (a) { row(g, { label: a.name, value: a.text, valueCls: a.diff > 0 ? 'good' : 'bad' }); });
    sec(box, '大きな出来事');
    var g2 = grp(box);
    if (!s.events.length) row(g2, { label: 'ありません' });
    s.events.forEach(function (e) { textRow(g2, e.when, e.text); });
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
  function apNow() { return W.liveActionPoints(state.open.status, Date.now()) || { points: 0, max: 72 }; }
  function renderActRoot(box) {
    var o = state.open, ch = o.character, ap = apNow(), lists = W.actionLists(E, o.status);
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '行動力 ' + ap.points + '/' + ap.max + '・10分に1回戻る'));
    var meter = el('div', 'meter'), fill = el('span');
    fill.style.width = Math.round(100 * ap.points / Math.max(1, ap.max)) + '%';
    meter.appendChild(fill);
    top.appendChild(meter);
    // 12-20 戦いタブ：狩り・大陸の主・腕試し・塔・作戦は「戦い」タブへ移した
    var stv = W.starterView(o);
    sec(box, '行う');
    var g = grp(box);
    row(g, { label: '修行', value: lists.train.length ? lists.train[lists.train.length - 1].name + (lists.train.length > 1 ? 'ほか' : '') : 'なし', onClick: function () { go('train'); } });
    row(g, { label: '依頼', value: lists.request.length + '件', onClick: function () { go('request'); } });
    if (stv) row(g, { label: '始めたばかりの依頼', pill: String(stv.quests.length), onClick: function () { go('starter'); } });
    sec(box, '留守のあいだ');
    var g2 = grp(box);
    row(g2, { label: '方針', value: W.policyText(E, (o.status && o.status.policy) || ch.policy), onClick: function () { go('policy'); } });
    if (!ch.path) note(box, '成人の儀で志を選ぶと、志ごとの修行・依頼・方針が増えます。');
  }
  function doSpend(policyId, page) {
    act('spend_action', { policyId: policyId }, {
      done: function (r) { var t = W.actionResultText(E, r.result && r.result.action); state.c.lastResult[page] = '前回：' + t; toast(t); }
    });
  }
  function renderActionList(box, kind, page, verb) {
    var o = state.open, ap = apNow(), list = W.actionLists(E, o.status)[kind];
    sec(box, '1回で行動力1（今 ' + ap.points + '）');
    var g = grp(box);
    if (!list.length) row(g, { label: '今の志で選べるものはありません' });
    list.forEach(function (x) {
      row(g, { label: x.name, sub: x.note, tall: true, extra: miniBtn(verb, function () { doSpend(x.id, page); }, true) });
    });
    if (state.c.lastResult[page]) note(box, state.c.lastResult[page]);
    if (ap.points < 1) note(box, '行動力がありません。10分に1回戻ります。');
    if (kind === 'request') note(box, '戦いありの依頼は、負けると瀕死になることがあります（まれに戦死）。');
  }
  function renderTower(box) {
    var o = state.open, tv = W.towerView(o.status), ap = apNow();
    if (!tv) { note(box, '塔の情報がありません。'); return; }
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
    var b = btn('挑む（行動力1）', function () { doSpend(climb ? climb.id : 'climb_tower', 'tower'); }, 'pri');
    b.disabled = state.acting || !tv.canClimb || !tv.next || ap.points < 1;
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
    var g2 = grp(box);
    lists.all.forEach(function (x) {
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
    sec(box, '家族');
    var g = grp(box);
    row(g, { label: '配偶者', value: sp ? sp.name : 'いない', onClick: function () { go('spouse'); } });
    row(g, { label: '子ども', value: kids.count + '人', onClick: function () { go('kids'); } });
    sec(box, '出会い');
    var g2 = grp(box);
    row(g2, { label: '相手募集中の掲示板', value: received ? null : (ch.onBoard ? '載せている' : ''), pill: received ? '申し込み' + received : null, onClick: function () { go('board'); } });
    row(g2, { label: W.continentNameOf(E, ch.continent) + 'の人々', value: state.c.npcs ? state.c.npcs.length + '人' : '', onClick: function () { go('npcs'); } });
    sec(box, '設定');
    var g3 = grp(box);
    row(g3, { label: '家族の設定', value: '自動の結婚 ' + (ch.autoMarry ? 'オン' : 'オフ'), onClick: function () { go('famSettings'); } });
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
    });
  }
  var BLOCKER_TEXT = { dead: '亡くなっています', too_young: '16歳になっていません', already_married: '自分が結婚しています',
    npc_dead: '相手はもういません', npc_married: '相手は結婚しています', other_continent: '相手と同じ大陸にいません' };
  function abilityName(id) { var a = E.ABILITIES.filter(function (x) { return x.id === id; })[0]; return a ? a.name : id; }
  function renderNpc(box, slot) {
    var c = state.c, n = c.npcs ? c.npcs.filter(function (x) { return x.slot === slot; })[0] : null;
    if (!n) { note(box, c.npcs ? 'この人は見つかりません。' : '読んでいます…'); return; }
    if (n.backstory) note(box, n.backstory);
    var g = grp(box);
    row(g, { label: '役目', value: n.role });
    row(g, { label: '種族・性別', value: W.raceNameOf(E, n.race) + '・' + W.sexName(n.sex) });
    row(g, { label: '年代', value: (n.ageBandName || '') + '（' + W.fmtInt(n.age) + '歳）' });
    row(g, { label: '階級', value: n.rankName });
    row(g, { label: '好感度', value: W.fmtInt(n.affection) + ' / 100' });
    if (n.married) row(g, { label: '結婚', value: 'している' });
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
    row(g2, { label: '贈り物をする', value: W.fmtInt(W.giftPrice(n.rank)) + '銀貨', extra: miniBtn('贈る', function () { court('gift', '贈り物'); }, true) });
    row(g2, { label: '一緒に依頼を受ける', extra: miniBtn('誘う', function () { court('request', '一緒に依頼'); }) });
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
    sec(box, 'アカウント');
    var g = grp(box);
    row(g, { label: '名前', value: o.player.display });
    row(g, { label: '通知', value: 'まだ', onClick: function () { go('notify'); } });
    row(g, { label: '死後の設定', value: W.afterDeathText(E, ch.afterDeath), onClick: function () { go('afterDeath'); } });
    // 12-20 段階② バッチ3：ギルド（古いサーバーには出さない）
    var gr = W.guildRowValue(o);
    if (gr !== null) row(g, { label: 'ギルド', value: gr, onClick: function () { go('guilds'); } });
    row(g, { label: 'ブロックした人', value: state.c.blocks ? state.c.blocks.length + '人' : '', onClick: function () { go('blocks'); } });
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
  function apLine(box, ap) {
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '行動力 ' + ap.points + '/' + ap.max + '・1回の戦いで1つ使う'));
    var meter = el('div', 'meter'), fill = el('span');
    fill.style.width = Math.round(100 * ap.points / Math.max(1, ap.max)) + '%';
    meter.appendChild(fill);
    top.appendChild(meter);
  }
  // 戦いの結果のカード（最後の1回。ページを開き直しても残す）
  function battleCard(box, b) {
    if (!b) return;
    var card = el('div', 'battle-card' + (b.good ? ' good' : (b.bad ? ' bad' : '')));
    var head = el('div', 'battle-head');
    head.appendChild(el('span', 'battle-foe', b.foe));
    head.appendChild(el('span', 'battle-out', b.outcomeText));
    card.appendChild(head);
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

  function renderHunt(box) {
    var o = state.open, hv = W.huntView(o), ap = apNow();
    if (!hv) { note(box, '狩りの情報がサーバーの返事にありません。'); return; }
    apLine(box, ap);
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
    var b2 = btn('「' + name + '」で戦う（行動力1）', function () {
      act('hunt', sel ? { area: sel } : {}, { done: function (r) {
        var a = r.result && r.result.action, h = a && a.hunts && a.hunts[0];
        var bl = h ? W.battleResultLines('hunt', h, E) : null;
        state.c.lastBattle.hunt = bl;
        toast(bl ? bl.summary : W.actionResultText(E, a));
      } });
    }, 'pri');
    b2.disabled = state.acting || !hv.canHunt || ap.points < 1;
    p.appendChild(b2);
    if (hv.blockedText) p.appendChild(el('p', 'mut center', hv.blockedText));
    else if (ap.points < 1) p.appendChild(el('p', 'mut center', '行動力がありません。10分に1回戻ります。'));
    if (state.c.lastBattle.hunt) { sec(box, '前回の戦い'); battleCard(box, state.c.lastBattle.hunt); }
    strategyRow(box);
    note(box, '負けると瀕死になり、まれに戦死します（5%）。逃げる線を決めておくと、危ないときに逃げ帰ります（瀕死にはならず、体調が下がるだけ）。');
  }

  function renderBoss(box) {
    var o = state.open, bv = W.bossView(o, E), ap = apNow(), ch = o.character;
    if (!bv) { note(box, '大陸の主の情報がサーバーの返事にありません。'); return; }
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
    var b = btn('挑む（行動力1）', function () {
      act('challenge_boss', {}, { done: function (r) {
        var bl = W.battleResultLines('boss', r.result && r.result.boss, E);
        state.c.lastBattle.boss = bl;
        if (bl) toast(bl.summary);
      } });
    }, 'pri');
    b.disabled = state.acting || !bv.present || ap.points < 1 || !!(hv && !hv.canHunt);
    p.appendChild(b);
    if (!bv.present) p.appendChild(el('p', 'mut center', '主は倒されて留守です。' + (bv.awayText || '')));
    else if (hv && hv.blockedText) p.appendChild(el('p', 'mut center', hv.blockedText));
    else if (ap.points < 1) p.appendChild(el('p', 'mut center', '行動力がありません。10分に1回戻ります。'));
    note(box, '負けても戦死しません（瀕死で戻ります）。主は大陸に1体で、だれかが倒すとゲーム3年（現実1日）で戻ります。');
    if (state.c.lastBattle.boss) { sec(box, '前回の戦い'); battleCard(box, state.c.lastBattle.boss); }
    strategyRow(box);
  }

  function renderSpar(box) {
    var o = state.open, ap = apNow(), hv = W.huntView(o);
    note(box, '騎士団に腕試しを申し込みます。死なない・落とし物なし。1回で行動力1。');
    if (hv && hv.blockedText) note(box, hv.blockedText);
    sec(box, '相手の階級');
    var g = grp(box);
    W.sparRanks().forEach(function (k) {
      var b = miniBtn('申し込む', function () {
        act('spar_knight', { rank: k.rank }, { done: function (r) {
          var bl = W.battleResultLines('spar', r.result && r.result.spar, E);
          state.c.lastBattle.spar = bl;
          if (bl) toast(bl.summary);
        } });
      }, k.rank === 1);
      b.disabled = state.acting || ap.points < 1 || !!(hv && !hv.canHunt);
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
    // ⚠ 行動力を使うかどうかは仕様で未定（今のサーバーは使わない）
    note(box, '行動力は使いません。');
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
    note(box, '素材の使い道（鍛冶など）は、あとの段階で作ります。');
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
    info.appendChild(el('p', 'pick-info-l', '◆ 売値 銀貨' + (it.sellValue === null ? '—' : W.fmtInt(it.sellValue)) + '（金庫が少ないと減る）'));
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
      confirmSheet('「' + it.name + '」を売る', '銀貨' + (it.sellValue === null ? '—' : W.fmtInt(it.sellValue)) + 'で店に売ります（大陸の金庫が少ないと減ります）。取り消せません。', '売る', function () {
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
    act('shop_list', {}, { done: function (r) { state.c.shop = (r.result && r.result.items) || []; state.c.shopFor = cont; } });
  }
  function renderShop(box) {
    var o = state.open, ch = o.character, c = state.c, gv = W.gearView(o, E);
    var top = padBox(box, 'top-gap');
    top.appendChild(el('p', 'mut', '銀貨 ' + W.fmtInt(ch.money) + (gv ? '・持ち物 ' + gv.bagText : '')));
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
    var o = state.open, ch = o.character, ap = apNow(), sm = W.battleSummary(o, Date.now());
    var tv = W.towerView(o.status), hv = W.huntView(o), bv = W.bossView(o, E), sv = W.strategyView(o);
    var gv = W.gearView(o, E), scv = W.schoolsView(o, E), pills = W.selfPills(o), dv = W.duelStatusView(o.duel, Date.now());
    // 上の札（表紙型）：作戦と逃げる線・行動力・今日の決闘・戦えないときの一言
    var hero = el('div', 'place-hero battle-hero');
    var ca = W.continentArt(ch.continent);
    if (ca) hero.style.backgroundImage = 'linear-gradient(rgba(18,14,12,.1), rgba(18,14,12,.65)), ' + artVar('art/bg_' + ca + '.jpg');
    var plate = el('div', 'cover-plate');
    plate.appendChild(el('p', 'cover-name', sv ? '作戦 ' + sv.styleName : '戦いの備え'));
    if (sv) plate.appendChild(el('p', 'cover-line', sv.fleeText + (sv.isDefault ? '（まだ決めていない）' : '')));
    if (dv && dv.todayText) plate.appendChild(el('p', 'cover-line', '決闘 ' + dv.todayText + '・' + dv.recordText));
    if (sm.warning) plate.appendChild(el('p', 'cover-line warn', sm.warning));
    if (sm.protectedText) plate.appendChild(el('p', 'cover-line warn', sm.protectedText));
    plate.appendChild(el('p', 'cover-meta', '行動力 ' + ap.points + '/' + ap.max + '・10分に1回戻る'));
    hero.appendChild(plate);
    box.appendChild(hero);

    sec(box, '戦う');
    var g = grp(box);
    if (hv) row(g, { label: '狩り', value: hv.canHunt ? (hv.autoName ? 'おまかせは' + hv.autoName : '') : '今は戦えない', onClick: function () { go('hunt'); } });
    if (bv) row(g, { label: '大陸の主', value: bv.present ? bv.name : '留守（' + (bv.yearsLeft === null ? '—' : 'あと' + bv.yearsLeft + '年') + '）', onClick: function () { go('boss'); } });
    if (hv) row(g, { label: '騎士団の腕試し', value: '死なない', onClick: function () { go('spar'); } });
    if (tv) row(g, { label: tv.name, value: tv.canClimb ? (tv.next ? '次は' + tv.next + '階・' + tv.percent + '%' : '最上階') : '今は登れない', onClick: function () { go('tower'); } });
    if (dv) row(g, { label: '決闘', value: dv.todayText || '', onClick: function () { go('duel'); } });
    if (!hv && !bv && !tv && !dv) row(g, { label: '今は戦える場所の情報がありません' });
    if (sv || gv || scv) {
      sec(box, '備え');
      var g2 = grp(box);
      if (sv) row(g2, { label: '作戦', value: sv.text, onClick: function () { go('strategy'); } });
      if (gv) row(g2, { label: '装備と持ち物', value: '着けている ' + gv.wornCount + '/4・持ち物 ' + gv.bagText, onClick: function () { go('gear'); } });
      if (scv) row(g2, { label: '流派と技', value: scv.summary, onClick: function () { go('schools'); } });
      if (scv) row(g2, { label: '師匠と弟子', pill: pills.masters, value: pills.masters ? null : (scv.hasMaster.martial || scv.hasMaster.magic ? '師匠あり' : ''), onClick: function () { go('masters'); } });
    }
    if (dv) {
      sec(box, '記録');
      var g3 = grp(box);
      row(g3, { label: '決闘の記録', value: dv.recordText, onClick: function () { go('duelHistory'); } });
    }
    if (!sm.stage2) later(box, '狩り・大陸の主・決闘・装備・流派は、段階②のサーバーで使えるようになります。');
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
    var o = state.open, c = state.c, ap = apNow();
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
      var b = btn('挑む（行動力1）', function () {
        var target = c.duelTarget, stake = !!(c.duelStake && pv.itemStakeAllowed), once = c.duelOnce;
        confirmSheet(pv.opponent + 'に決闘を挑む', '勝つ見込み ' + pv.percentText + '。行動力1を使います。負けても死にません（体調が下がるだけ）。' +
          (stake ? 'アイテムを賭けたい（相手も受ける設定のときだけ賭けになります）。' : ''), '挑む', function () {
          var pr = W.duelChallengeParams(target, { itemStake: stake, strategy: once });
          if (!pr.ok) { toast(pr.error, 'error'); return; }
          act('duel_challenge', pr.params, {
            done: function (r) {
              var rv = W.duelResultView(r.result && r.result.duel);
              c.lastBattle.duel = rv;
              if (rv) toast(rv.summary);
              setTimeout(duelLoadPreview, 0); // 見込みを読み直す（体調・相手の守りが変わる）
            },
            fail: function (e) { toast(duelErr(e), 'error'); }
          });
        });
      }, 'pri');
      b.disabled = state.acting || ap.points < 1 || dv.todayLeft === 0;
      p.appendChild(b);
      if (ap.points < 1) p.appendChild(el('p', 'mut center', '行動力がありません。10分に1回戻ります。'));
      else if (dv.todayLeft === 0) p.appendChild(el('p', 'mut center', W.DUEL_ERRORS.daily_limit));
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
      act1.appendChild(lb);
      now.appendChild(act1);
    }
    sec(box, '7つのギルド');
    gv.guilds.forEach(function (g) {
      var card = el('div', 'pick-info guild-card' + (g.mine ? ' mine' : ''));
      var head = el('div', 'school-head');
      head.appendChild(el('span', 'school-name', g.fullName));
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
        card.appendChild(a);
      }
      box.appendChild(card);
    });
    infoBox(box, 'ギルドの決まり', gv.notes);
  }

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
    duel: renderDuel, duelSettings: renderDuelSettings, duelHistory: renderDuelHistory, guilds: renderGuilds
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
