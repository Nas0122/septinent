/*
 * セプティネント（Septinent） 段階①（土台）計算エンジン
 * - 画面（DOM）には触れない。ブラウザでは window.Septinent、Node では module.exports。
 * - 乱数はすべて引数で渡す（エンジン内で Math.random は使わない）。
 * - 状態（state）は JSON にそのまま保存できる素のオブジェクト。
 * - 大陸・種族・能力・イベントは配列の「行」を足すだけで増やせる。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.Septinent = api;
  else if (root && typeof root === 'object') root.Septinent = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ENGINE_VERSION = 3;

  // 銀貨の倍率（2026-12-20 本人決定 決A「倍率を1か所に作る」）：銀貨の総量を10倍・1枚の価値を10%にした。
  //   段階①②の銀貨の額・銀貨の係数は、どれも「もとの数 × SILVER_SCALE」と書く（もとの数が読めるように）。割合（%）はそのまま（決C）。
  //   「最低1銀貨」は「最低 1 × SILVER_SCALE ＝ 10銀貨」（決C）。economy.js・equipment.js・schools.js などはここの値を使う。
  //   前に保存したデータ（銀貨の倍率の印 silverScale がない・小さい）は、読むときに migrateSilver で10倍にする（決B）。
  var SILVER_SCALE = 100; // 12-24 本人「銀貨は10倍」：10 → 100（銀貨の総量をさらに10倍・1枚の価値10%。保存データは migrateSilver で1回だけ10倍）
  // 銀貨の獲得量の倍率（2026-12-20 本人決定「各種銀貨の獲得量を5倍にして」）：ゲーム・世界からキャラが受け取る銀貨だけ × EARN_SCALE。
  //   かけるもの：身分・仕事の稼ぎ（1年の暮らし・依頼）、出来事で得る銀貨、魔物・主・兵の銀貨、始めたばかりの依頼、世界の出来事の報酬。
  //   始めの銀貨（身分・生まれの家・王家の隠し子・始めたばかりの人の1人分）も × EARN_SCALE（12-20 ⚠C 本人決定「全部5倍」）。
  //   かけないもの：値段・費用・手数料・入門料・謝礼・引き取り・秘薬・装備の値段と売値（12-20 ⚠D・⚠E 本人決定「そのまま」）・商人のもうけ話の当たり（出資の0.9倍、⚠D）・寄付・税・決闘（持ち金の%）・受け継ぎ（%）・受け継いだ銀貨。
  //   もとの値（×1）から見ると、獲得量は SILVER_SCALE × EARN_SCALE ＝ 50倍、値段は SILVER_SCALE ＝ 10倍。
  var EARN_SCALE = 5;
  // 大陸の金庫の最初の額（12-20 本人決定「各金庫に5000万銀貨」）。もとの数 500万 × SILVER_SCALE ＝ 5,000万（前は 10万 × SILVER_SCALE ＝ 100万）
  var TREASURY_START = 5000000 * SILVER_SCALE;
  var TREASURY_START_BEFORE_BOOST = 100000 * SILVER_SCALE; // 前の最初の額（移し替えで差の 4,900万を足す）
  var TREASURY_BOOST_MARK = 1;                             // 金庫を5,000万にした印（economy の世界の treasuryBoost）

  // 継承モジュール（src/inheritance.js）。Node では require、ブラウザ・Deno では先に読み込んだ globalThis.SeptinentInheritance。
  // setInheritanceModule() で丸ごと差し替えられる。
  var Inheritance = (function () {
    if (typeof module === 'object' && module && module.exports && typeof require === 'function') {
      try { return require('./inheritance.js'); } catch (e) { /* 下へ */ }
    }
    var g = typeof globalThis !== 'undefined' ? globalThis : null;
    return g && g.SeptinentInheritance ? g.SeptinentInheritance : null;
  })();
  function setInheritanceModule(mod) { Inheritance = mod; }

  // 段階②のモジュール（戦闘・魔物・装備・経済。2026-12-20 バッチ1でつないだ）。どれも engine.js より後に読み込まれ、engine.js を使うので、
  // 使うときに探す（Node は require、ブラウザ・サーバーの束は先に読み込んだ globalThis.SeptinentCombat など）。
  // 見つからないとき（画面が engine.js だけを読む今の形など）は、塔は今までの仮の戦いのまま動く。狩りなど戦闘が要るものはエラー。
  var STAGE2_MODULES = {
    combat: ['./combat.js', 'SeptinentCombat'], monsters: ['./monsters.js', 'SeptinentMonsters'],
    equipment: ['./equipment.js', 'SeptinentEquipment'], economy: ['./economy.js', 'SeptinentEconomy'],
    // 段階② バッチ2（12-20）：流派と師匠・進化と希少種族
    schools: ['./schools.js', 'SeptinentSchools'], evolution: ['./evolution.js', 'SeptinentEvolution'],
    // 段階② バッチ3（12-20）：決闘（プレイヤー同士）
    duel: ['./duel.js', 'SeptinentDuel']
  };
  var stage2Cache = {}, stage2Off = false, stage2OffOne = {};
  function mod2(name) {
    if (stage2Off || stage2OffOne[name]) return null;
    if (stage2Cache[name]) return stage2Cache[name];
    var d = STAGE2_MODULES[name], m = null;
    if (typeof module === 'object' && module && module.exports && typeof require === 'function') {
      try { m = require(d[0]); } catch (e) { m = null; }
    }
    if (!m) { var g = typeof globalThis !== 'undefined' ? globalThis : null; m = g && g[d[1]] ? g[d[1]] : null; }
    if (m) stage2Cache[name] = m;
    return m;
  }
  // シミュ・テスト用：段階②のモジュールを使わない（塔を今までの仮の戦いで比べるとき）／差し替える
  function setStage2Enabled(on) { stage2Off = !on; }
  // m = null でそのモジュールだけ使わない（シミュで「流派・進化なし」と比べるとき）。モジュールを渡すと使う
  function setStage2Module(name, m) { if (!STAGE2_MODULES[name]) return; if (m === null) stage2OffOne[name] = true; else { stage2OffOne[name] = false; stage2Cache[name] = m; } }
  function combatReady() { return !!(mod2('combat') && mod2('monsters')); }

  // 段階③のモジュール（工程11 まとまり①、12-20：一般職業・大陸の移動・税・世界情勢・物価・ギルドの治め方と資産）。段階②と同じ探し方。
  //   見つからないとき・setStage3Enabled(false) のとき・キャラに段階③の印（state.stage3Mark）がないときは、段階③の処理を何もしない
  //   （＝段階②までと1文字も変わらない。tests/stage3-batch1.test.js で確かめる）。段階③の乱数は本筋の乱数を使わない（sideRng）
  var STAGE3_MODULES = {
    pay: ['./stage3/pay.js', 'SeptinentPay'], professions: ['./stage3/professions.js', 'SeptinentProfessions'],
    travel: ['./stage3/travel.js', 'SeptinentTravel'], tax: ['./stage3/tax.js', 'SeptinentTax'],
    worldState: ['./stage3/world-state.js', 'SeptinentWorldState'], prices: ['./stage3/prices.js', 'SeptinentPrices'],
    guildGov: ['./stage3/guild-governance.js', 'SeptinentGuildGovernance'], guildIncome: ['./stage3/guild-income.js', 'SeptinentGuildIncome'],
    // まとまり②（12-20）：職人（素材の形・集める・作る・評判）・塔の争い（点の種類だけ）
    crafting: ['./stage3/crafting.js', 'SeptinentCrafting'], towerWar: ['./stage3/tower-war.js', 'SeptinentTowerWar'],
    // まとまり③（12-20）：勢力・懸賞金（factions）・NPCに追われる（bounty-hunt。guard・raids も読む）
    factions: ['./stage3/factions.js', 'SeptinentFactions'], bountyHunt: ['./stage3/bounty-hunt.js', 'SeptinentBountyHunt'],
    // まとまり④（12-20）：闘技大会の出る/出ない設定と戦いの札（tournament・war は札を作るときに読むだけ。計算はサーバー）
    tournament: ['./stage3/tournament.js', 'SeptinentTournament'], war: ['./stage3/war.js', 'SeptinentWar']
  };
  var stage3Cache = {}, stage3Off = false, stage3OffOne = {};
  function mod3(name) {
    if (stage3Off || stage3OffOne[name]) return null;
    if (stage3Cache[name]) return stage3Cache[name];
    var d = STAGE3_MODULES[name], m = null;
    if (!d) return null;
    if (typeof module === 'object' && module && module.exports && typeof require === 'function') {
      try { m = require(d[0]); } catch (e) { m = null; }
    }
    if (!m) { var g = typeof globalThis !== 'undefined' ? globalThis : null; m = g && g[d[1]] ? g[d[1]] : null; }
    if (m) stage3Cache[name] = m;
    return m;
  }
  function setStage3Enabled(on) { stage3Off = !on; }
  function setStage3Module(name, m) { if (!STAGE3_MODULES[name]) return; if (m === null) stage3OffOne[name] = true; else { stage3OffOne[name] = false; stage3Cache[name] = m; } }
  function stage3Ready() { return !!mod3('professions'); }
  // このキャラで段階③が動くか（モジュールがあり、印のあるキャラだけ）
  function stage3On(state) { return !!(state && state.stage3Mark && stage3Ready()); }

  /* ===================================================================
   * 乱数（mulberry32）。state.s だけ保存すれば同じ続きから再開できる。
   * =================================================================== */
  function createRng(seed) {
    var r = {
      s: (seed >>> 0),
      next: function () {
        var t = (r.s = (r.s + 0x6D2B79F5) >>> 0);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      }
    };
    return r;
  }
  function rnd(rng) { return typeof rng === 'function' ? rng() : rng.next(); }
  function randInt(rng, lo, hi) { return lo + Math.floor(rnd(rng) * (hi - lo + 1)); }
  function pick(rng, arr) { return arr[Math.floor(rnd(rng) * arr.length)]; }
  function pickWeighted(rng, items, weightOf) {
    var total = 0, i;
    for (i = 0; i < items.length; i++) total += Math.max(0, weightOf(items[i], i));
    if (total <= 0) return null;
    var u = rnd(rng) * total;
    for (i = 0; i < items.length; i++) {
      u -= Math.max(0, weightOf(items[i], i));
      if (u < 0) return items[i];
    }
    return items[items.length - 1];
  }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }

  /* ===================================================================
   * データ表
   * =================================================================== */
  // 人間の平均寿命（2026-12-17 決定）。長寿種族は 60/寿命 で1年あたりの伸び・機会を縮める（人生の段階は寿命に比例）
  var BASE_LIFESPAN = 60;
  // 個人差（2026-12-17 決定）：平均の近くに集まり、端ほどまれ。正規分布を 平均 ±LIFESPAN_VARIATION で切ったもの（親の影響なし）。
  var LIFESPAN_VARIATION = 0.2;
  // ⚠ 標準偏差（平均に対する割合、仮 7.5%。±20% は約 2.7 標準偏差）
  var LIFESPAN_SD = 0.075;
  // 成人の儀（志を選ぶ）は全種族とも実年齢12歳（2026-12-17 決定）。子ども時代はスキップし、12歳から操作する。
  var COMING_OF_AGE_AGE = 12;

  var CONTINENTS = [
    { id: 'aldia', name: 'アルディア', terrain: '平原・王国', mainRace: 'human', tower: '光の塔', strength: '騎士団・ギルドの本部があり出世しやすい', badRaces: ['demon'], badReason: '王国で迫害される' },
    { id: 'silvan', name: 'シルヴァン', terrain: '大森林', mainRace: 'elf', tower: '翠の塔', strength: '魔法の才能が伸びやすい', badRaces: ['dragon'], badReason: '森と相性が悪い' },
    { id: 'grant', name: 'グラント', terrain: '山岳・鉱山', mainRace: 'dwarf', tower: '鋼の塔', strength: '鍛冶・武器づくり', badRaces: ['winged'], badReason: '地下で翼が使えない' },
    { id: 'zarga', name: 'ザルガ', terrain: '草原・荒野', mainRace: 'beast', tower: '風の塔', strength: '武力が伸びやすい、部族社会', badRaces: ['elf'], badReason: '森がない' },
    { id: 'valka', name: 'ヴァルカ', terrain: '火山・湿地', mainRace: 'dragon', tower: '炎の塔', strength: '頑丈さ、希少な素材', badRaces: ['elf'], badReason: '暑さに弱い' },
    { id: 'necroa', name: 'ネクロア', terrain: '闇の大陸', mainRace: 'demon', tower: '闇の塔', strength: '迫害されやすいが、強くなりやすい', badRaces: ['human', 'winged'], badReason: '闇の土地になじめない' },
    { id: 'celest', name: 'セレスト', terrain: '天空・群島', mainRace: 'winged', tower: '天の塔', strength: '珍しい能力、ほかの大陸から行きにくい', badRaces: ['dwarf', 'beast'], badReason: '空の暮らしに向かない' }
  ];

  // high/low は設計書の「高い能力・低い能力」。growthAll は全能力の伸び（人間は全体的に良い）。
  // lifespan = 種族の平均寿命（ゲーム年、2026-12-17 決定）
  var RACES = [
    { id: 'human', name: '人間', lifespan: 60, high: [], low: [], growthAll: 1.35 },
    { id: 'elf', name: 'エルフ', lifespan: 365, high: ['mag', 'sen', 'int'], low: ['str', 'vit'], growthAll: 1.0 },
    { id: 'dwarf', name: 'ドワーフ', lifespan: 250, high: ['end', 'vit', 'str'], low: ['agi', 'mag'], growthAll: 1.0 },
    { id: 'beast', name: '獣人', lifespan: 70, high: ['str', 'agi'], low: ['int', 'ctl'], growthAll: 1.0 },
    { id: 'dragon', name: '竜人', lifespan: 365, high: ['str', 'end', 'vit'], low: ['luk', 'agi'], growthAll: 1.0 },
    { id: 'demon', name: '魔人', lifespan: 180, high: ['mag', 'ctl'], low: ['fai'], growthAll: 1.0 },
    { id: 'winged', name: '有翼人', lifespan: 130, high: ['agi', 'sen', 'fai'], low: ['vit', 'end'], growthAll: 1.0 }
  ];

  // 種族の差を調整するつまみは次の2つだけ（2026-12-17 決定）。数値はシミュレーションで調整する。
  // 成長速度：その種族の1年あたりの伸びにかける倍率。
  // 初期値は「寿命を変える前（v1）の一生の伸びの合計」に合わせたもの（sim で v1 と比べ、全種族で差が2%未満だったので 1.0 のまま）。
  var RACE_GROWTH_SPEED = { human: 1.0, elf: 1.0, dwarf: 1.0, beast: 1.0, dragon: 1.0, demon: 1.0, winged: 1.0 };
  // 継承ボーナス：子孫に移るとき、受け継ぐ量にかける倍率（子の種族のものを使う）。初期値はすべて 1.0。
  var RACE_INHERITANCE_BONUS = { human: 1.0, elf: 1.0, dwarf: 1.0, beast: 1.0, dragon: 1.0, demon: 1.0, winged: 1.0 };
  // 基本7種族の固有の力（⚠16-6、12-18 本人「混ぜ型（種族ごとに強さ調整）」＝ proposals/race-powers.md の C★）。名前はすべて仮。
  // 強さは種族ごと（sim/race-powers.js で、もとから B以上が低い種族ほど強めに選んだ値）。
  // 進化したあとも残す（12-18 本人「1で」）。進化を入れるときは、もとの種族の id で引く
  var RACE_POWERS = {
    human: { id: 'human_trade', name: '世渡り上手', kind: 'income', value: 0.20, text: '稼ぎ（収入）が2割多い' },
    elf: { id: 'elf_eye', name: '精霊の眼', kind: 'towerStrength', value: 3, text: '塔の迷宮で強さ+3' }, // 12-24 伸びの改善で +2 → +3（強さ約1.5倍）
    dwarf: { id: 'dwarf_fame', name: '職人の誇り', kind: 'fame', value: 0.15, text: '名声の上がり方が15%多い' },
    beast: { id: 'beast_bond', name: '部族の絆', kind: 'friends', value: 0.50, text: '友人のできる速さが5割多い' },
    dragon: { id: 'dragon_body', name: '竜の体', kind: 'nearDeathHealth', value: 15, text: '戦いに負けて瀕死になっても体調15で踏みとどまる（ふつうは5）' },
    demon: { id: 'demon_adversity', name: '逆境の糧', kind: 'adversity', value: 0.20, text: '奴隷・貧民の間か、相性の悪い大陸にいる間、伸びが2割多い' },
    winged: { id: 'winged_wind', name: '風の便り', kind: 'events', value: 0.10, text: '出来事に1割多く出会う（良いことも悪いことも）' }
  };
  // その人の固有の力（kind が違えば null）
  function racePower(state, kind) {
    var p = state && RACE_POWERS[state.race];
    return p && (!kind || p.kind === kind) ? p : null;
  }
  // 世界の出来事の倍率に、固有の力（収入・逆境の伸び）を足したもの（wm は worldModsOf の戻り値。元は書き換えない）
  function withRacePowerMods(state, wm) {
    var p = racePower(state);
    if (!p) return wm;
    if (p.kind === 'income') { wm = Object.assign({}, wm); wm.incomeMult *= 1 + p.value; }
    else if (p.kind === 'adversity' && (state.status <= 1 || state.affinity === 'bad')) { wm = Object.assign({}, wm); wm.growthMult *= 1 + p.value; }
    return wm;
  }

  // 種族の得意・不得意の強さ（素質と伸びにかける）
  // 得意は「種族ごとの合計の上乗せ」を得意な能力の数で分ける（得意が2つの種族は1つあたりが大きい）。
  // 不得意も同じく「合計の差し引き」を不得意な能力の数で分ける。
  var RACE_HIGH = { capBudget: 0.4, growthBudget: 0.25 };
  var RACE_LOW = { capBudget: 0.3, growthBudget: 0.14 };

  var AFFINITY = {
    main: { id: 'main', label: '主要', growth: 1.1, statusShift: 1.1, discrimination: 0 },
    normal: { id: 'normal', label: '普通', growth: 1.0, statusShift: 1.0, discrimination: 1.0 },
    bad: { id: 'bad', label: '相性が悪い', growth: 0.9, statusShift: 1 / 1.1, discrimination: 1.5 }
  };

  // 系統（まとめて追加できる単位）と能力
  var ABILITY_GROUPS = [
    { id: 'body', name: '身体' },
    { id: 'mind', name: '知性' },
    { id: 'magic', name: '魔' },
    { id: 'faith', name: '信仰' },
    { id: 'common', name: '共通' }
  ];
  // curve: 'body' は早く伸びて早く衰える、'mind' は長く伸びて遅く衰える、'luck' はほぼ鍛えられない
  var ABILITIES = [
    { id: 'str', name: '筋力', group: 'body', curve: 'body', life: '力仕事、鍛冶' },
    { id: 'agi', name: '敏捷', group: 'body', curve: 'body', life: '狩り、盗み' },
    { id: 'end', name: '耐久', group: 'body', curve: 'body', life: 'けがへの強さ' },
    { id: 'vit', name: '体力', group: 'body', curve: 'body', life: '病気への強さ、寿命' },
    { id: 'int', name: '知力', group: 'mind', curve: 'mind', life: '研究、商売、出世' },
    { id: 'wil', name: '意志', group: 'mind', curve: 'mind', life: '心の安定、修行の継続' },
    { id: 'cha', name: '魅力', group: 'mind', curve: 'mind', life: '人間関係、交渉、指揮' },
    { id: 'mag', name: '魔力', group: 'magic', curve: 'mind', life: '魔法の仕事' },
    { id: 'sen', name: '感応', group: 'magic', curve: 'mind', life: '気配の察知、精霊との交流' },
    { id: 'ctl', name: '制御', group: 'magic', curve: 'mind', life: '魔法の安定' },
    { id: 'fai', name: '信仰', group: 'faith', curve: 'mind', life: '加護、神殿・教会での出世' },
    { id: 'luk', name: '運', group: 'common', curve: 'luck', life: '宝、出会い、危機の回避' }
  ];
  var ABILITY_IDS = ABILITIES.map(function (a) { return a.id; });
  var ABILITY_BY_ID = {};
  ABILITIES.forEach(function (a) { ABILITY_BY_ID[a.id] = a; });

  // 才能10段階（能力ごと）。cap=素質の元、growth=伸びの係数、weight=出やすさ(%)、rarity=出生点
  var TALENT_LEVELS = [
    { name: '極めて低い', cap: 18, growth: 0.6, weight: 3, rarity: 0 },
    { name: 'とても低い', cap: 26, growth: 0.7, weight: 6, rarity: 0 },
    { name: '低い', cap: 34, growth: 0.8, weight: 12, rarity: 0 },
    { name: 'やや低い', cap: 43, growth: 0.9, weight: 18, rarity: 0 },
    { name: '普通', cap: 52, growth: 1.0, weight: 24, rarity: 0 },
    { name: 'やや高い', cap: 62, growth: 1.1, weight: 17, rarity: 0.5 },
    { name: '高い', cap: 73, growth: 1.2, weight: 11, rarity: 1 },
    { name: 'とても高い', cap: 85, growth: 1.32, weight: 6, rarity: 2 },
    { name: '天才的', cap: 100, growth: 1.46, weight: 2.6, rarity: 4 },
    { name: '伝説級', cap: 120, growth: 1.62, weight: 0.4, rarity: 8 }
  ];

  // 身分。weight=基本の出やすさ、money=最初の所持金、income/cost=1年の基本収入・生活費（人間の1年あたり）
  var STATUSES = [
    // money：生まれの家の始めの銀貨（12-20 ⚠C 本人決定「全部5倍」：× EARN_SCALE。受け継いだ銀貨にはかけない。保存済みのキャラはそのまま＝新しい人生から）
    { id: 'slave', name: '奴隷', weight: 4, money: 0 * SILVER_SCALE * EARN_SCALE, income: 6 * SILVER_SCALE, cost: 0 * SILVER_SCALE, birthPts: 0, fame: 0 },
    { id: 'poor', name: '貧民', weight: 24, money: 5 * SILVER_SCALE * EARN_SCALE, income: 12 * SILVER_SCALE, cost: 8 * SILVER_SCALE, birthPts: 1, fame: 0 },
    { id: 'commoner', name: '平民', weight: 50, money: 30 * SILVER_SCALE * EARN_SCALE, income: 20 * SILVER_SCALE, cost: 15 * SILVER_SCALE, birthPts: 3, fame: 0 },
    { id: 'wealthy', name: '裕福', weight: 15, money: 200 * SILVER_SCALE * EARN_SCALE, income: 45 * SILVER_SCALE, cost: 35 * SILVER_SCALE, birthPts: 7, fame: 2 },
    { id: 'noble', name: '貴族', weight: 6, money: 800 * SILVER_SCALE * EARN_SCALE, income: 110 * SILVER_SCALE, cost: 90 * SILVER_SCALE, birthPts: 14, fame: 8 },
    { id: 'royal', name: '王族', weight: 1, money: 3000 * SILVER_SCALE * EARN_SCALE, income: 300 * SILVER_SCALE, cost: 250 * SILVER_SCALE, birthPts: 25, fame: 20 }
  ];
  var STATUS_COMMONER = 2;

  // 家族。bonus=生まれつき足される能力、childGrowth=子ども時代の伸び、mentorUntil=師匠の係数が効く年齢（人間換算）
  var FAMILIES = [
    { id: 'parents', name: '両親', weight: 50, friends: 1, moneyMult: 1.0, childGrowth: 1.0, bonus: {} },
    { id: 'single', name: '片親', weight: 17, friends: 1, moneyMult: 0.7, childGrowth: 0.96, bonus: { wil: 4 } },
    { id: 'orphan', name: '孤児', weight: 8, friends: 0, moneyMult: 0, childGrowth: 0.92, bonus: { wil: 6, agi: 3 } },
    { id: 'master', name: '師匠に育てられる', weight: 6, friends: 0, moneyMult: 0.5, childGrowth: 1.0, mentorUntil: 18, bonus: {} },
    { id: 'guild', name: 'ギルドで育つ', weight: 6, friends: 3, moneyMult: 0.5, childGrowth: 1.0, bonus: { cha: 4 } },
    { id: 'large', name: '大家族', weight: 7, friends: 3, moneyMult: 0.7, childGrowth: 0.98, bonus: { cha: 3 } },
    { id: 'grandparents', name: '祖父母に育てられる', weight: 6, friends: 1, moneyMult: 0.8, childGrowth: 1.0, bonus: { int: 3, wil: 3 } }
  ];

  // 出生事情。birthPts=出生点、talentUp=才能の段階を上げる能力（'random' はランダムな能力、'body' は身体のどれか）
  var BIRTH_CIRCUMSTANCES = [
    { id: 'normal', name: '通常', weight: 856, birthPts: 0 },
    { id: 'twins', name: '双子', weight: 50, birthPts: 3, friends: 1 },
    { id: 'difficult', name: '難産を乗り越えた', weight: 40, birthPts: 2, health: 85, bonus: { wil: 5 } },
    { id: 'blessed', name: '神殿で祝福を受けた', weight: 20, birthPts: 6, bonus: { fai: 6, luk: 3 } },
    { id: 'starry', name: '星降る夜の生まれ', weight: 10, birthPts: 8, talentUp: ['luk', 'sen'] },
    { id: 'hero', name: '英雄の子', weight: 12, birthPts: 10, fame: 10, talentUp: ['body'] },
    { id: 'lost_clan', name: '滅びた一族の末裔', weight: 8, birthPts: 12, talentUp: ['random', 'random'] },
    { id: 'royal_hidden', name: '王家の隠し子', weight: 4, birthPts: 15, maxStatus: STATUS_COMMONER, money: 150 * SILVER_SCALE * EARN_SCALE, talentUp: ['cha'] } // 12-20 ⚠C 本人「全部5倍」：始めの銀貨も × EARN_SCALE
  ];

  // 成人の儀（一生に一度の進路選択）で選ぶ「志」。focus の能力が伸びやすくなり、仕事の適性にも効く。
  var PATHS = [
    { id: 'martial', name: '武の道', focus: ['str', 'agi', 'end', 'vit'] },
    { id: 'scholar', name: '学びの道', focus: ['int', 'wil', 'ctl'] },
    { id: 'trade', name: '商いの道', focus: ['cha', 'int', 'luk'] },
    { id: 'mystic', name: '秘術の道', focus: ['mag', 'sen', 'ctl'] },
    { id: 'faith', name: '祈りの道', focus: ['fai', 'wil', 'sen'] },
    { id: 'free', name: '自由に生きる', focus: [] }
  ];

  // 仕事の適性（2能力の平均）。一番高いものが収入と仕事の名声に効く。段階③で職業に置き換える前提の簡易版。
  var WORK_KINDS = [
    { id: 'labor', name: '力仕事', abilities: ['str', 'end'] },
    { id: 'hunt', name: '狩りと運び', abilities: ['agi', 'sen'] },
    { id: 'trade', name: '商い', abilities: ['int', 'cha'] },
    { id: 'study', name: '学問', abilities: ['int', 'wil'] },
    { id: 'prayer', name: '祈祷', abilities: ['fai', 'wil'] },
    { id: 'charm', name: 'まじない', abilities: ['mag', 'ctl'] },
    { id: 'guard', name: '見張り', abilities: ['sen', 'end'] }
  ];

  var ACTIONS = [
    { id: 'train', name: '修行' },
    { id: 'work', name: '仕事' },
    { id: 'social', name: '交流' },
    { id: 'rest', name: '休養' }
  ];
  var ACTION_POINTS = 10;

  /* ===================================================================
   * 調整用の数値（シミュレーションで決める）
   * =================================================================== */
  var TUNING = {
    growthBase: 2.3,          // 人間の1年あたりの基本の伸び
    trainMin: 0.35,           // 修行0でも伸びる割合
    trainSlope: 1.3,          // 修行の割合1あたり増える分
    focusMult: 1.3,           // 志の能力
    nonFocusMult: 0.92,
    mentorMult: 1.2,          // 師匠の係数
    rivalMult: 1.1,
    childStartFrac: 0.08,     // 生まれたときの現在値（素質に対する割合）
    eventChance: 0.7,         // 人間の1年あたりイベント確率
    discriminationRate: 0.05, // 差別イベント（人間換算1年あたり、普通の相性）。相性が悪いと AFFINITY.bad.discrimination 倍
    welcomeRate: 0.04,        // 主要種族の歓迎イベント
    // 死亡（人間換算年齢 e の年間死亡率）
    deathBase: 0.0006,
    deathGompA: 0.000045,
    deathGompB: 0.094,
    infantDeath: 0.012,
    childDeath: 0.0015,
    vitDeathScale: 200,       // 体力が高いと死亡率が下がる幅（大きいほど効果が小さい）
    // 老い（病気・死亡率・体調の上限）だけに使う年齢 = 人間換算年齢 × agingScale。
    // v1 の死亡の曲線は「寿命80年」向けに作ってあり、そのままだと平均寿命60の人間が平均70歳前後まで生きる。
    // 人生の段階（子ども・成人・伸び方）は人間換算年齢のまま、老いの速さだけをこの値で合わせる（sim で平均死亡年齢≒平均寿命に調整）。
    agingScale: 1.19,
    maxLifeMult: 1.5,         // 自分の寿命のこの倍率に達したら必ず老衰
    illnessBase: 0.04,
    accidentBase: 0.02
  };

  // 伸びの改善（2026-12-24 本人「2で」＝案1＋2＋3、上限1000・戦力10万。計画 plan-growth.md、案 proposals/growth/）
  //   actionAbilityBoost：行動力1回の「能力の伸び」だけにかける倍率（案1。銀貨・名声・塔の点は今のまま）
  //   longLivedPow：長命種族の伸びに (寿命/60)^longLivedPow をかける（案2。1 = 現実の時間あたりの伸びが人間と同じ。老い・寿命はそのまま）
  //   softRate・softMax：素質（cap）を超えても伸びる（案3）。超えた分の伸び = 通常 × softRate × (1 − 超えた量/(cap × softMax))、上限 cap × (1 + softMax)
  //   abilityHardMax：能力の内部の上限（12-24 本人「1」：内部240 ＝ 表示の上限。DISPLAY_ABILITY_SCALE）。これより上には伸びない
  var GROWTH = { actionAbilityBoost: 5, longLivedPow: 1, softRate: 0.3, softMax: 0.5, abilityHardMax: 240 };
  // 表示の倍率（内部 abilityHardMax ＝ 表示1万。戦力は能力の重み平均 × 表示の倍率 × 100、100万で止める）
  // 12-24 本人「1でいい」（内部240を表示の上限に）＋「数字を全部10倍」：能力の表示の上限1万・戦力の表示の上限100万
  var DISPLAY_ABILITY_MAX = 10000;
  var DISPLAY_ABILITY_SCALE = DISPLAY_ABILITY_MAX / GROWTH.abilityHardMax;
  var DISPLAY_POWER_MAX = DISPLAY_ABILITY_MAX * 100;
  function displayAbility(v) { return Math.min(DISPLAY_ABILITY_MAX, (v || 0) * DISPLAY_ABILITY_SCALE); }
  function displayPower(p) { return Math.min(DISPLAY_POWER_MAX, (p || 0) * DISPLAY_ABILITY_SCALE * 100); }
  // 今の物差しへの写し（★仮）：伸びを速くしたあと、同じ割合の人の値は約1.5倍になった（sim/growth/power-dist.js、一生の最高の戦力 1%〜99.9% で 1.45〜1.53倍）。
  //   LEGACY_MAP.toNew(v) = v × (1 + 0.5 × (v − 35)/20)（35まで1倍、55から1.5倍）。始めたばかりの強さ（12歳）は前と同じなので、低い所は変えない。
  //   ・強さを比べる相手（魔物・塔・ネームドNPC・装備のボーナス）は toNew で引き上げる（戦いは新しい値どうし）
  //   ・それ以外の判定（稼ぎ・名声・出来事の成否・病気と死亡・入門・職業・進化・結婚・技能の段階・節目・ランク）は toOld で今の物差しに直した値で判定する
  //     ＝区切りの数字は今のまま、割合もほぼ今のまま
  var LEGACY_MAP = { pivot: 35, span: 20, extra: 0.5 };
  function legacyToNew(v) {
    var L = LEGACY_MAP; if (!(v > L.pivot)) return v;
    return v * (1 + L.extra * Math.min(1, (v - L.pivot) / L.span));
  }
  function newToLegacy(v) {
    var L = LEGACY_MAP; if (!(v > L.pivot)) return v;
    var top = (L.pivot + L.span) * (1 + L.extra);
    if (v >= top) return v / (1 + L.extra);
    // v = x (1 + extra (x − pivot)/span) を x について解く
    var a = L.extra / L.span, b = 1 - L.extra * L.pivot / L.span;
    return (-b + Math.sqrt(b * b + 4 * a * v)) / (2 * a);
  }
  // 素質を超えて伸びられるいちばん上（内部の単位）
  function abilityTop(a) { return Math.min(GROWTH.abilityHardMax, Math.max(a.cap, a.cap * (1 + GROWTH.softMax))); }
  // 能力を amount だけ動かす（素質を超えた分はゆっくり、abilityTop で止める。下がるときはそのまま）。
  //   素質より上にいる人が下がる出来事にあっても、素質で切り捨てない
  function moveAbility(a, amount) {
    var top = abilityTop(a), v = a.cur;
    if (amount > 0) {
      var room = Math.max(0, a.cap - v), up = amount;
      if (up > room) {
        var over = up - room, base = Math.max(v, a.cap), span = top - a.cap;
        var f = span > 0 ? GROWTH.softRate * Math.max(0, 1 - (base - a.cap) / span) : 0;
        up = room + over * f;
      }
      v += up;
    } else v += amount;
    a.cur = clamp(v, 0, Math.max(Math.min(top, GROWTH.abilityHardMax), Math.min(a.cur, GROWTH.abilityHardMax)));
    if (a.cur > GROWTH.abilityHardMax) a.cur = GROWTH.abilityHardMax;
  }

  // 年齢（人間換算）ごとの伸びの係数
  function ageGrowthFactor(curve, e) {
    if (curve === 'luck') return e < 15 ? 0.25 : 0.12;
    if (curve === 'body') {
      if (e < 6) return 0.7;
      if (e < 12) return 1.0;
      if (e < 18) return 1.3;
      if (e < 25) return 1.15;
      if (e < 35) return 0.75;
      if (e < 45) return 0.4;
      return 0.12;
    }
    // mind
    if (e < 6) return 0.5;
    if (e < 12) return 0.95;
    if (e < 18) return 1.2;
    if (e < 30) return 1.15;
    if (e < 45) return 0.85;
    if (e < 60) return 0.5;
    return 0.2;
  }
  // 老いによる衰え（人間の1年あたり、現在値に対する割合）
  function ageDeclineRate(curve, e) {
    if (curve === 'luck') return 0;
    if (curve === 'body') return e <= 45 ? 0 : 0.0035 * (e - 45) / 5;
    return e <= 65 ? 0 : 0.003 * (e - 65) / 5;
  }

  /* ===================================================================
   * 達成点・出生点・ランク
   * =================================================================== */
  var BIRTH_WEIGHT = 0.1;
  var ACHIEVEMENT_WEIGHT = 0.9;
  var TALENT_BIRTH_CAP = 30;
  var BIRTH_MAX = 25 + 15 + TALENT_BIRTH_CAP; // 身分(最大25)+出生事情(最大15)+才能の珍しさ(上限30)
  var ACHIEVEMENT_SCALE = 140; // 功績点をこの値で割って正規化（上限なし）
  var ACHIEVEMENT_WEIGHTS = {
    event: 1.0,          // イベントで得た功績
    abilityAvg: 0.12,    // 12能力の最高到達値の平均
    abilityTop: 0.22,    // 上位3能力の最高到達値の平均
    wealth: 7,           // log10(1 + 稼いだ財産/(50 × SILVER_SCALE × EARN_SCALE))（12-20 銀貨10倍：目安も10倍にしてランクを変えない）
    // 12-20 ⚠A 本人決定「目安2,500」：目安も × EARN_SCALE（2,500）にしてランクをほぼ変えない（B以上約9.0%・A約2.5%・S約0.9%）。
    //   × EARN_SCALE をやめる（500 のまま）と、稼ぎが5倍になった分だけ財産の点が上がり、ランクが上にずれる（proposals/earn-x5-treasury-report.md）
    wealthUnit: 50 * SILVER_SCALE * EARN_SCALE,
    fame: 2.2,           // sqrt(最高名声)
    friends: 0.8,        // 最高友人数（上限 FRIENDS_CAP）
    friendsCap: 25
  };

  var RANKS = ['EX', 'SSS', 'SS', 'S', 'A', 'B', 'C', 'D', 'E', 'F'];
  var RANK_TARGET_TOP = { EX: 0.00001, SSS: 0.0001, SS: 0.001, S: 0.01, A: 0.03, B: 0.10, C: 0.30, D: 0.50, E: 0.70 };
  // 前の境目（v2 の sim/simulate.js、初代だけで決めた値）：{EX:113,SSS:103.15,SS:93.3,S:83.67,A:78.75,B:71.92,C:63.59,D:57.75,E:52.05}
  // 新しい境目は sim/tuning.js --write-thresholds（ふつうの遊び方の全人生・全世代）で決めた
  // 12-18 本人「1で」：若死にしない決まり（⚠9）と身分の受け継ぎ（⚠16-4）で上位が出やすくなったため、B・A・S だけ上げて B以上10%・A以上3%・S以上1% に戻した
  //   （旧 B70.88/A77.52/S82.8、根拠 sim/results-rule9-status.json の both）。⚠EX・SSS・SS・C・D・E は測り直していない
  // 12-18 基本7種族の固有の力（混ぜ型・種族ごと）を入れて上位が出やすくなったため、B・A・S をまた測り直して 10%・3%・1% に戻した
  //   （その前 B72.25/A78.84/S83.61、根拠 sim/results-race-powers-engine.json）
  // 12-20 段階② バッチ2：進化（⑧★「測り直す」）と流派をつないで上位が出やすくなったため、B・A・S をまた測り直して 10%・3%・1% に戻した
  //   （その前 B73.29/A79.88/S84.98。根拠 sim/results-batch2.json の rank.evo_school＝進化＋流派に入るふつうの遊び方。
  //    進化だけ（流派に入らない）で測ると B74.24/A81.16/S86.45）。⚠EX・SSS・SS・C・D・E は測り直していない
  // 12-20 段階③ 工程11 まとまり④（★仮決め 工11-85、本人の確認待ち）：段階③の①〜④（職業・税・勢力・闘技大会の功績と賞金）をつないで上位が出やすくなったため、
  //   B・A・S を「同じ遊び方で段階③を外したときとの差」だけ上げて 10%・3%・1% に戻した（その前 B74.3/A81.55/S86.79。差は2つの種の平均 B+3.25/A+3.50/S+3.72、
  //   根拠 sim/stage3/results-batch4-integration.json の rank と proposals/stage3/batch4-integration.md）。⚠EX・SSS・SS・C・D・E は測り直していない（S と SS の間が0.79しかない）
  // RANK_THRESHOLDS_BEGIN (sim/simulate.js が書き換える)
  // 12-24 伸びの改善（本人「2で」＝案1＋2＋3、★仮決め）：ランクは今の物差し（newToLegacy）で数えるので B はそのまま（B以上10.0%）。
  //   上の人ほど伸びが大きく A以上4.3%・S以上2.2% になったため、A・S を「今の区切りで測った値との差」だけ上げた（A +2.41、S +3.46）。
  //   SS・SSS・EX は S より上に来るよう +16.0（SS の測った差。⚠ 標本が6人生ほどで粗い）。根拠 sim/growth/results-impl/rank-L.json と rank-gw-old.json
  //   （その前 EX109.95/SSS100.63/SS91.3/S90.51/A85.05）
  var RANK_THRESHOLDS = { EX: 125.96, SSS: 116.64, SS: 107.31, S: 93.97, A: 87.46, B: 77.55, C: 62.83, D: 57.46, E: 52.06 };
  // RANK_THRESHOLDS_END

  /* ===================================================================
   * 補助関数
   * =================================================================== */
  function getContinent(id) { for (var i = 0; i < CONTINENTS.length; i++) if (CONTINENTS[i].id === id) return CONTINENTS[i]; return null; }
  function getRace(id) { for (var i = 0; i < RACES.length; i++) if (RACES[i].id === id) return RACES[i]; return null; }
  function getAffinity(continentId, raceId) {
    var c = getContinent(continentId);
    if (!c) throw new Error('unknown continent: ' + continentId);
    if (c.mainRace === raceId) return 'main';
    if (c.badRaces.indexOf(raceId) >= 0) return 'bad';
    return 'normal';
  }
  // 一人ひとりの寿命（state.lifespan）。古い保存データ（v1）は種族の平均を使う。
  function lifespanOf(state) { return state.lifespan || getRace(state.race).lifespan; }
  // 標準正規分布の累積分布（Abramowitz & Stegun 7.1.26、誤差 1.5e-7）と、その逆関数（Acklam の近似）
  function normCdf(x) {
    var t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
    return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }
  function normInv(p) {
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
    var b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    var c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    var d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    var q, r;
    if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - 0.02425) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  // 乱数1つ（0〜1）から一人ひとりの寿命を作る：±LIFESPAN_VARIATION で切った正規分布（逆関数法なので乱数はちょうど1つ）
  function lifespanFromDraw(avg, u) {
    var z = LIFESPAN_VARIATION / LIFESPAN_SD, lo = normCdf(-z), hi = normCdf(z);
    var p = clamp(lo + (hi - lo) * u, 1e-12, 1 - 1e-12);
    var x = clamp(normInv(p) * LIFESPAN_SD, -LIFESPAN_VARIATION, LIFESPAN_VARIATION);
    return clamp(Math.max(1, Math.round(avg * (1 + x))), Math.round(avg * (1 - LIFESPAN_VARIATION)), Math.round(avg * (1 + LIFESPAN_VARIATION)));
  }
  function drawLifespan(raceId, rng) { return lifespanFromDraw(getRace(raceId).lifespan, rnd(rng)); }
  // 成人の儀を済ませたか（済んだら子ども扱いの計算をやめる。⚠ 解釈：伸びの年齢曲線は今までどおり人間換算年齢のまま）
  function isAdult(state) { return !!state.path; }
  function timeScale(state) { return BASE_LIFESPAN / lifespanOf(state); } // k
  function eqAge(state) { return state.age * timeScale(state); }          // 人間換算年齢
  function raceGrowthSpeed(raceId) { var v = RACE_GROWTH_SPEED[raceId]; return typeof v === 'number' ? v : 1; }
  function raceInheritanceBonus(raceId) { var v = RACE_INHERITANCE_BONUS[raceId]; return typeof v === 'number' ? v : 1; }
  // 判定に使う能力の値（今の物差しに直した値、newToLegacy）。戦いは state.abilities の生の値を使う
  function cur(state, id) { return newToLegacy(state.abilities[id].cur); }
  function avgOf(state, ids) { var t = 0; for (var i = 0; i < ids.length; i++) t += newToLegacy(state.abilities[ids[i]].cur); return t / ids.length; }

  function raceCapMult(race, id) {
    if (race.high.indexOf(id) >= 0) return 1 + RACE_HIGH.capBudget / race.high.length;
    if (race.low.indexOf(id) >= 0) return 1 - RACE_LOW.capBudget / race.low.length;
    return 1;
  }
  function raceGrowthMult(race, id) {
    var m = race.growthAll || 1;
    if (race.high.indexOf(id) >= 0) m *= 1 + RACE_HIGH.growthBudget / race.high.length;
    if (race.low.indexOf(id) >= 0) m *= 1 - RACE_LOW.growthBudget / race.low.length;
    return m;
  }

  function addLog(state, text) { state.log.push({ age: state.age, text: text }); }
  function hasFlag(state, f) { return state.flags.indexOf(f) >= 0; }
  function setFlag(state, f) { if (!hasFlag(state, f)) state.flags.push(f); }

  function gain(state, id, amount) {
    var a = state.abilities[id];
    moveAbility(a, amount);
    if (a.cur > a.peak) a.peak = a.cur;
  }
  function addMoney(state, amount) {
    state.money = Math.max(0, state.money + amount);
    if (state.money > state.peakMoney) state.peakMoney = state.money;
  }
  // raw = true のとき固有の力（職人の誇り）をかけない（生まれたときの名声など）
  function addFame(state, amount, raw) {
    var fp = !raw && amount > 0 ? racePower(state, 'fame') : null;
    if (fp) amount *= 1 + fp.value;
    state.fame = Math.max(0, state.fame + amount);
    if (state.fame > state.peakFame) state.peakFame = state.fame;
  }
  function addFriends(state, n) {
    state.friends = Math.max(0, state.friends + n);
    if (state.friends > state.peakFriends) state.peakFriends = state.friends;
  }
  function addAch(state, pts) { state.achievement += pts; }
  function hurt(state, amount) { state.health = clamp(state.health - amount, 0, 100); }
  // 能力判定。成功確率は 0.5 + (能力 - 難しさ)/60（5%〜95%）
  function check(state, ids, difficulty, rng) {
    var v = avgOf(state, ids);
    return rnd(rng) < clamp(0.5 + (v - difficulty) / 60, 0.05, 0.95);
  }
  function bestWork(state) {
    var best = null, bv = -1;
    for (var i = 0; i < WORK_KINDS.length; i++) {
      var w = WORK_KINDS[i], v = avgOf(state, w.abilities);
      if (state.path) {
        var p = getPath(state.path);
        if (p && p.focus.indexOf(w.abilities[0]) >= 0) v *= 1.08;
      }
      if (v > bv) { bv = v; best = w; }
    }
    return { kind: best, value: bv };
  }
  function getPath(id) { for (var i = 0; i < PATHS.length; i++) if (PATHS[i].id === id) return PATHS[i]; return null; }
  function abilityName(id) { return ABILITY_BY_ID[id].name; }
  function fmt(n) { return Math.round(n); }

  /* ===================================================================
   * 名前（音節表から作るオリジナルの名前）
   * =================================================================== */
  var NAME_SYLLABLES = {
    human: ['ア', 'レ', 'カ', 'イ', 'ル', 'ミ', 'ナ', 'ト', 'セ', 'リ', 'オ', 'ユ', 'ハ', 'ロ', 'エ', 'サ'],
    elf: ['フィ', 'リ', 'エ', 'ル', 'シ', 'ア', 'ネ', 'ウィ', 'ラ', 'セ', 'ミ', 'ティ', 'ノ'],
    dwarf: ['ゴ', 'ル', 'ド', 'バ', 'グ', 'ム', 'ブ', 'ロ', 'ガ', 'ト', 'ダ', 'ボ'],
    beast: ['ガ', 'ル', 'ロ', 'ウ', 'ジャ', 'キ', 'バ', 'ラ', 'ザ', 'ク', 'タ', 'ヤ'],
    dragon: ['ヴァ', 'ド', 'ラ', 'グ', 'ズ', 'オ', 'ル', 'ギ', 'ヴォ', 'ハ', 'ゼ', 'カ'],
    demon: ['ネ', 'ヴィ', 'ザ', 'ル', 'モ', 'デ', 'ク', 'シ', 'ス', 'メ', 'ヨ', 'イ'],
    winged: ['セ', 'ラ', 'フィ', 'ア', 'ソ', 'ル', 'ティ', 'エ', 'ノ', 'ミ', 'ハ', 'リ']
  };
  var NAME_ENDINGS = {
    male: ['ス', 'ド', 'ン', 'ル', 'ク', 'ト', 'オ', 'ム'],
    female: ['ア', 'ナ', 'エ', 'リ', 'ネ', 'ラ', 'ミ', 'シャ']
  };
  var FAMILY_SYLLABLES = ['ヴェ', 'ル', 'ト', 'ア', 'グ', 'ラ', 'シ', 'オ', 'マ', 'ベ', 'ノ', 'ハ', 'ス', 'カ', 'デ', 'リ'];
  var FAMILY_ENDINGS = ['ン', 'ル', 'ト', 'ド', 'ス', 'ネ', 'ア', 'ク'];

  function makeName(rng, race, sex) {
    var syl = NAME_SYLLABLES[race] || NAME_SYLLABLES.human;
    var n = randInt(rng, 1, 2), s = '';
    for (var i = 0; i < n; i++) s += pick(rng, syl);
    return s + pick(rng, NAME_ENDINGS[sex]);
  }
  function makeFamilyName(rng) {
    var n = randInt(rng, 2, 3), s = '';
    for (var i = 0; i < n; i++) s += pick(rng, FAMILY_SYLLABLES);
    return s + pick(rng, FAMILY_ENDINGS);
  }

  /* ===================================================================
   * キャラクター作成
   * =================================================================== */
  function rollTalent(rng) {
    var lv = pickWeighted(rng, TALENT_LEVELS, function (t) { return t.weight; });
    return TALENT_LEVELS.indexOf(lv);
  }

  function createCharacter(opts, rng) {
    if (!opts || !getContinent(opts.continent)) throw new Error('unknown continent: ' + (opts && opts.continent));
    var race = getRace(opts.race);
    if (!race) throw new Error('unknown race: ' + opts.race);
    var aff = getAffinity(opts.continent, opts.race);
    var affD = AFFINITY[aff];
    var sex = rnd(rng) < 0.5 ? 'male' : 'female';
    if (opts.sex === 'male' || opts.sex === 'female') sex = opts.sex;

    var statusIdx = STATUSES.indexOf(pickWeighted(rng, STATUSES, function (s, i) {
      return s.weight * Math.pow(affD.statusShift, i - STATUS_COMMONER);
    }));
    // ⚠16-4（12-18 本人決定）：子孫に移るときは親の身分をそのまま受け継ぐ（opts.status）。抽選の乱数は引いたまま捨てる（ほかの乱数の順番を変えないため）。
    // 出生事情・最初の所持金・名声は受け継いだ身分で決まる。
    if (typeof opts.status === 'number' && STATUSES[opts.status]) statusIdx = opts.status;
    var family = pickWeighted(rng, FAMILIES, function (f) { return f.weight; });
    if (opts.family) {
      family = getFamily(opts.family);
      if (!family) throw new Error('unknown family: ' + opts.family);
    }
    var circ = pickWeighted(rng, BIRTH_CIRCUMSTANCES, function (c) {
      return (c.maxStatus !== undefined && statusIdx > c.maxStatus) ? 0 : c.weight;
    });

    var talents = {};
    ABILITY_IDS.forEach(function (id) { talents[id] = rollTalent(rng); });
    (circ.talentUp || []).forEach(function (t) {
      var id = t;
      if (t === 'random') id = pick(rng, ABILITY_IDS);
      else if (t === 'body') id = pick(rng, ['str', 'agi', 'end', 'vit']);
      talents[id] = Math.min(TALENT_LEVELS.length - 1, talents[id] + (t === 'random' ? 2 : 1));
    });

    var abilities = {};
    ABILITY_IDS.forEach(function (id) {
      var cap = TALENT_LEVELS[talents[id]].cap * raceCapMult(race, id);
      var c = cap * TUNING.childStartFrac;
      abilities[id] = { cap: Math.round(cap * 10) / 10, cur: c, peak: c };
    });

    var st = STATUSES[statusIdx];
    var genName = makeName(rng, race.id, sex), genFamily = makeFamilyName(rng), genYear = randInt(rng, 1080, 1320);
    var state = {
      version: ENGINE_VERSION,
      // プレイヤーの名前は転生・子孫でも同じ（playerName）。指定がなければ（NPC・シミュレーション）音表から作る。
      playerName: opts.playerName || null,
      name: opts.playerName || genName,
      familyName: opts.familyName || genFamily, // 子孫は親の家名を継ぐ
      sex: sex,
      continent: opts.continent,
      race: race.id,
      affinity: aff,
      birthYear: typeof opts.birthYear === 'number' ? opts.birthYear : genYear, // 塔暦
      lifespan: 0,                 // 一人ひとりの寿命（下で決める）
      generation: opts.generation || 1,   // 継承の世代（継承なしの一生 = 1、その子 = 2 ...）
      lifeNumber: opts.lifeNumber || 1,   // そのプレイヤーの何回目の人生か
      inheritance: null,
      married: false,
      spouse: null,
      children: [],
      inventory: {},              // 持ち物 { アイテムid: 個数 }（成長の秘薬など）
      nearDeath: false,
      birthStatus: statusIdx,
      status: statusIdx,
      family: family.id,
      circumstance: circ.id,
      talents: talents,
      abilities: abilities,
      age: 0,
      money: 0,
      startMoney: 0,
      peakMoney: 0,
      silverScale: SILVER_SCALE,  // 銀貨の倍率の印（12-20 決B。これがない・小さい前のデータは migrateSilver で直す）
      fame: 0,
      peakFame: 0,
      friends: 0,
      peakFriends: 0,
      health: circ.health || 100,
      path: null,
      mentorYears: family.mentorUntil ? family.mentorUntil : 0, // 人間換算年数
      rivalYears: 0,
      eventClock: 0,
      nextEventGap: 1 / TUNING.eventChance,
      friendMeter: 0,
      affinityClock: 0,
      achievement: 0,
      flags: [],
      alive: true,
      deathAge: null,
      deathCause: null,
      pendingEvent: null,
      lastWork: null,
      log: []
    };
    var startMoney = Math.round(st.money * family.moneyMult) + (circ.money || 0);
    addMoney(state, startMoney);
    state.startMoney = state.money;
    ledgerAddMut(state, opts.continent, 'out', 'birth', state.money); // 生まれの家の銀貨はNPCの親が出す＝大陸の金庫から（段階②）
    addFame(state, st.fame + (circ.fame || 0), true);
    addFriends(state, family.friends + (circ.friends || 0));
    var bonus = {};
    [family.bonus || {}, circ.bonus || {}].forEach(function (b) { for (var k in b) bonus[k] = (bonus[k] || 0) + b[k]; });
    for (var k in bonus) {
      abilities[k].cap = Math.round((abilities[k].cap + bonus[k]) * 10) / 10;
      gain(state, k, bonus[k]);
    }

    var cont = getContinent(opts.continent);
    var fullName = state.name + '・' + state.familyName;
    addLog(state, towerYearText(state.birthYear) + '、' + cont.name + 'で' + race.name + 'の' + st.name + 'の家に' +
      (sex === 'male' ? '男の子' : '女の子') + 'として生まれる。名は' + fullName + '。');
    addLog(state, '家族：' + family.name + '。' + (circ.id !== 'normal' ? '出生事情：' + circ.name + '。' : ''));
    if (aff === 'bad') addLog(state, race.name + 'には' + cont.name + 'の暮らしはなじみにくい（' + cont.badReason + '）。');
    if (aff === 'main') addLog(state, cont.name + 'は' + race.name + 'の故郷の大陸。周りに温かく迎えられる。');
    var gifted = ABILITY_IDS.filter(function (id) { return talents[id] >= 8; });
    if (gifted.length) addLog(state, gifted.map(abilityName).join('・') + 'に並外れた才能を秘めている。');
    // 一人ひとりの寿命：±LIFESPAN_VARIATION で切った正規分布。最後に引くのは、ほかの乱数の順番を変えないため（指定があっても1つ引く）。
    var lsDraw = rnd(rng);
    state.lifespan = typeof opts.lifespan === 'number' && opts.lifespan > 0 ? opts.lifespan : lifespanFromDraw(race.lifespan, lsDraw);
    return state;
  }
  function getFamily(id) { for (var i = 0; i < FAMILIES.length; i++) if (FAMILIES[i].id === id) return FAMILIES[i]; return null; }

  /* ===================================================================
   * イベント表（段階①）
   * eligible: e=人間換算年齢。once=一生に一度。options があれば選択肢つき（pendingEvent）。
   * effect / option.effect は state を書き換え、ログ用の文を返す。
   * =================================================================== */
  function isChild(e) { return e < 15; }

  var EVENTS = [
    // ---- 日常 ----
    { id: 'new_friend', cat: 'daily', title: '友人ができる', weight: 10, minE: 5,
      effect: function (s) { addFriends(s, 1); gain(s, 'cha', 1.5); addAch(s, 0.5); return '気の合う友人ができた。'; } },
    { id: 'child_play', cat: 'daily', title: '野原の遊び', weight: 8, minE: 3, maxE: 13,
      effect: function (s) { gain(s, 'agi', 2); gain(s, 'vit', 1.5); addFriends(s, 1); return '近所の子どもたちと日が暮れるまで駆け回った。'; } },
    { id: 'first_love', cat: 'daily', title: '初めての恋心', weight: 5, minE: 13, maxE: 30, once: true,
      text: '胸が高鳴る相手ができた。どうする？',
      options: [
        { label: '想いを伝える', auto: 1, effect: function (s, rng) {
          if (check(s, ['cha'], 35, rng)) { addFriends(s, 1); gain(s, 'cha', 2); addAch(s, 1.5); return '想いを伝え、かけがえのない時間を過ごした。'; }
          gain(s, 'wil', 2); return '想いは届かなかったが、少し強くなれた。'; } },
        { label: '胸にしまっておく', auto: 1, effect: function (s) { gain(s, 'wil', 1.5); return '想いを胸にしまい、日々に打ち込んだ。'; } }
      ] },
    { id: 'lost_purse', cat: 'daily', title: '財布をなくす', weight: 5, minE: 10,
      effect: function (s) { var l = Math.min(s.money, 4 * SILVER_SCALE + s.money * 0.04); addMoney(s, -l); return '市場で財布をなくし、銀貨' + fmt(l) + '枚を失った。'; } },
    { id: 'found_coins', cat: 'daily', title: '落とし物の銀貨', weight: 5, minE: 8,
      text: '道端で銀貨の詰まった小袋を拾った。',
      options: [
        { label: '持ち主を探して届ける', auto: 1.2, effect: function (s, rng) { addFame(s, 2); addFriends(s, rnd(rng) < 0.5 ? 1 : 0); addAch(s, 1); return '持ち主に届け、正直者だと評判になった。'; } },
        { label: '自分のものにする', auto: 0.8, effect: function (s, rng) { addMoney(s, (10 + randInt(rng, 0, 20)) * SILVER_SCALE * EARN_SCALE); return '銀貨をこっそり懐に入れた。'; } }
      ] },
    { id: 'family_sick', cat: 'daily', title: '家族が病に倒れる', weight: 4, minE: 10, maxE: 60,
      cond: function (s) { return s.family !== 'orphan'; },
      text: '家族が重い病に倒れた。',
      options: [
        { label: 'つきっきりで看病する', auto: 1, effect: function (s) { hurt(s, 8); gain(s, 'wil', 2); addAch(s, 1); return '寝る間も惜しんで看病し、家族は持ち直した。'; } },
        { label: '薬代を稼ぐために働く', auto: 1, effect: function (s) { addMoney(s, -Math.min(s.money, 15 * SILVER_SCALE)); gain(s, 'end', 1); return '働いて薬代をまかなった。'; } }
      ] },
    { id: 'long_rain', cat: 'daily', title: '長雨', weight: 3, minE: 0,
      effect: function (s) { var l = Math.min(s.money, 3 * SILVER_SCALE + s.money * 0.04); addMoney(s, -l); return '長雨で暮らしが苦しくなった。'; } },
    { id: 'stray_animal', cat: 'daily', title: '迷い込んだ動物', weight: 4, minE: 5, maxE: 70,
      text: '傷ついた小さな獣が家の前に迷い込んできた。',
      options: [
        { label: '手当てして育てる', auto: 1.2, effect: function (s) { addMoney(s, -Math.min(s.money, 3 * SILVER_SCALE)); gain(s, 'sen', 2); gain(s, 'luk', 1); return '獣は元気になり、よき相棒になった。'; } },
        { label: 'そっと森へ返す', auto: 0.8, effect: function (s) { gain(s, 'wil', 1); return '獣を森へ返した。'; } }
      ] },
    { id: 'friend_parting', cat: 'daily', title: '友との別れ', weight: 4, minE: 12,
      cond: function (s) { return s.friends > 0; },
      effect: function (s) { addFriends(s, -1); gain(s, 'wil', 1); return '親しい友が遠い町へ旅立った。'; } },
    { id: 'harvest_festival', cat: 'daily', title: '収穫祭', weight: 6, minE: 6,
      text: '年に一度の収穫祭がやってきた。',
      options: [
        { label: '踊りの輪に加わる', auto: 1, effect: function (s, rng) {
          if (check(s, ['cha', 'agi'], 40, rng)) { addFame(s, 3); addFriends(s, 1); addAch(s, 1); return '見事な踊りで祭りの主役になった。'; }
          addFriends(s, 1); return '楽しく踊り、新しい知り合いができた。'; } },
        { label: '屋台を手伝う', auto: 1, effect: function (s) { addMoney(s, (8 + cur(s, 'int') * 0.2) * SILVER_SCALE * EARN_SCALE); gain(s, 'int', 1); return '屋台を手伝い、駄賃をもらった。'; } },
        { label: '静かに見物する', auto: 0.6, effect: function (s) { gain(s, 'sen', 1); hurt(s, -4); return '祭りの灯を眺めて心が和んだ。'; } }
      ] },

    // ---- 成長 ----
    { id: 'mentor', cat: 'growth', title: '師匠との出会い', weight: 4, minE: 8, maxE: 45,
      cond: function (s) { return s.mentorYears <= 0; },
      text: '腕の立つ人物が、弟子にしてやってもよいと声をかけてきた。',
      options: [
        { label: '弟子入りする', auto: 1.5, effect: function (s) { s.mentorYears = 10; addAch(s, 1); return '弟子入りし、厳しくも実りある日々が始まった。'; } },
        { label: '自分の力で励む', auto: 0.5, effect: function (s) { gain(s, 'wil', 2); return '申し出を断り、独りで励むことにした。'; } }
      ] },
    { id: 'talent_bloom', cat: 'growth', title: '才能が開花する', weight: 2, minE: 10, maxE: 50,
      effect: function (s, rng) {
        var id = pick(rng, ABILITY_IDS), a = s.abilities[id];
        a.cap = Math.round(a.cap * 1.12 * 10) / 10;
        gain(s, id, 4); addAch(s, 2);
        return abilityName(id) + 'の才能が花開き、素質が高まった。'; } },
    { id: 'old_library', cat: 'growth', title: '古い書庫', weight: 4, minE: 10,
      text: '町はずれで古い書物の詰まった書庫を見つけた。',
      options: [
        { label: '読みふける', auto: 1.2, effect: function (s) { gain(s, 'int', 3); gain(s, 'wil', 1); return '夜ごと書物を読みふけり、見識が深まった。'; } },
        { label: '書物を売り払う', auto: 0.8, effect: function (s) { addMoney(s, 20 * SILVER_SCALE * EARN_SCALE); return '古書を売り、銀貨' + (20 * SILVER_SCALE * EARN_SCALE) + '枚を得た。'; } }
      ] },
    { id: 'hard_training', cat: 'growth', title: '厳しい鍛錬', weight: 4, minE: 12, maxE: 50,
      text: '仲間内で、真冬の山ごもりの鍛錬に誘われた。',
      options: [
        { label: '最後までやり抜く', auto: 1, effect: function (s, rng) {
          if (check(s, ['wil', 'vit'], 40, rng)) { gain(s, 'str', 3); gain(s, 'end', 3); gain(s, 'wil', 2); addAch(s, 1); return '鍛錬をやり抜き、体も心もたくましくなった。'; }
          hurt(s, 10); gain(s, 'wil', 1); return '途中で体を壊してしまった。'; } },
        { label: '断る', auto: 1, effect: function () { return '鍛錬には加わらなかった。'; } }
      ] },
    { id: 'strange_dream', cat: 'growth', title: '不思議な夢', weight: 3, minE: 5,
      effect: function (s) { gain(s, 'sen', 2); gain(s, 'mag', 1.5); gain(s, 'fai', 1); return '光る塔の夢を見た。目覚めると感覚が研ぎ澄まされていた。'; } },
    { id: 'old_shrine', cat: 'growth', title: '古い祠', weight: 3, minE: 6,
      effect: function (s) { gain(s, 'fai', 2.5); gain(s, 'luk', 1); return '苔むした祠で祈ると、心が澄んだ。'; } },
    { id: 'inner_power', cat: 'growth', title: '内なる力の目覚め', weight: 2, minE: 10, maxE: 40, once: true,
      text: '体の奥で、得体の知れない力が脈打つのを感じた。',
      options: [
        { label: '力と向き合う', auto: 1, effect: function (s, rng) {
          if (check(s, ['ctl', 'wil'], 40, rng)) { gain(s, 'mag', 4); gain(s, 'ctl', 3); addAch(s, 2); return '力を受け入れ、思いのままに操れるようになった。'; }
          hurt(s, 12); return '力が暴れ、しばらく寝込んだ。'; } },
        { label: '力を封じる', auto: 1, effect: function (s) { gain(s, 'wil', 3); return '力を心の奥に封じた。'; } }
      ] },

    // ---- 仕事 ----
    { id: 'work_success', cat: 'work', title: '大仕事をやり遂げる', weight: 6, minE: 15,
      cond: function (s) { return s.lastWork && s.lastWork.share >= 0.2; },
      effect: function (s) {
        var v = bestWork(s); var m = (10 + v.value * 0.6 * (1 + s.status * 0.4)) * SILVER_SCALE * EARN_SCALE;
        addMoney(s, m); addFame(s, 2 + v.value / 25); addAch(s, 1.5 + v.value / 40);
        return v.kind.name + 'で大きな仕事をやり遂げ、銀貨' + fmt(m) + '枚の報酬を得た。'; } },
    { id: 'responsibility', cat: 'work', title: '責任ある役目', weight: 5, minE: 18, maxE: 70,
      cond: function (s) { return s.lastWork && s.lastWork.share >= 0.2 && s.status >= 1; },
      text: '仕事ぶりを見込まれ、人をまとめる役目を任されそうだ。',
      options: [
        { label: '引き受ける', auto: 1.3, effect: function (s, rng) {
          var v = bestWork(s).value;
          if (check(s, ['cha', 'int'], 38, rng) || rnd(rng) < v / 200) { addFame(s, 5); addMoney(s, (20 + v * 0.5) * SILVER_SCALE * EARN_SCALE); addAch(s, 3); return '役目を立派に果たし、皆に頼られるようになった。'; }
          addFame(s, -2); gain(s, 'wil', 1); return '慣れない役目に苦労し、評判を落とした。'; } },
        { label: '辞退する', auto: 0.7, effect: function () { return '今の仕事に専念することにした。'; } }
      ] },
    { id: 'merchant_offer', cat: 'work', title: '商人のもうけ話', weight: 4, minE: 16,
      cond: function (s) { return s.money >= 20 * SILVER_SCALE; },
      text: '流れの商人から、出資すれば倍になるという話を持ちかけられた。',
      options: [
        { label: '出資する', auto: 0.9, effect: function (s, rng) {
          var stake = Math.max(10 * SILVER_SCALE, s.money * 0.3);
          if (check(s, ['int', 'luk'], 45, rng)) { addMoney(s, stake * 0.9); addAch(s, 1); return '読みが当たり、銀貨' + fmt(stake * 0.9) + '枚もうけた。'; }
          addMoney(s, -stake); return '商人は姿を消し、銀貨' + fmt(stake) + '枚を失った。'; } },
        { label: '断る', auto: 1.1, effect: function (s) { gain(s, 'int', 1); return 'うまい話には乗らなかった。'; } }
      ] },
    { id: 'town_request', cat: 'work', title: '町からの依頼', weight: 5, minE: 14, maxE: 70,
      text: '町の世話役から頼みごとをされた。どれを引き受ける？',
      options: [
        { label: '崩れた橋の修理', auto: 1, effect: function (s, rng) { return townRequest(s, rng, ['str', 'end'], '橋の修理'); } },
        { label: '古い記録の調べもの', auto: 1, effect: function (s, rng) { return townRequest(s, rng, ['int', 'wil'], '調べもの'); } },
        { label: '夜の見回り', auto: 1, effect: function (s, rng) { return townRequest(s, rng, ['sen', 'agi'], '見回り'); } },
        { label: '病人のための祈り', auto: 1, effect: function (s, rng) { return townRequest(s, rng, ['fai', 'mag'], '祈り'); } }
      ] },
    { id: 'work_mistake', cat: 'work', title: '仕事のしくじり', weight: 4, minE: 15,
      cond: function (s) { return s.lastWork && s.lastWork.share > 0; },
      effect: function (s, rng) {
        if (check(s, ['wil'], 35, rng)) { gain(s, 'wil', 1); return '仕事でしくじったが、落ち着いて立て直した。'; }
        addFame(s, -1); addMoney(s, -Math.min(s.money, 10 * SILVER_SCALE)); return '仕事で大きくしくじり、弁償することになった。'; } },
    { id: 'skill_contest', cat: 'work', title: '腕比べの大会', weight: 4, minE: 14, maxE: 60,
      text: '町の広場で、腕に覚えのある者が競う大会が開かれる。',
      options: [
        { label: '出場する', auto: 1, effect: function (s, rng) {
          var v = bestWork(s).value;
          if (rnd(rng) < clamp((v - 35) / 70 + cur(s, 'luk') / 400, 0.03, 0.85)) { addFame(s, 6 + v / 15); addMoney(s, 30 * SILVER_SCALE * EARN_SCALE); addAch(s, 3); return bestWork(s).kind.name + 'の腕前で優勝し、名が知れ渡った。'; }
          addFame(s, 1); return '健闘したが、優勝は逃した。'; } },
        { label: '見送る', auto: 0.6, effect: function () { return '大会は見物するだけにした。'; } }
      ] },

    // ---- 社会・差別・身分 ----
    { id: 'harsh_words', cat: 'social', title: '心ない言葉', weight: 3, minE: 8, discrimination: true,
      text: function (s) { return '「' + getRace(s.race).name + 'のくせに」と、よそ者扱いする声を浴びせられた。'; },
      options: [
        { label: '堂々と言い返す', auto: 1, effect: function (s, rng) {
          if (check(s, ['cha', 'wil'], 40, rng)) { addFame(s, 2); gain(s, 'wil', 2); return '堂々とした態度に、周りの見る目が変わった。'; }
          hurt(s, 4); return '言い争いになり、居心地が悪くなった。'; } },
        { label: 'ぐっと耐える', auto: 1, effect: function (s) { gain(s, 'wil', 2); hurt(s, 3); return '悔しさをこらえ、心を強く持った。'; } }
      ] },
    { id: 'turned_away', cat: 'social', title: '門前払い', weight: 3, minE: 12, discrimination: true,
      effect: function (s) { addMoney(s, -Math.min(s.money, 4 * SILVER_SCALE)); gain(s, 'wil', 1); return '種族を理由に店や宿から断られ、遠くの宿まで歩いた。'; } },
    { id: 'unfair_wage', cat: 'social', title: '不当な扱い', weight: 2, minE: 15, discrimination: true,
      cond: function (s) { return s.lastWork && s.lastWork.share > 0; },
      effect: function (s) { addMoney(s, -Math.min(s.money, 8 * SILVER_SCALE)); gain(s, 'wil', 1); return 'よそ者だからと給金を値切られた。'; } },
    { id: 'homeland_welcome', cat: 'social', title: '同胞の歓迎', weight: 2, minE: 10, affinity: ['main'],
      effect: function (s) { addFriends(s, 1); return '同じ種族の仲間たちに温かく迎えられた。'; } },
    { id: 'epidemic', cat: 'social', title: '疫病の流行', weight: 2, minE: 0,
      effect: function (s, rng) {
        if (check(s, ['vit'], 40, rng)) return '町で疫病がはやったが、うまく逃れた。';
        hurt(s, 25); return '町で疫病がはやり、自分もかかって寝込んだ。'; } },
    { id: 'robbed', cat: 'social', title: '盗賊の襲撃', weight: 3, minE: 12,
      effect: function (s, rng) {
        if (check(s, ['agi', 'sen'], 40, rng)) { gain(s, 'agi', 1); return '夜道で盗賊に狙われたが、気配を察して逃げ切った。'; }
        var l = Math.min(s.money, 10 * SILVER_SCALE + s.money * 0.15); addMoney(s, -l); hurt(s, 6); return '盗賊に襲われ、銀貨' + fmt(l) + '枚を奪われた。'; } },
    { id: 'rival', cat: 'social', title: '好敵手の出現', weight: 4, minE: 12, maxE: 45,
      cond: function (s) { return s.rivalYears <= 0; },
      text: '何かと張り合ってくる同年代の相手が現れた。',
      options: [
        { label: '競い合う', auto: 1.2, effect: function (s) { s.rivalYears = 8; addAch(s, 0.5); return '負けじと腕を磨く日々が始まった。'; } },
        { label: '手を組む', auto: 1, effect: function (s) { addFriends(s, 2); gain(s, 'cha', 1.5); return '張り合うより手を組み、心強い仲間になった。'; } },
        { label: '相手にしない', auto: 0.5, effect: function (s) { gain(s, 'wil', 1); return '気にせず自分の道を進んだ。'; } }
      ] },
    { id: 'banquet', cat: 'social', title: '宴への招待', weight: 4, minE: 15,
      cond: function (s) { return s.status >= 3 || s.fame >= 25; },
      text: '名家の宴に招かれた。',
      options: [
        { label: '出席する', auto: 1.2, effect: function (s, rng) {
          if (check(s, ['cha'], 45, rng)) { addFame(s, 4); addFriends(s, 2); addAch(s, 1.5); return '宴で人々を魅了し、顔が広くなった。'; }
          addMoney(s, -Math.min(s.money, 10 * SILVER_SCALE)); return '宴では目立たず、衣装代だけがかかった。'; } },
        { label: '欠席する', auto: 0.8, effect: function () { return '宴には顔を出さなかった。'; } }
      ] },
    { id: 'freedom', cat: 'social', title: '自由への道', weight: 6, minE: 14,
      cond: function (s) { return s.status === 0; },
      text: '奴隷の身から抜け出す機会が訪れた。',
      options: [
        { label: '主人に尽くして解放を願う', auto: 1, effect: function (s, rng) {
          if (check(s, ['wil', 'cha'], 35, rng)) { s.status = 1; addAch(s, 4); return '長年の働きが認められ、自由の身になった。'; }
          gain(s, 'wil', 2); return '願いは聞き入れられなかった。'; } },
        { label: '夜陰にまぎれて逃げる', auto: 1, effect: function (s, rng) {
          if (check(s, ['agi', 'luk'], 40, rng)) { s.status = 1; addAch(s, 4); return '追っ手を振り切り、自由をつかんだ。'; }
          hurt(s, 20); return '捕まって罰を受けた。'; } }
      ] },
    { id: 'promotion', cat: 'social', title: '取り立て', weight: 4, minE: 18,
      cond: function (s) { return s.status >= 1 && s.status <= 3 && s.fame >= 15 + s.status * 15; },
      effect: function (s) { s.status += 1; addAch(s, 5); addFame(s, 3);
        return '名声が認められ、' + STATUSES[s.status].name + 'の身分に取り立てられた。'; } },
    { id: 'lucky_find', cat: 'social', title: '思わぬ幸運', weight: 3, minE: 8,
      effect: function (s, rng) {
        if (rnd(rng) < 0.3 + cur(s, 'luk') / 120) { var m = (15 + randInt(rng, 0, 40)) * SILVER_SCALE * EARN_SCALE; addMoney(s, m); addAch(s, 1); return '古井戸の底で古い金貨を見つけ、銀貨' + m + '枚になった。'; }
        gain(s, 'luk', 1); return '四つ葉の草を見つけた。何かいいことがありそうだ。'; } },
    { id: 'accident', cat: 'social', title: '思わぬけが', weight: 3, minE: 4,
      effect: function (s, rng) {
        if (check(s, ['end', 'agi'], 35, rng)) return '崖から足を踏み外したが、軽いすり傷で済んだ。';
        hurt(s, 15); return '崖から落ちて大けがをした。'; } },
    { id: 'tower_festival', cat: 'social', title: '塔の祭り', weight: 4, minE: 6,
      text: function (s) { return getContinent(s.continent).tower + 'をたたえる祭りが開かれる。'; },
      options: [
        { label: '塔の下の奉納試合を見る', auto: 1, effect: function (s) { gain(s, 'str', 1); gain(s, 'agi', 1); addFriends(s, 1); return '奉納試合に胸が熱くなり、見知らぬ人と語り合った。'; } },
        { label: '灯籠流しに願いをかける', auto: 1, effect: function (s) { gain(s, 'fai', 2); gain(s, 'luk', 1); return '灯籠に願いをこめた。'; } }
      ] },
    { id: 'teach_young', cat: 'social', title: '若者を導く', weight: 4, minE: 50,
      effect: function (s) {
        var v = bestWork(s); addFame(s, 1 + v.value / 30); addFriends(s, 1); addAch(s, 1 + v.value / 50);
        return '若者たちに' + v.kind.name + 'の心得を教え、慕われた。'; } },

    // ---- 大陸ごとの出来事（どの大陸も期待値がほぼ同じになるようにしている） ----
    { id: 'aldia_parade', cat: 'continent', title: '騎士団の行進', weight: 3, minE: 6, continents: ['aldia'],
      effect: function (s, rng) {
        if (check(s, ['wil', 'cha'], 40, rng)) { addFame(s, 2); addAch(s, 1.2); return '王都を進む騎士団の行進で、旗持ちの手伝いに選ばれた。'; }
        gain(s, 'wil', 1.5); return '王都を進む騎士団の行進を見て、胸を躍らせた。'; } },
    { id: 'silvan_spirit', cat: 'continent', title: '森の精霊', weight: 3, minE: 5, continents: ['silvan'],
      effect: function (s, rng) {
        if (check(s, ['sen', 'luk'], 40, rng)) { gain(s, 'sen', 2); addFame(s, 1); addAch(s, 1.2); return '大森林の奥で精霊に導かれ、迷い人を村へ連れ帰った。'; }
        gain(s, 'sen', 1.5); return '大森林の奥で、淡く光る精霊と目が合った。'; } },
    { id: 'grant_vein', cat: 'continent', title: '鉱脈の発見', weight: 3, minE: 12, continents: ['grant'],
      effect: function (s, rng) {
        if (check(s, ['end', 'luk'], 40, rng)) { addMoney(s, 15 * SILVER_SCALE * EARN_SCALE); addAch(s, 1.2); return '坑道で新しい鉱脈を掘り当て、分け前を得た。'; }
        gain(s, 'str', 1.5); return '一日じゅう坑道を掘ったが、何も出なかった。'; } },
    { id: 'zarga_hunt', cat: 'continent', title: '部族の大狩り', weight: 3, minE: 12, continents: ['zarga'],
      text: '部族総出の大狩りに加わる日が来た。',
      options: [
        { label: '先陣を切る', auto: 1, effect: function (s, rng) {
          if (check(s, ['agi', 'str'], 40, rng)) { addFame(s, 2); addAch(s, 1.5); return '大物を仕留め、部族で一目置かれるようになった。'; }
          hurt(s, 10); return '獲物の角に突かれ、けがをした。'; } },
        { label: '後方で獲物を運ぶ', auto: 1, effect: function (s) { gain(s, 'end', 1.5); addFriends(s, 1); addAch(s, 0.5); return '黙々と獲物を運び、仲間に感謝された。'; } }
      ] },
    { id: 'valka_eruption', cat: 'continent', title: '火山の目覚め', weight: 3, minE: 6, continents: ['valka'],
      effect: function (s, rng) {
        if (check(s, ['end', 'sen'], 40, rng)) { addMoney(s, 15 * SILVER_SCALE * EARN_SCALE); addAch(s, 1.2); return '火山が火を噴いたあと、冷えた溶岩から珍しい火の石を拾った。'; }
        hurt(s, 6); return '火山の灰で喉を痛めた。'; } },
    { id: 'necroa_night', cat: 'continent', title: '長き夜', weight: 3, minE: 8, continents: ['necroa'],
      effect: function (s, rng) {
        if (check(s, ['ctl', 'wil'], 40, rng)) { addFame(s, 1); addFriends(s, 1); addAch(s, 1.2); return '日の昇らない長き夜に、灯を守って近所の人々を励ました。'; }
        gain(s, 'wil', 1.5); return '日の昇らない長き夜を、灯ひとつで耐え抜いた。'; } },
    { id: 'celest_gale', cat: 'continent', title: '空島の大風', weight: 3, minE: 6, continents: ['celest'],
      effect: function (s, rng) {
        if (check(s, ['agi', 'sen'], 40, rng)) { addFame(s, 2); addAch(s, 1.2); return '島々を渡る大風を読み、取り残された船を導いた。'; }
        hurt(s, 6); return '大風にあおられ、島の岩場で転んだ。'; } }
  ];

  /* ---- 12-24 続きの出来事（本人「1 印と続き」。文と数字は ⚠ 仮） ----
   * after：{ ev: 前の出来事, o: 選んだ番号, min: 何年後から（人間換算） }。min 年たつと起きやすくなり、同じ人生で1回だけ
   * mark：{ trust か rumor, from か to }。信用・うわさがそこまで動くと起きる（1回だけ）
   * 印は state.marks = { ch: { 出来事id: [番号, 選んだときの人間換算年齢] }, trust: 信用, rumor: うわさ }（どちらも −100〜100、その人の人生の中だけ） */
  var STORY_WEIGHT = 25;
  function addTrust(s, n) { var m = marksOf(s); m.trust = Math.max(-100, Math.min(100, m.trust + n)); }
  function addRumor(s, n) { var m = marksOf(s); m.rumor = Math.max(-100, Math.min(100, m.rumor + n)); }
  function marksOf(s) { return s.marks || (s.marks = { ch: {}, trust: 0, rumor: 0 }); }
  function pay(s, n) { addMoney(s, -Math.min(s.money, n * SILVER_SCALE)); }
  function earn(s, n) { addMoney(s, n * SILVER_SCALE * EARN_SCALE); }
  var STORIES = [
    { id: 'st_purse_thanks', cat: 'daily', title: '小袋の持ち主', after: { ev: 'found_coins', o: 0, min: 2 }, text: '昔、銀貨の小袋を届けた相手が訪ねてきた。',
      options: [
        { label: '礼を受け取る', auto: 1, effect: function (s) { earn(s, 20); return 'あのときの礼にと、銀貨を手渡された。'; } },
        { label: '仕事を紹介してもらう', auto: 1, effect: function (s) { addFriends(s, 1); addFame(s, 2); addAch(s, 1); return '人のつながりが広がり、名も少し知られた。'; } }] },
    { id: 'st_purse_owner', cat: 'daily', title: '落とし主の目', after: { ev: 'found_coins', o: 1, min: 2 }, text: '「その小袋、私のものでは？」昔拾った銀貨の持ち主に呼び止められた。',
      options: [
        { label: '返して謝る', auto: 1, effect: function (s) { pay(s, 20); addTrust(s, 10); gain(s, 'wil', 2); return '銀貨を返して頭を下げた。胸のつかえが取れた。'; } },
        { label: 'しらを切る', auto: 0.8, effect: function (s, rng) { addTrust(s, -10); if (check(s, ['cha', 'int'], 40, rng)) return 'うまく言い逃れたが、後味は悪かった。'; addFame(s, -3); return '嘘が知れ渡り、評判を落とした。'; } }] },
    { id: 'st_beast_grown', cat: 'daily', title: '育てた獣', after: { ev: 'stray_animal', o: 0, min: 2 }, text: '手当てして育てた獣が、立派に大きくなった。',
      options: [
        { label: '相棒として連れ歩く', auto: 1.2, effect: function (s) { gain(s, 'sen', 2); gain(s, 'agi', 2); return '息の合った相棒と、野を駆けるようになった。'; } },
        { label: '森へ帰す', auto: 0.8, effect: function (s) { gain(s, 'wil', 2); gain(s, 'luk', 2); return '獣は何度も振り返りながら、森へ帰っていった。'; } }] },
    { id: 'st_beast_back', cat: 'daily', title: '森からの恩返し', after: { ev: 'stray_animal', o: 1, min: 2 },
      effect: function (s) { gain(s, 'luk', 2); gain(s, 'sen', 1.5); return '道に迷った夜、いつか森へ返した獣が帰り道を教えてくれた。'; } },
    { id: 'st_family_thanks', cat: 'daily', title: '家族の恩返し', after: { ev: 'family_sick', o: 0, min: 2 },
      effect: function (s) { hurt(s, -15); addAch(s, 1); return '疲れて寝込むと、昔つきっきりで看病した家族が、今度は寄り添ってくれた。'; } },
    { id: 'st_family_gap', cat: 'daily', title: '家族のわだかまり', after: { ev: 'family_sick', o: 1, min: 2 }, text: '「あのとき、そばにいてほしかった」と家族が打ち明けた。',
      options: [
        { label: '黙って話を聞く', auto: 1.2, effect: function (s) { gain(s, 'cha', 1.5); gain(s, 'wil', 1.5); return '長い話のあと、家族は少し笑った。'; } },
        { label: '薬代の話をする', auto: 0.8, effect: function (s) { gain(s, 'end', 1.5); return '必死に働いたことは伝わったが、しばらく気まずかった。'; } }] },
    { id: 'st_love_again', cat: 'daily', title: '再会', after: { ev: 'first_love', o: 0, min: 5 },
      effect: function (s) { addFriends(s, 1); gain(s, 'cha', 2); return '若い日に想いを伝えた相手と再会し、笑って昔話をした。'; } },
    { id: 'st_love_letter', cat: 'daily', title: '出さなかった手紙', after: { ev: 'first_love', o: 1, min: 5 }, text: '荷物の底から、若い日に書いて出さなかった手紙が出てきた。',
      options: [
        { label: '今から届ける', auto: 1, effect: function (s) { addFriends(s, 1); gain(s, 'cha', 1.5); return '手紙は長い時をこえて届き、あたたかい返事が来た。'; } },
        { label: '火にくべる', auto: 1, effect: function (s) { gain(s, 'wil', 2.5); return '手紙を火にくべ、前を向いた。'; } }] },
    { id: 'st_master_trial', cat: 'growth', title: '師匠の最後の試し', after: { ev: 'mentor', o: 0, min: 6 }, text: 'かつての師匠が「最後の試しだ」と勝負を持ちかけてきた。',
      options: [
        { label: '全力で挑む', auto: 1.2, effect: function (s, rng) { if (check(s, ['wil', 'end'], 45, rng)) { addAch(s, 2); addFame(s, 3); return '師匠をうならせ、一人前と認められた。'; } gain(s, 'wil', 2.5); return '力は及ばなかったが、師匠は満足そうだった。'; } },
        { label: '礼を述べて辞退する', auto: 0.8, effect: function (s) { gain(s, 'cha', 2); return '深く礼をすると、師匠は黙ってうなずいた。'; } }] },
    { id: 'st_own_way', cat: 'growth', title: '我流の道', after: { ev: 'mentor', o: 1, min: 6 },
      effect: function (s) { addAch(s, 1); addFame(s, 2); gain(s, 'wil', 2); return '独りで磨いたやり方を、教えてほしいという者が現れた。'; } },
    { id: 'st_lost_page', cat: 'growth', title: '失われたページ', after: { ev: 'old_library', o: 0, min: 2 },
      effect: function (s) { gain(s, 'int', 2.5); gain(s, 'mag', 1.5); return 'あの書庫で読んだ本の、抜けていたページを旅先で見つけた。'; } },
    { id: 'st_sold_book', cat: 'work', title: '売った本の行方', after: { ev: 'old_library', o: 1, min: 2 }, text: '昔売り払った古書が、とても貴重な物だったと分かった。',
      options: [
        { label: '買い戻す', auto: 0.8, effect: function (s) { if (s.money < 40 * SILVER_SCALE) { gain(s, 'wil', 1); return '手持ちが足りず、あきらめた。'; } pay(s, 40); gain(s, 'int', 4); return '買い戻して読みふけり、見識が深まった。'; } },
        { label: '目利きを磨く', auto: 1.2, effect: function (s) { gain(s, 'int', 1.5); gain(s, 'luk', 1); return '二度と見逃すまいと、物を見る目を鍛えた。'; } }] },
    { id: 'st_power_again', cat: 'growth', title: 'ふたたび脈打つ力', after: { ev: 'inner_power', o: 0, min: 5 }, text: '向き合ってきた内なる力が、これまでになく強く脈打つ。',
      options: [
        { label: 'さらに引き出す', auto: 1, effect: function (s, rng) { if (check(s, ['ctl', 'mag'], 45, rng)) { gain(s, 'mag', 4); addAch(s, 1.5); return '力を引き出し、自分のものにした。'; } hurt(s, 15); return '力に振り回され、倒れてしまった。'; } },
        { label: '静かに整える', auto: 1, effect: function (s) { gain(s, 'ctl', 3); return '呼吸を整え、力を静めた。'; } }] },
    { id: 'st_seal_weak', cat: 'growth', title: 'ほころぶ封', after: { ev: 'inner_power', o: 1, min: 5 }, text: '心の奥に封じたはずの力が、またうずきだした。',
      options: [
        { label: '今度こそ受け入れる', auto: 1, effect: function (s) { gain(s, 'mag', 3); gain(s, 'wil', 1); return '恐れずに手を伸ばすと、力はおだやかに応えた。'; } },
        { label: '封じ直す', auto: 1, effect: function (s) { gain(s, 'wil', 3); return '祈りをこめて、封を結び直した。'; } }] },
    { id: 'st_merchant_again', cat: 'work', title: 'あの商人、ふたたび', after: { ev: 'merchant_offer', o: 0, min: 2 }, text: '昔出資した流れの商人と、町でばったり出会った。',
      options: [
        { label: '問いただす', auto: 1, effect: function (s, rng) { if (check(s, ['cha', 'wil'], 42, rng)) { earn(s, 20); return '商人はたじろぎ、銀貨を置いていった。'; } return '商人は口がうまく、煙に巻かれた。'; } },
        { label: '手を組む', auto: 0.8, effect: function (s) { addTrust(s, -5); gain(s, 'int', 2); gain(s, 'cha', 1); return '商売の裏側を学んだが、周りは眉をひそめた。'; } }] },
    { id: 'st_merchant_caught', cat: 'work', title: '捕まった商人', after: { ev: 'merchant_offer', o: 1, min: 2 },
      effect: function (s) { addTrust(s, 5); gain(s, 'int', 2); return 'いつかのもうけ話の商人が捕まった。断った自分の目は確かだったと、町で評判になった。'; } },
    { id: 'st_rival_match', cat: 'social', title: '好敵手との決着', after: { ev: 'rival', o: 0, min: 4 }, text: '長年競い合ってきた相手が、決着をつけようと言ってきた。',
      options: [
        { label: '勝負を受ける', auto: 1.3, effect: function (s, rng) { if (rnd(rng) < 0.5) { addFame(s, 4); addAch(s, 2); return '勝負に勝ち、相手と固く手を握った。'; } gain(s, 'wil', 3); return '負けたが、すがすがしい気分だった。'; } },
        { label: '友として杯を交わす', auto: 0.7, effect: function (s) { addFriends(s, 1); gain(s, 'cha', 1.5); return '勝負はお預けにして、朝まで語り合った。'; } }] },
    { id: 'st_partner_work', cat: 'work', title: '相棒の大仕事', after: { ev: 'rival', o: 1, min: 4 },
      effect: function (s) { earn(s, 15); addAch(s, 1); return '昔手を組んだ相手に誘われ、大きな仕事を2人でやり遂げた。'; } },
    { id: 'st_trusted', cat: 'social', title: '頼られる人', mark: { trust: 1, from: 30 }, text: 'もめごとの仲立ちを「あなたになら」と頼まれた。',
      options: [
        { label: '引き受ける', auto: 1.2, effect: function (s) { addFame(s, 4); addFriends(s, 1); addAch(s, 2); return '両方の話を聞き、丸くおさめた。'; } },
        { label: '断る', auto: 0.6, effect: function (s) { addTrust(s, -5); gain(s, 'wil', 1); return '荷が重いと断った。'; } }] },
    { id: 'st_doubted', cat: 'social', title: '疑いの目', mark: { trust: 1, to: -30 }, text: '町で盗みがあり、日ごろの行いから真っ先に疑われた。',
      options: [
        { label: '身の潔白を示す', auto: 1.2, effect: function (s, rng) { if (check(s, ['cha', 'int'], 42, rng)) { addTrust(s, 15); return '筋道立てて話し、疑いを晴らした。'; } addFame(s, -2); return '疑いは晴れず、冷たい目が残った。'; } },
        { label: '開き直る', auto: 0.7, effect: function (s) { addTrust(s, -10); gain(s, 'wil', 3); return '何と言われようと、背を向けて歩いた。'; } }] },
    { id: 'st_good_rumor', cat: 'social', title: '語り草', mark: { rumor: 1, from: 20 },
      effect: function (s) { addFame(s, 4); addFriends(s, 1); return '旅の語り部が、自分のうわさを歌にして広めていた。'; } },
    { id: 'st_bad_rumor', cat: 'social', title: '尾ひれのついたうわさ', mark: { rumor: 1, to: -20 }, text: '身に覚えのない悪いうわさまで、自分のしわざにされている。',
      options: [
        { label: '一人ずつ話して回る', auto: 1.2, effect: function (s) { addRumor(s, 20); gain(s, 'cha', 2); return '根気よく話して回り、うわさは静まった。'; } },
        { label: '悪名を利用する', auto: 0.7, effect: function (s) { addTrust(s, -10); earn(s, 15); return '恐れられるのをいいことに、割のいい仕事を取った。'; } }] }
  ];
  STORIES.forEach(function (x) { x.once = true; x.weight = STORY_WEIGHT; x.minE = 13; });
  EVENTS = EVENTS.concat(STORIES);
  // 今ある出来事の選び方で動く信用（ほかは0）
  var TRUST_OF = { found_coins: [10, -10], family_sick: [5, 0], responsibility: [5, 0], town_request: [3, 3, 3, 3], stray_animal: [3, 0], freedom: [5, -5] };
  // 8時間選ばないときの自動の選び方：志に合うものを選びやすくする（1.5倍）
  var LEAN = { hard_training: { martial: 0 }, old_library: { scholar: 0, trade: 1 }, found_coins: { faith: 0 }, merchant_offer: { trade: 0 }, inner_power: { mystic: 0, faith: 1 }, family_sick: { faith: 0 },
    town_request: { martial: 0, scholar: 1, free: 2, faith: 3 }, harvest_festival: { free: 0, trade: 1 }, skill_contest: { martial: 0 }, tower_festival: { martial: 0, faith: 1 }, zarga_hunt: { martial: 0 }, banquet: { trade: 0 } };
  function noteChoiceMut(state, evId, i) {
    var t = TRUST_OF[evId]; if (t && t[i]) addTrust(state, t[i]);
    if (STORIES.some(function (x) { return x.after && x.after.ev === evId; })) marksOf(state).ch[evId] = [i, Math.round(eqAge(state) * 10) / 10];
  }
  function storyReady(state, ev, e) {
    var m = state.marks; if (!m) return false;
    if (ev.after) { var c = m.ch[ev.after.ev]; return !!c && c[0] === ev.after.o && e - c[1] >= ev.after.min; }
    var v = ev.mark.trust ? m.trust : m.rumor; return ev.mark.from !== undefined ? v >= ev.mark.from : v <= ev.mark.to;
  }
  var EVENT_BY_ID = {};
  EVENTS.forEach(function (ev) { EVENT_BY_ID[ev.id] = ev; });

  function townRequest(s, rng, ids, what) {
    if (check(s, ids, 40, rng)) { addFame(s, 3); addMoney(s, 12 * SILVER_SCALE * EARN_SCALE); addAch(s, 1.5); return what + 'を見事にやり遂げ、町の人に感謝された。'; }
    gain(s, ids[0], 1); return what + 'はうまくいかなかったが、よい経験になった。';
  }

  // 成人の儀（全種族とも実年齢 COMING_OF_AGE_AGE = 12歳で必ず起きる。2026-12-17 決定）
  var COMING_OF_AGE = {
    id: 'coming_of_age', cat: 'turning', title: '成人の儀', once: true,
    text: '成人の儀を迎えた。これからどの道を志す？',
    options: PATHS.map(function (p) {
      return {
        label: p.name, pathId: p.id,
        effect: function (s) {
          s.path = p.id;
          if (p.id === 'free') { addFriends(s, 1); gain(s, 'luk', 2); }
          return '成人の儀で「' + p.name + '」を志した。';
        }
      };
    })
  };
  EVENT_BY_ID[COMING_OF_AGE.id] = COMING_OF_AGE;

  // affinityChannel=true のときは差別・歓迎のイベントだけ、false のときはそれ以外だけを選ぶ
  function eventWeight(state, ev, e, affinityChannel) {
    var isAff = !!(ev.discrimination || ev.affinity);
    if (isAff !== !!affinityChannel) return 0;
    if (ev.once && hasFlag(state, 'ev:' + ev.id)) return 0;
    if ((ev.after || ev.mark) && !storyReady(state, ev, e)) return 0; // 12-24 続きの出来事
    if (ev.minE !== undefined && e < ev.minE) return 0;
    if (ev.maxE !== undefined && e > ev.maxE) return 0;
    if (ev.continents && ev.continents.indexOf(state.continent) < 0) return 0;
    if (ev.affinity && ev.affinity.indexOf(state.affinity) < 0) return 0;
    if (ev.cond && !ev.cond(state)) return 0;
    if (ev.discrimination && state.affinity === 'main') return 0;
    return ev.weight;
  }

  function eventText(ev, state) { return typeof ev.text === 'function' ? ev.text(state) : (ev.text || ''); }

  /* ===================================================================
   * 1年の進行
   * =================================================================== */
  function normalizeChoice(choice) {
    var c = choice || {};
    var t = Math.max(0, +c.train || 0), w = Math.max(0, +c.work || 0), so = Math.max(0, +c.social || 0), r = Math.max(0, +c.rest || 0);
    var sum = t + w + so + r;
    if (sum <= 0) { t = 3; w = 3; so = 2; r = 2; sum = 10; }
    return { train: t / sum, work: w / sum, social: so / sum, rest: r / sum };
  }

  function autoChoice(state, rng) {
    var e = eqAge(state), c;
    var adult = isAdult(state);
    if (!adult && e < 6) c = { train: 2, work: 0, social: 4, rest: 4 };
    else if (!adult && e < 15) c = { train: 5, work: 1, social: 3, rest: 1 };
    else if (e < 55) c = { train: 3, work: 4, social: 2, rest: 1 };
    else if (e < 70) c = { train: 2, work: 3, social: 3, rest: 2 };
    else c = { train: 1, work: 1, social: 4, rest: 4 };
    if (state.health < 50) c.rest += 3;
    // 少しだけ揺らす（合計は ACTION_POINTS 前後）
    var keys = ['train', 'work', 'social'];
    var from = pick(rng, keys), to = pick(rng, keys);
    if (from !== to && c[from] > 0 && rnd(rng) < 0.6) { c[from] -= 1; c[to] += 1; }
    return c;
  }

  // growthMult：ログアウト中（OFFLINE_GROWTH_MULT）など、1年の伸びにまとめてかける倍率
  // abilityMult（省略可）：{ 能力id: 倍率 }（方針の得意能力など）。noDecline：老いの衰えを入れない（行動力の1回分など）
  function growAbilities(state, sh, k, e, growthMult, abilityMult, noDecline) {
    var race = getRace(state.race);
    var aff = AFFINITY[state.affinity];
    var fam = null;
    for (var i = 0; i < FAMILIES.length; i++) if (FAMILIES[i].id === state.family) fam = FAMILIES[i];
    var path = state.path ? getPath(state.path) : null;
    var trainMult = TUNING.trainMin + TUNING.trainSlope * sh.train;
    if (state.mentorYears > 0) trainMult *= TUNING.mentorMult;
    if (state.rivalYears > 0) trainMult *= TUNING.rivalMult;
    var childMult = (!isAdult(state) && fam) ? fam.childGrowth : 1;
    var xm = stage2GrowthMults(state); // 段階② バッチ2：流派の修行・師匠・進化の道の伸び
    for (var j = 0; j < ABILITIES.length; j++) {
      var ab = ABILITIES[j], a = state.abilities[ab.id];
      var g = TUNING.growthBase * ageGrowthFactor(ab.curve, e) * TALENT_LEVELS[state.talents[ab.id]].growth *
        aff.growth * raceGrowthMult(race, ab.id) * childMult;
      var tm = trainMult;
      if (ab.id === 'cha') tm = TUNING.trainMin + TUNING.trainSlope * (sh.train * 0.5 + sh.social * 0.8);
      if (path && path.focus.length) tm *= path.focus.indexOf(ab.id) >= 0 ? TUNING.focusMult : TUNING.nonFocusMult;
      g *= tm * k * raceGrowthSpeed(state.race) * Math.pow(timeScale(state), -GROWTH.longLivedPow) * (typeof growthMult === 'number' ? growthMult : 1); // 案2：長命種族
      if (abilityMult && typeof abilityMult[ab.id] === 'number') g *= abilityMult[ab.id];
      if (xm && typeof xm[ab.id] === 'number') g *= xm[ab.id];
      var dec = noDecline ? 0 : ageDeclineRate(ab.curve, e) * a.cur * k;
      if (g > 0) moveAbility(a, g);
      if (dec > 0) moveAbility(a, -dec);
      if (a.cur > a.peak) a.peak = a.cur;
    }
  }

  // 金庫の帳簿（段階② 経済の土台、12-20）：NPC・金庫とのお金の流れを state.ledger にためる。サーバーが大陸の金庫に反映して消す
  //   dir 'out' = 金庫から受け取った（給金・魔物の銀貨など）、'in' = 払った（暮らしの費用・店・秘薬など）。形は economy.js の ledgerAdd と同じ
  function ledgerAddMut(state, continent, dir, kind, amount) {
    if (!(amount > 0) || !continent) return;
    var L = state.ledger || (state.ledger = {});
    var c = L[continent] || (L[continent] = { in: {}, out: {} });
    var m = c[dir] || (c[dir] = {});
    m[kind] = Math.round(((m[kind] || 0) + amount) * 100) / 100;
  }
  // 出来事の効き目を動かし、銀貨が増えた・減った分を帳簿に書く（出来事で受け取る・払う相手はNPC＝大陸の金庫。段階②）
  function effectWithLedger(state, fn, rng) {
    var m0 = state.money, t = fn(state, rng), dm = state.money - m0;
    if (dm > 0) ledgerAddMut(state, state.continent, 'out', 'event', dm);
    else if (dm < 0) ledgerAddMut(state, state.continent, 'in', 'event', -dm);
    return t;
  }
  // wm：世界の出来事の倍率（worldModsOf の形）。成人の儀のあとは大人として働き、暮らしの費用がかかる（⚠ 前は人間換算15歳から）
  // 12-20 段階②：稼ぎ（NPCからの給金・家の支え）は大陸の金庫から、暮らしの費用は金庫へ（決10 ★）。差し引きで帳簿に書く。
  //   金庫が少ないと（wm.payoutMult < 1）、増えた分が減る
  function yearlyEconomy(state, sh, k, e, wm, s3) {
    wm = wm || NEUTRAL_WORLD;
    var st = STATUSES[state.status];
    var w = bestWork(state);
    var adult = isAdult(state);
    var workEff = adult ? 1 : (e < 12 ? 0.2 : 0.5);
    // 段階③（12-20 ★仮決め 9章4番）：職業があるときだけ、仕事の「能力の値」を職業の関係する能力 × 階級の倍率に置き換える（ないときは今のまま）
    var pv = stage3WorkValue(state), wv = pv ? pv.value : w.value;
    var workIncome = sh.work * 2.5 * workEff * (st.income + wv * 0.5 * SILVER_SCALE * (1 + state.status * 0.25)) * EARN_SCALE;
    var income = workIncome + st.income * 0.3 * EARN_SCALE; // 身分による最低限の収入（家の支え）。12-20 獲得量5倍：どちらも × EARN_SCALE（暮らしの費用 st.cost はそのまま）
    income *= wm.incomeMult;
    // 収入が増えると暮らしぶりも上がる（余りの一部だけが貯まる）。物価は暮らしの費用にかかる
    var cost = !adult ? 0 : (st.cost + 0.6 * Math.max(0, income - st.cost)) * wm.priceMult;
    var net = (income - cost) * k, m0 = state.money;
    if (net > 0 && typeof wm.payoutMult === 'number' && wm.payoutMult !== 1) net *= wm.payoutMult;
    addMoney(state, net);
    var dm = state.money - m0;
    if (dm > 0) ledgerAddMut(state, state.continent, 'out', 'wages', dm);
    else if (dm < 0) ledgerAddMut(state, state.continent, 'in', 'living', -dm);
    if (pv) stage3DuesMut(state, workIncome * wm.incomeMult * k * (typeof wm.payoutMult === 'number' && wm.payoutMult < 1 ? wm.payoutMult : 1), s3);
    state.lastWork = { kind: w.kind.id, share: sh.work, value: w.value };
    // 腕が立つほど仕事で名が上がる
    if (adult && sh.work > 0) addFame(state, k * sh.work * Math.max(0, w.value - 45) / 12);
    if (state.money <= 0 && adult && state.status > 0) hurt(state, 3 * k);
  }

  function yearlySocial(state, sh, k, e, rng) {
    // 友人の増減は「たまったら1人」の方式（寿命の長さでばらつきが変わらないように）
    var gainP = k * sh.social * (0.6 + cur(state, 'cha') / 80) * (0.7 + 0.6 * rnd(rng));
    var fp = racePower(state, 'friends');
    if (fp) gainP *= 1 + fp.value; // 部族の絆
    var lose = k * (0.02 * state.friends * (sh.social < 0.15 ? 1.5 : 0.6) + (e > 60 ? 0.03 * state.friends : 0));
    state.friendMeter += gainP - lose;
    while (state.friendMeter >= 1) { state.friendMeter -= 1; addFriends(state, 1); }
    while (state.friendMeter <= -1) { state.friendMeter += 1; addFriends(state, -1); }
  }

  function updateHealth(state, sh, k, e) {
    var maxH = 100 - Math.max(0, e * TUNING.agingScale - 50) * 1.1; // 老いの年齢で体調の上限が下がる
    var rec = k * (5 + 20 * sh.rest);
    var hp = evolutionPower(state, 'healAndHerb'); // 森の守り手：体調の戻りが多い
    if (hp) rec *= 1 + hp.value;
    state.health = Math.min(Math.max(maxH, 10), state.health + rec);
    if (state.nearDeath && state.health >= NEAR_DEATH_CLEAR_HEALTH) {
      state.nearDeath = false;
      addLog(state, '瀕死の状態から持ち直した。');
    }
  }

  // 節目（一人前・一流・伝説）の値は技能の境目から決める（MILESTONE_VALUES。下の技能10段階のところ）
  function milestoneCheck(state) {
    for (var i = 0; i < ABILITIES.length; i++) {
      var id = ABILITIES[i].id, a = state.abilities[id];
      for (var t = 0; t < MILESTONE_VALUES.length; t++) {
        var f = 'ms:' + id + ':' + t;
        if (newToLegacy(a.cur) >= MILESTONE_VALUES[t] && !hasFlag(state, f)) { // 節目は今の物差しで
          setFlag(state, f);
          addLog(state, abilityName(id) + 'が' + MILESTONE_TIER_NAMES[t] + 'の域に達した（' + fmt(displayAbility(a.cur)) + '）。');
          if (t >= 1) addAch(state, t === 1 ? 2 : 5);
        }
      }
    }
  }

  /* ===================================================================
   * 技能10段階（2026-12-18 決定：見習い〜伝説。工程4で組み込み）
   * ⚠ 解釈：技能の段階は能力ごとに「その能力の最高到達値（peak）」から決める。受け継いだ分（state.skillBase）があれば、その値と比べて高いほう。
   *   子孫に移るときは死亡時の段階から2つ下げて残す（12-18 本人決定「段階は-2で継承」。帯の中の位置は同じまま：skillBase =
   *   skillValueAtStage(段階 − 2 + 帯の中の割合)、段階が2未満なら 0）。転生は能力と同じ割合だけ残す（skillBase = 親の値 × 転生の割合）。
   * ⚠ 解釈：プレイヤーの「階級」（ネームドNPCとの結婚条件）は、12能力のうち一番高い技能の段階。
   * 境目（SKILL_STAGE_THRESHOLDS、12-18 本人が「作り直す」を選んで確定。−2継承のもとで合わせ直した）：ふつうの遊び方で、
   *   落ち着いた世代（3回目以降の人生）の一番高い技能の値の中央値が「手練れ」、上位0.1%が「伝説」になるように置いた。
   *   −2継承では代を重ねてもあまり伸びないため、初代も中央値は「手練れ」。達人以上は初代で約27%・落ち着いた世代で約36%、伝説は約0.2%。
   *   名人の境目は 115（素質「伝説級」の上限 120 は名人の帯の中）。
   *   根拠：sim/results-skill-minus2.json（refit。前の案 mainCapAligned は sim/results-skill-thresholds.json）。
   * 節目（milestoneCheck の 一人前・一流・伝説）は前の値 50・80・105 のまま（12-18 本人「節目は前の値に戻す」。
   *   確定したランクの割合を変えないため。技能の段階とはぴったり合わない）。
   *   ⚠ 名前が技能の段階と重なる。後で段階の上がりに置き換える案。
   * =================================================================== */
  var SKILL_STAGES = ['見習い', '駆け出し', '一人前', '中堅', '熟練', '手練れ', '達人', '名人', '英傑', '伝説'];
  var SKILL_STAGE_THRESHOLDS = [0, 18, 35, 51, 68, 84, 99, 115, 129, 144];
  // 段階の位置（例 5.5 = 手練れの帯のまん中）→ 技能の値。伝説（9）より上は最後の間隔で伸ばす
  function skillValueAtStage(pos) {
    var T = SKILL_STAGE_THRESHOLDS, i = Math.max(0, Math.min(T.length - 1, Math.floor(pos)));
    var hi = i + 1 < T.length ? T[i + 1] : T[i] + (T[i] - T[i - 1]);
    return Math.round((T[i] + (pos - i) * (hi - T[i])) * 10) / 10;
  }
  // 節目の値（12-18 本人「節目は前の値に戻す」）：確定したランク（B72.25 など）の割合をそのまま保つため、前の 50・80・105 に固定。
  //   今の境目では 一人前 50 = 一人前の帯、一流 80 = 熟練の帯、伝説 105 = 達人の帯 にあたる（名前は段階と一致しない）。
  var MILESTONE_VALUES = [50, 80, 105];
  function skillStageOf(value) {
    var v = typeof value === 'number' && isFinite(value) ? value : 0, s = 0;
    for (var i = 0; i < SKILL_STAGE_THRESHOLDS.length; i++) if (v >= SKILL_STAGE_THRESHOLDS[i]) s = i;
    return s;
  }
  // 子孫に移るときの技能（12-18 本人決定「段階は-2で継承」）：段階を2つ下げ、帯の中の位置はそのまま。段階2未満は 0。
  //   丸めで1つ上の段階に入らないよう、元の段階の1つ下の境目より少し下で止める。
  var DESCENDANT_SKILL_STAGE_DROP = 2;
  function descendantSkillValue(v) {
    var T = SKILL_STAGE_THRESHOLDS, s = skillStageOf(v);
    if (s < DESCENDANT_SKILL_STAGE_DROP) return 0;
    var hi = s + 1 < T.length ? T[s + 1] : T[s] + (T[s] - T[s - 1]);
    var f = Math.max(0, Math.min(0.999, (v - T[s]) / (hi - T[s])));
    var out = skillValueAtStage(s - DESCENDANT_SKILL_STAGE_DROP + f);
    var cap = T[s - DESCENDANT_SKILL_STAGE_DROP + 1] - 0.1;
    return Math.round(Math.min(out, cap) * 10) / 10;
  }
  function descendantSkillBase(values) {
    var out = {};
    for (var k in values) out[k] = descendantSkillValue(values[k]);
    return out;
  }
  // 能力ごとの技能の値（最高到達値と受け継いだ値の高いほう）
  function skillValues(state) {
    var out = {}, base = state.skillBase || {};
    ABILITY_IDS.forEach(function (id) {
      var a = state.abilities[id], p = a ? (typeof a.peak === 'number' ? a.peak : a.cur) : 0;
      out[id] = Math.round(Math.max(newToLegacy(p || 0), base[id] || 0) * 10) / 10; // 技能の値は今の物差し（skillBase も同じ物差しで残す）
    });
    return out;
  }
  // 能力ごとの技能の段階 { id: 0〜9 }
  function skillStages(state) {
    var v = skillValues(state), out = {};
    ABILITY_IDS.forEach(function (id) { out[id] = skillStageOf(v[id]); });
    return out;
  }
  // プレイヤーの階級（⚠ 一番高い技能の段階）。{ stage, name, ability }
  function playerRank(state) {
    var st = skillStages(state), best = 0, ab = ABILITY_IDS[0];
    ABILITY_IDS.forEach(function (id) { if (st[id] > best) { best = st[id]; ab = id; } });
    return { stage: best, name: SKILL_STAGES[best], ability: ab };
  }
  function scaledSkillBase(values, share) {
    var out = {};
    for (var id in values) out[id] = Math.round(values[id] * share * 10) / 10;
    return out;
  }

  // ⚠9（12-18 本人決定）：寿命のこの割合までは、戦い以外（病気・けが・衰弱・急な病）では死なない
  var EARLY_DEATH_GUARD = 0.7;

  // 病気・けが・死亡の判定（その年の最後）
  // noDeath：子ども時代のスキップ・子に移るときの追いつき計算（亡くならない。体調は1で止める）
  function endOfYear(state, sh, rng, noDeath) {
    // 確率はその1年の真ん中の年齢（人間換算）で計算する。1年の刻みが種族で違ってもずれないように。
    var k = timeScale(state), eEnd = eqAge(state), e = Math.max(0, eEnd - k / 2);
    var ea = e * TUNING.agingScale; // 老いの年齢（病気・死亡率だけに使う）
    var vit = cur(state, 'vit'), end = cur(state, 'end');
    var ill = false;
    var pIll = k * (TUNING.illnessBase + 0.0025 * Math.max(0, ea - 40)) * (1.25 - vit / 160) * (1.15 - 0.5 * sh.rest) *
      (state.lastWorld && typeof state.lastWorld.illnessMult === 'number' ? state.lastWorld.illnessMult : 1);
    if (rnd(rng) < pIll) {
      ill = true;
      var sev = (12 + rnd(rng) * 35) * (1.2 - vit / 200) * (1 + Math.max(0, ea - 60) / 40);
      hurt(state, sev);
      addLog(state, sev > 30 ? '重い病にかかった。' : '病にかかり、しばらく寝込んだ。');
    }
    var pAcc = k * TUNING.accidentBase * (1 + sh.work);
    var injured = false;
    if (e >= 3 && rnd(rng) < pAcc) {
      var sev2 = (8 + rnd(rng) * 30) * (1.25 - end / 160);
      hurt(state, sev2); injured = true;
      addLog(state, sev2 > 25 ? '大けがを負った。' : 'けがをした。');
    }
    // 死亡率（人間換算年齢）
    var q;
    if (e < 1) q = TUNING.infantDeath;
    else if (e < 6) q = TUNING.childDeath;
    else q = TUNING.deathBase + TUNING.deathGompA * Math.exp(TUNING.deathGompB * ea);
    q *= Math.exp(-(vit - 45) / TUNING.vitDeathScale);
    if (state.health < 60) q *= 1 + (60 - state.health) / 25;
    var qReal = 1 - Math.pow(1 - Math.min(q, 0.95), k);
    var cause = null;
    if (state.health <= 0) cause = ill ? '病' : (injured ? 'けが' : '衰弱');
    else if (state.age >= TUNING.maxLifeMult * lifespanOf(state)) cause = '老衰';
    else if (rnd(rng) < qReal) cause = ea >= 60 ? '老衰' : (ill ? '病' : (injured ? 'けが' : (e < 6 ? '幼い日の病' : '急な病')));
    milestoneCheck(state);
    if (noDeath) { if (state.health < 1) state.health = 1; return; }
    // ⚠9（12-18 本人決定）：寿命の7割（EARLY_DEATH_GUARD）までは、病気・けが・衰弱では死なない（体調は下がるだけ、1で止める）。7割を過ぎたら今までどおり。
    // 戦死（battleDefeatMut）と寿命の1.5倍の老衰は別。死因の決め方と乱数の使い方は変えない（決まった死因を取り消すだけ）。
    if (cause && cause !== '老衰' && state.age < EARLY_DEATH_GUARD * lifespanOf(state)) { cause = null; if (state.health < 1) state.health = 1; }
    if (cause) die(state, cause);
  }


  /* ---- 12-24 人生の名前（本人「3」＝夢は決めずに生き、亡くなったとき、どんな人生だったかの名前がつく。⚠ 言葉と線は仮） ----
   * 名前 ＝ 前（その人らしいこと）＋ 後ろ（一番多くしたこと）。例「みなに慕われた商いの人生」
   * したことの数は state.deeds = { 分け方: 回数 }。1回の行動＝1、留守の1年＝方針の割合 × DEED_YEAR、仕掛けは1回＝DEED_DEAL（1日にできる数が少ないため）
   * 名前がつくのは亡くなったときだけ。生きている間は、名前も途中の目印も出さない。得（銀貨・能力・ランク）はない */
  var DEED_YEAR = 24, DEED_DEAL = 12;
  var DEED_OF = { basic_training: 'train', town_errands: 'help', climb_tower: 'tower', hunt: 'hunt', sword_training: 'sword', town_guard: 'guard', mercenary: 'sword', monster_hunt: 'hunt',
    library_study: 'learn', tutoring: 'learn', ruin_survey: 'explore', market_study: 'trade', peddling: 'trade', caravan: 'trade', meditation: 'magic', charm_making: 'magic', monster_subjugation: 'hunt',
    prayer: 'pray', healing: 'heal', temple_guard: 'guard', wandering: 'wander', odd_jobs: 'help', adventurer: 'explore', daily_life: 'calm', rest: 'calm',
    gift: 'help', spend: 'people', ask: 'people', hire: 'people', learn: 'learn', recruit: 'people', amends: 'people', trick: 'rogue', steal: 'rogue', sneak: 'rogue', ambush: 'rogue',
    duel: 'sword', dojo: 'sword', rumor: 'people', busk: 'wander', festival: 'festival', craft_work: 'craft', craft: 'craft' };
  // 階級で増えた修行と依頼（id の終わりが段の数字。12-24 依頼と修行）は、もとの道と同じ分け方
  var DEED_LINE = { common_train: 'train', common_request: 'help', martial_train: 'sword', martial_request: 'guard', scholar_train: 'learn', scholar_request: 'learn', trade_train: 'trade', trade_request: 'trade',
    mystic_train: 'magic', mystic_request: 'magic', faith_train: 'pray', faith_request: 'heal', free_train: 'wander', free_request: 'help' };
  function deedOf(id) { return DEED_OF[id] || DEED_LINE[String(id).replace(/_\d+$/, '')] || null; }
  var LIFE_CORE = { train: '鍛錬', help: '人助け', tower: '塔に挑む', hunt: '狩り', sword: '剣', guard: '守り手', learn: '学び', explore: '冒険', trade: '商い', magic: '秘術', pray: '祈り', heal: '癒やし',
    wander: '旅', calm: '穏やかな暮らし', people: '出会い', rogue: '無法', festival: '祭り', craft: '物づくり' };
  var LIFE_DID = { train: '鍛錬に励んだ', help: '人の手伝いをした', tower: '塔に登った', hunt: '魔物を狩った', sword: '剣をふるった', guard: '人や町を守った', learn: '学んだ', explore: '冒険をした', trade: '商いをした',
    magic: '秘術に打ちこんだ', pray: '祈った', heal: '人を癒やした', wander: '旅をした', calm: 'ふだんの暮らしを送った', people: '人と関わった', rogue: '悪さをした', festival: '祭りを開いた', craft: '物を作った' };
  var LIFE_MIX = 0.3; // 一番多いことでも全体の3割に届かなければ「何でもやってみた人生」
  function noteDeedMut(state, id, n) {
    if (state.married) state.wasWed = true;
    var k = deedOf(id); if (!k || !(n > 0)) return;
    var d = state.deeds || (state.deeds = {}); d[k] = Math.round(((d[k] || 0) + n) * 100) / 100;
  }
  function noteDealMut(state, verb) { noteDeedMut(state, verb, DEED_DEAL); }
  // 前につく言葉。v：どれくらい当てはまるか（1で線に届く。1以上で一番大きいもの。同じなら上のもの）
  var LIFE_TRAITS = [
    { id: 'legend', name: '伝説になった', why: '技能が伝説に届いた', v: function (x) { return x.stage >= 9 ? 5 : 0; } },
    { id: 'expert', name: '達人と呼ばれた', why: '技能が達人に届いた', v: function (x) { return x.stage >= 6 ? 1.1 + (x.stage - 6) * 0.4 : 0; } },
    { id: 'summit', name: '塔の頂に立った', why: '塔の最上階に着いた', v: function (x) { return x.floor >= 100 ? 4.5 : 0; } },
    { id: 'climb', name: 'どん底から成り上がった', why: '貧しい生まれから身分を上げた', v: function (x) { return x.birth <= 1 && x.status >= 3 ? 1 + (x.status - 2) * 0.5 : 0; } },
    { id: 'famed', name: '名をとどろかせた', why: '名声が高かった', v: function (x) { return x.fame / 65; } },
    { id: 'loved', name: 'みなに慕われた', why: '友人が多かった', v: function (x) { return x.friends / 17; } },
    { id: 'rich', name: '大きな富を築いた', why: 'たくさんの銀貨を稼いだ', v: function (x) { return x.earned / (5000 * SILVER_SCALE * EARN_SCALE); } },
    { id: 'wanted', name: 'お尋ね者の', why: '懸賞金をかけられたまま終えた', v: function (x) { return x.bounty > 0 ? 2.5 : 0; } },
    { id: 'trusted', name: '信用の厚い', why: '人の信用を集めた', v: function (x) { return x.trust / 25; } },
    { id: 'doubted', name: '人に疑われた', why: '信用を失った', v: function (x) { return -x.trust / 30; } },
    { id: 'talked', name: 'うわさの絶えない', why: 'いつもうわさになった', v: function (x) { return Math.abs(x.rumor) / 30; } },
    { id: 'master', name: '名工と呼ばれた', why: '職業の階級を高く上げた', v: function (x) { return x.prof / 6; } },
    { id: 'turning', name: '何度も志を変えた', why: '志を何度も変えた', v: function (x) { return x.turns / 3; } },
    { id: 'family', name: '家族に囲まれた', why: '子に恵まれた', v: function (x) { return x.kids / 4; } },
    { id: 'alone', name: 'ひとりを貫いた', why: '結婚せず、友人も作らなかった', v: function (x) { return !x.wed && !x.kids && x.friends <= 5 && x.span >= 0.6 ? 1.05 : 0; } },
    { id: 'long', name: '長く生きた', why: '種族の平均よりずっと長く生きた', v: function (x) { return x.span / 1.1; } },
    { id: 'fallen', name: '戦いに散った', why: '戦いで命を落とした', v: function (x) { return x.cause === 'battle' ? 1.6 : 0; } },
    { id: 'single', name: 'ひとすじの', why: '1つのことを続けた', v: function (x) { return x.focus >= 0.75 ? 1.01 : 0; } },
    { id: 'short', name: '駆け抜けた', why: '若くして世を去った', v: function (x) { return x.span < 0.6 ? 1.2 : 0; } }
  ];
  function lifeFacts(s) {
    var inh = s.inheritedMoney || 0, m = s.marks || {}, st = skillStages(s), tw = s.tower || {}, prof = 0, r = s.prof && s.prof.records || {}, k;
    for (k in r) prof = Math.max(prof, r[k] && r[k].rank || 0);
    var floor = tw.highestFloor || 0; for (k in tw.records || {}) floor = Math.max(floor, tw.records[k] || 0);
    return { stage: Math.max.apply(null, ABILITY_IDS.map(function (id) { return st[id] || 0; })), floor: floor, birth: s.birthStatus, status: s.status, fame: s.peakFame || 0, friends: s.peakFriends || 0,
      earned: Math.max(0, (s.peakMoney || 0) - inh - ((s.startMoney || 0) - inh) * 0.5), bounty: s.factions && s.factions.bounty ? s.factions.bounty.amount || 0 : 0,
      trust: m.trust || 0, rumor: m.rumor || 0, prof: prof, turns: s.pathTurns || 0, kids: (s.children || []).length, wed: !!(s.married || s.spouse || s.wasWed),
      span: (s.deathAge === null || s.deathAge === undefined ? s.age : s.deathAge) / getRace(s.race).lifespan, cause: s.deathCause };
  }
  function nameLife(s) {
    if (!isAdult(s)) return { name: '小さな命の人生', trait: null, core: null, text: '幼くして世を去った。' };
    var d = s.deeds || {}, sum = 0, top = null;
    Object.keys(LIFE_CORE).forEach(function (k) { var n = d[k] || 0; sum += n; if (n > 0 && (!top || n > d[top])) top = k; });
    var x = lifeFacts(s), best = null, bv = 1; x.focus = top ? d[top] / sum : 0;
    LIFE_TRAITS.forEach(function (t) { var v = t.v(x); if (v >= bv && (!best || v > bv)) { best = t; bv = v; } });
    var mixed = top && d[top] / sum < LIFE_MIX;
    var core = !top ? '静かな' : (mixed ? '何でもやってみた' : (top === 'tower' ? LIFE_CORE[top] : LIFE_CORE[top] + 'の'));
    return { name: (best ? best.name : (top && !mixed ? 'ありのままの' : '')) + core + '人生', trait: best ? best.id : null, core: mixed ? 'mixed' : top,
      text: (best ? best.why + '。' : '') + (top ? (mixed ? 'いろいろなことをした。' : '一番多く' + LIFE_DID[top] + '。') : '') };
  }
  var DEATH_CAUSE_LABEL = { battle: '戦い' };
  function die(state, cause) {
    state.alive = false;
    state.deathAge = state.age;
    state.deathCause = cause;
    state.pendingEvent = null;
    if (state.pendingList) state.pendingList = []; // 保留の選択肢は亡くなったら消える
    addLog(state, state.age + '歳で' + (DEATH_CAUSE_LABEL[cause] || cause) + 'により世を去った。');
    state.lifeName = nameLife(state); // 12-24 人生の名前
    addLog(state, 'その一生は「' + state.lifeName.name + '」と呼ばれた。');
  }

  function cloneState(state) {
    return (typeof structuredClone === 'function') ? structuredClone(state) : JSON.parse(JSON.stringify(state));
  }

  // 状態を直接書き換える版（シミュレーション用）。戻り値 pendingEvent（または null）。
  // opts（省略可）：{ growthMult: 1年の伸びの倍率, spouseQuality: NPCの結婚相手の強さ 'average'|'strong'|数値|関数,
  //   world: 世界の出来事の倍率 { growthMult, illnessMult, incomeMult, priceMult, combatMult }（src/world.js の modifiersAt の戻り値）,
  //   noDeath: その年は亡くならない（追いつき計算用） }
  function advanceYearMut(state, choice, rng, opts) {
    if (!state.alive) throw new Error('character is dead');
    if (state.pendingEvent) throw new Error('resolve pending event first: ' + state.pendingEvent.id);
    var sh = normalizeChoice(choice);
    state.age += 1;
    // e はその1年の真ん中の年齢（人間換算）。eEnd は年末の年齢。
    var k = timeScale(state), eEnd = eqAge(state), e = Math.max(0, eEnd - k / 2);
    state.lastChoice = sh;
    var wm = worldModsOf(opts && opts.world);
    if (opts && opts.world) state.lastWorld = wm; else if (state.lastWorld) delete state.lastWorld;
    wm = withRacePowerMods(state, wm); // 固有の力（世渡り上手・逆境の糧）
    var noDeath = !!(opts && opts.noDeath);
    if (state.mentorYears > 0) state.mentorYears -= k;
    if (state.rivalYears > 0) state.rivalYears -= k;

    growAbilities(state, sh, k, e, (opts && typeof opts.growthMult === 'number' ? opts.growthMult : 1) * wm.growthMult, opts && opts.abilityMult);
    stage2YearMut(state, sh, k, opts); // 段階② バッチ2：流派の段位・師匠への謝礼・進化の判定（本筋の乱数は使わない）
    yearlyEconomy(state, sh, k, e, wm, opts && opts.stage3);
    if (stage3On(state)) stage3YearMut(state, sh, k, opts); // 段階③ まとまり①：職業の1年・税・通行証の期限（本筋の乱数は使わない）
    yearlySocial(state, sh, k, e, rng);
    yearlyFamily(state, k, e, rng, opts && opts.spouseQuality);
    updateHealth(state, sh, k, e);

    // イベント抽選
    // イベントの時計：人間換算の経過年数がたまると1件起きる。間隔は (0.5〜1.5)/eventChance 年。
    // 寿命の長さに関係なく、一生のイベント数のばらつきがそろうようにしている。
    var ev = null;
    var evp = racePower(state, 'events');
    state.eventClock += k * (evp ? 1 + evp.value : 1); // 風の便り
    if (state.age >= COMING_OF_AGE_AGE && !hasFlag(state, 'ev:coming_of_age')) ev = COMING_OF_AGE;
    else if (state.eventClock >= state.nextEventGap) {
      state.eventClock -= state.nextEventGap;
      state.nextEventGap = (0.5 + rnd(rng)) / TUNING.eventChance;
      ev = pickWeighted(rng, EVENTS, function (x) { return eventWeight(state, x, e); });
    }
    // 差別・歓迎のイベントは別の時計で起こす（ふつうのイベントの機会を奪わない）。
    // 相性が悪いと差別が増え、主要種族は差別の代わりに歓迎される。
    state.affinityClock += k * (state.affinity === 'main' ? TUNING.welcomeRate : TUNING.discriminationRate * AFFINITY[state.affinity].discrimination);
    if (!ev && state.affinityClock >= 1) {
      var chan = pickWeighted(rng, EVENTS, function (x) { return eventWeight(state, x, e, true); });
      if (chan) { state.affinityClock -= 1; ev = chan; }
    }
    if (ev) {
      if (ev.once) setFlag(state, 'ev:' + ev.id);
      if (ev !== COMING_OF_AGE) maybeDropItemMut(state, 'event', 1, rng);
      if (ev.options) {
        state.pendingEvent = { id: ev.id, title: ev.title, text: eventText(ev, state), options: ev.options.map(function (o) { return o.label; }) };
        return state.pendingEvent;
      }
      var t = effectWithLedger(state, ev.effect, rng);
      addLog(state, ev.title + '：' + t);
    }
    endOfYear(state, sh, rng, noDeath);
    return null;
  }

  function resolveEventMut(state, eventId, optionIndex, rng, opts) {
    var p = state.pendingEvent;
    if (!p || p.id !== eventId) throw new Error('no pending event: ' + eventId);
    var ev = EVENT_BY_ID[eventId];
    var opt = ev.options[optionIndex];
    if (!opt) throw new Error('invalid option index: ' + optionIndex);
    state.pendingEvent = null;
    var t = effectWithLedger(state, opt.effect, rng);
    noteChoiceMut(state, ev.id, optionIndex);
    addLog(state, ev.title + '（' + opt.label + '）：' + t);
    endOfYear(state, state.lastChoice || normalizeChoice(null), rng, !!(opts && opts.noDeath));
  }

  function autoOptionIndex(state, rng) {
    var ev = EVENT_BY_ID[state.pendingEvent.id];
    if (ev.id === 'coming_of_age') {
      // 才能の高い系統の道を選びやすい
      var scores = PATHS.map(function (p) {
        if (!p.focus.length) return 0.5;
        var t = 0; p.focus.forEach(function (id) { t += state.abilities[id].cap; });
        return Math.pow(t / p.focus.length / 50, 4);
      });
      var o = pickWeighted(rng, scores, function (x) { return x; });
      return scores.indexOf(o);
    }
    var chosen = pickWeighted(rng, ev.options, function (op, i) { return (op.auto === undefined ? 1 : op.auto) * (LEAN[ev.id] && LEAN[ev.id][state.path] === i ? 1.5 : 1); });
    return ev.options.indexOf(chosen);
  }

  /* ---- 公開API（元の state は変えずに新しい state を返す） ---- */
  function advanceYear(state, choice, rng, opts) {
    var s = cloneState(state);
    var pe = advanceYearMut(s, choice, rng, opts);
    return pe ? { state: s, pendingEvent: pe } : { state: s };
  }
  function resolveEvent(state, eventId, optionIndex, rng) {
    var s = cloneState(state);
    resolveEventMut(s, eventId, optionIndex, rng);
    return { state: s };
  }
  function autoResolve(state, rng) {
    if (!state.pendingEvent) return { state: state };
    var idx = autoOptionIndex(state, rng);
    return resolveEvent(state, state.pendingEvent.id, idx, rng);
  }

  /* ===================================================================
   * 評価
   * =================================================================== */
  function computeBirthPoints(state) {
    var st = STATUSES[state.birthStatus].birthPts;
    var circ = 0;
    BIRTH_CIRCUMSTANCES.forEach(function (c) { if (c.id === state.circumstance) circ = c.birthPts; });
    var tal = 0;
    ABILITY_IDS.forEach(function (id) { tal += TALENT_LEVELS[state.talents[id]].rarity; });
    tal = Math.min(TALENT_BIRTH_CAP, tal);
    return { status: st, circumstance: circ, talent: tal, total: st + circ + tal };
  }

  function computeAchievementPoints(state) {
    var W = ACHIEVEMENT_WEIGHTS;
    var peaks = ABILITY_IDS.map(function (id) { return newToLegacy(state.abilities[id].peak); }); // ランクは今の物差しで（12-24 伸びの改善）
    var sum = 0; peaks.forEach(function (p) { sum += p; });
    var top = peaks.slice().sort(function (a, b) { return b - a; }).slice(0, 3);
    var topAvg = (top[0] + top[1] + top[2]) / 3;
    // 転生で受け継いだ銀貨（inheritedMoney）は稼ぎに数えない。生まれの所持金は今までどおり半分だけ差し引く
    var inhM = state.inheritedMoney || 0;
    var earned = Math.max(0, state.peakMoney - inhM - (state.startMoney - inhM) * 0.5);
    var parts = {
      events: W.event * state.achievement,
      abilities: W.abilityAvg * (sum / peaks.length) + W.abilityTop * topAvg,
      wealth: W.wealth * Math.log10(1 + earned / W.wealthUnit),
      fame: W.fame * Math.sqrt(state.peakFame),
      friends: W.friends * Math.min(state.peakFriends, W.friendsCap)
    };
    parts.total = parts.events + parts.abilities + parts.wealth + parts.fame + parts.friends;
    return parts;
  }

  function rankFromScore(score, thresholds) {
    var th = thresholds || RANK_THRESHOLDS;
    for (var i = 0; i < RANKS.length - 1; i++) if (score >= th[RANKS[i]]) return RANKS[i];
    return 'F';
  }

  function evaluateRank(state, thresholds) {
    var b = computeBirthPoints(state), a = computeAchievementPoints(state);
    var birthScore = 100 * clamp(b.total / BIRTH_MAX, 0, 1);
    var achievementScore = 100 * (a.total / ACHIEVEMENT_SCALE);
    var score = BIRTH_WEIGHT * birthScore + ACHIEVEMENT_WEIGHT * achievementScore;
    score = Math.round(score * 1000) / 1000;
    return { score: score, rank: rankFromScore(score, thresholds), birthScore: birthScore, achievementScore: achievementScore,
      birthPoints: b, achievementPoints: a };
  }

  /* ===================================================================
   * 家族（段階①の最小限。シミュレーションを回すためのもの。本格的な家族の仕組みは工程4で作る）
   * - 大人になると一定の確率で NPC と結婚し、結婚している間に子が 0〜maxChildren 人生まれる。
   * - 子は記録（種族・性別・生まれた年）だけ。プレイヤーがその子に移るときに初めて能力を作り、継承する。
   * ⚠ 確率・人数・相手の種族の割合はすべて仮の値。
   * =================================================================== */
  var FAMILY_MODEL = {
    marryFromAge: 16,                 // 結婚できる年齢（実年齢、全種族。2026-12-17 決定）
    marryUntilFrac: 0.7,              // ⚠ 結婚が起こりうるのは自分の寿命のこの割合まで（仮：子が生まれる期間と同じにした）
    marryRatePerEqYear: 0.06,         // ⚠ 人間換算1年あたりの結婚の確率
    sameRaceChance: 0.7,              // ⚠ 相手が同じ種族の確率（それ以外は7種族から均等）
    fertileUntilFrac: 0.7,            // 自分の寿命の7割を過ぎたら子は生まれない（2026-12-17 決定）
    birthRatePerEqYear: 0.15,         // ⚠ 結婚中、人間換算1年あたりに子が生まれる確率
    maxChildren: 4,                   // 種族の表にないときの上限
    // 子の数の上限（2026-12-17 決定：種族ごと、短命ほど多い）。⚠ 数字は sim/tuning.js（B）の案。本人の確認待ち
    maxChildrenByRace: { human: 5, beast: 5, winged: 4, demon: 4, dwarf: 3, elf: 3, dragon: 3 },
    heirMinAge: 12,                   // 子孫に移れるのは12歳以上の子だけ（2026-12-17 決定）
    childSurvivalFrac: 0.8,           // ⚠ 親の死亡時、子の年齢が「子の寿命 × この値」未満なら存命として扱う
    spouseQuality: 'average'          // NPC の相手の強さ：'average' | 'strong' | 数値（割合）| 関数
  };
  // ノーマルNPCの結婚相手（2026-12-17 決定：種族の出生時の能力より少し低め）。ネームドNPCは後の工程。
  // 能力 = その種族で新しく作ったキャラの素質 × statRatio（⚠ 仮 0.8、sim/tuning.js の C で比較）
  var NPC_SPOUSE = {
    statRatio: 0.8,
    strongPoolSize: 10  // 'strong' = 候補 10 人のうち能力の合計がいちばん高い人（≒上位10%）
  };
  function maxChildrenFor(raceId) {
    var m = FAMILY_MODEL.maxChildrenByRace && FAMILY_MODEL.maxChildrenByRace[raceId];
    return typeof m === 'number' ? m : FAMILY_MODEL.maxChildren;
  }

  function npcAbilities(raceId, rng, ratio) {
    var race = getRace(raceId), abilities = {}, total = 0;
    var f = typeof ratio === 'number' ? ratio : NPC_SPOUSE.statRatio;
    for (var i = 0; i < ABILITY_IDS.length; i++) {
      var id = ABILITY_IDS[i];
      var cap = TALENT_LEVELS[rollTalent(rng)].cap * raceCapMult(race, id);
      var c = cap * f;
      abilities[id] = { cap: Math.round(cap * 10) / 10, cur: Math.round(c * 10) / 10 };
      total += c;
    }
    return { abilities: abilities, total: total };
  }

  // 結婚相手の性別（12-18 決定：同性婚あり）。want = 'opposite'（省略時）| 'same' | 'male' | 'female' | 'any'（半々）
  // ⚠ 自動の結婚（yearlyFamily）は state.spouseSex（family.js の setFamilySettings で決める）を使い、省略時は今までどおり異性
  var SPOUSE_SEX_CHOICES = ['opposite', 'same', 'male', 'female', 'any'];
  function spouseSexFor(state, want, rng) {
    var opp = state.sex === 'male' ? 'female' : 'male';
    if (want === 'same') return state.sex;
    if (want === 'male' || want === 'female') return want;
    if (want === 'any') return rnd(rng) < 0.5 ? state.sex : opp;
    return opp;
  }
  // 同性の夫婦か（子は生まれない。12-18 決定）
  function isSameSexCouple(state, spouse) { return !!(spouse && spouse.sex && state.sex && spouse.sex === state.sex); }

  // quality：'average'（ふつうのNPC）| 'strong'（候補 strongPoolSize 人の中で最も強い）| 数値（能力の割合 statRatio の代わり）|
  //          関数 (state, rng, raceId) => {abilities} | { ratio, poolSize }（割合と候補の人数を指定）
  // opts.sex = 相手の性別の希望（spouseSexFor の want）。省略時は state.spouseSex、それもなければ異性
  function generateNpcSpouse(state, rng, quality, opts) {
    var q = quality || FAMILY_MODEL.spouseQuality;
    var raceId = rnd(rng) < FAMILY_MODEL.sameRaceChance ? state.race : pick(rng, RACES).id;
    var sex = spouseSexFor(state, opts && opts.sex ? opts.sex : state.spouseSex, rng);
    var best, ratio, n = 1, label = typeof q === 'string' ? q : 'custom';
    if (typeof q === 'function') best = q(state, rng, raceId);
    else {
      if (q === 'strong') n = NPC_SPOUSE.strongPoolSize;
      else if (typeof q === 'number') ratio = q;
      else if (q && typeof q === 'object') { ratio = q.ratio; n = q.poolSize || 1; }
      for (var i = 0; i < n; i++) {
        var cand = npcAbilities(raceId, rng, ratio);
        if (!best || cand.total > best.total) best = cand;
      }
    }
    return { npc: true, race: raceId, sex: sex, name: makeName(rng, raceId, sex), quality: label,
      marriedAtAge: state.age, abilities: best.abilities };
  }

  function yearlyFamily(state, k, e, rng, spouseQuality) {
    var F = FAMILY_MODEL, L = lifespanOf(state);
    if (!state.married && !state.spouse) {
      // 工程4：state.autoMarry === false なら自動でノーマルNPCと結婚しない（相手を自分で選ぶ人）
      if (state.autoMarry !== false && state.age >= F.marryFromAge && state.age <= F.marryUntilFrac * L && rnd(rng) < 1 - Math.pow(1 - F.marryRatePerEqYear, k)) {
        state.spouse = generateNpcSpouse(state, rng, spouseQuality);
        state.married = true;
        addLog(state, getRace(state.spouse.race).name + 'の' + state.spouse.name + 'と結婚した。');
      }
      return;
    }
    // 工程4：相手がプレイヤー（spouse.kind === 'player'）のときは、子は src/family.js が夫婦で1回だけ決める（二重に生まれないように）
    // 同性の夫婦には子が生まれない（12-18 決定。子は「養子」で：family.js の adoptOrphan の asHeir）
    if (state.married && !(state.spouse && state.spouse.kind === 'player') && !isSameSexCouple(state, state.spouse) &&
        state.children.length < maxChildrenFor(state.race) && state.age >= F.marryFromAge &&
        state.age <= F.fertileUntilFrac * L && rnd(rng) < 1 - Math.pow(1 - F.birthRatePerEqYear, k)) {
      // 種族の違う親の子は、どちらかの親の種族に半々（決定）。子の寿命は生まれたときに決める
      var childRace = rnd(rng) < 0.5 ? state.race : state.spouse.race;
      var childSex = rnd(rng) < 0.5 ? 'male' : 'female';
      // 段階② バッチ2（進化④）：寿命が延びた進化の人の子は、生まれたときから同じ倍率で長生き（乱数の数は変えない）
      var childLs = drawLifespan(childRace, rng), lsm = newbornLifespanMultOf(state);
      var childRec = { id: 'c' + (state.children.length + 1), birthAge: state.age, race: childRace, sex: childSex,
        lifespan: lsm !== 1 ? Math.round(childLs * lsm) : childLs, familyName: state.familyName };
      if (lsm !== 1) childRec.lifespanMult = lsm;
      state.children.push(childRec);
      addLog(state, getRace(childRace).name + 'の' + (childSex === 'male' ? '男の子' : '女の子') + 'が生まれた。');
    }
  }

  // 子の一覧（親の今の年齢、亡くなっていれば死亡時の年齢で見る）。存命とみなせる子だけ。
  // [{ index, child, age, ageAtParentDeath, eligible（12歳以上で移れる）, needsGrowthItem（12歳未満：成長の秘薬が要る） }]
  function getHeirCandidates(state) {
    var now = state.alive ? state.age : state.deathAge;
    var out = [];
    (state.children || []).forEach(function (c, i) {
      // 工程4：c.unavailable（引き取らなかった子・もう一方の親が移った子・NPCとして暮らし続ける子）は候補にしない。
      // c.alive（true/false）があれば、その子の暮らし（family.js が計算）に従う。なければ今までどおり寿命の割合で見る
      if (c.unavailable) return;
      var age = now - c.birthAge, ls = c.lifespan || getRace(c.race).lifespan;
      var alive = typeof c.alive === 'boolean' ? c.alive : age < FAMILY_MODEL.childSurvivalFrac * ls;
      if (age >= 0 && alive) {
        var ok = age >= FAMILY_MODEL.heirMinAge;
        out.push({ index: i, child: c, age: age, ageAtParentDeath: age, eligible: ok, needsGrowthItem: !ok });
      }
    });
    return out;
  }
  // 子孫として移れる子（存命で12歳以上）。[{ index, child, age, ageAtParentDeath }]
  function getEligibleHeirs(state) {
    return getHeirCandidates(state).filter(function (h) { return h.eligible; });
  }

  /* ===================================================================
   * 銀貨の倍率の移し替え（2026-12-20 本人決定 決B「今のデータは全部10倍にする」。値打ちはそのまま）
   *   migrateSilver(obj, kind) … obj を直接書き換える。戻り値 { kind, from, to, factor, changed }
   *     kind 'character'：キャラの state（手持ち・最高額・生まれの額・受け継いだ額・帳簿・師匠への謝礼のたまり・受け継ぎ／遺産の記録）
   *     kind 'economy'  ：economy.js の世界（7大陸の金庫・足りなかった額・流れの記録・生まれた／消えた銀貨の合計）
   *     kind 'world'    ：世界の行の state（大陸ごとの寄付の影響・前の仮の金庫 treasury・中の economy（economy は自分の印で））
   *     kind 'marriage' ：結婚の行の data（NPCの連れ合いの銀貨・離婚の分け方の記録）
   *   印 silverScale がない（＝前の倍率1）か SILVER_SCALE より小さいとき、銀貨の欄を（SILVER_SCALE ÷ 前の倍率）倍にして印を付ける。
   *   もう印が SILVER_SCALE のものは何もしない（何度呼んでも1回だけ10倍）。割合・回数・好感度などは変えない。
   * =================================================================== */
  function silverMarkOf(obj) { return obj && typeof obj.silverScale === 'number' && obj.silverScale > 0 ? obj.silverScale : 1; }
  function scaleSilverNum(x, f) { return typeof x === 'number' && isFinite(x) ? Math.round(x * f * 100) / 100 : x; }
  function scaleSilverKeys(o, keys, f) {
    if (!o || typeof o !== 'object') return;
    keys.forEach(function (k) { if (typeof o[k] === 'number') o[k] = scaleSilverNum(o[k], f); });
  }
  function scaleSilverMap(m, f) { // { 何か: 額 } の額を全部
    if (!m || typeof m !== 'object') return;
    Object.keys(m).forEach(function (k) { if (typeof m[k] === 'number') m[k] = scaleSilverNum(m[k], f); });
  }
  function migrateSilver(obj, kind) {
    var out = { kind: kind, from: silverMarkOf(obj), to: SILVER_SCALE, factor: 1, changed: false };
    if (!obj || typeof obj !== 'object') return out;
    if (out.from >= SILVER_SCALE) { out.from = Math.min(out.from, SILVER_SCALE); return out; }
    var f = SILVER_SCALE / out.from;
    out.factor = f;
    if (kind === 'character') {
      scaleSilverKeys(obj, ['money', 'startMoney', 'peakMoney', 'inheritedMoney'], f);
      if (obj.ledger) Object.keys(obj.ledger).forEach(function (cid) { var L = obj.ledger[cid] || {}; scaleSilverMap(L.in, f); scaleSilverMap(L.out, f); });
      if (obj.masterDues) Object.keys(obj.masterDues).forEach(function (ref) { scaleSilverKeys(obj.masterDues[ref], ['silver'], f); });
      if (obj.inheritance) {
        scaleSilverKeys(obj.inheritance, ['silver', 'estateSilver', 'equipmentSale'], f);
        scaleSilverKeys(obj.inheritance.toTreasury, ['silver'], f);
      }
      if (obj.estate) {
        scaleSilverKeys(obj.estate, ['estate', 'heir', 'sharedPool', 'partnerKept', 'partnerBefore'], f);
        scaleSilverKeys(obj.estate.toTreasury, ['silver'], f);
      }
      migrateSilverCharStage3(obj, f);
    } else if (kind === 'economy') {
      if (obj.continents) Object.keys(obj.continents).forEach(function (cid) {
        var k = obj.continents[cid] || {};
        scaleSilverKeys(k, ['treasury', 'short'], f);
        if (k.flows) { scaleSilverMap(k.flows.in, f); scaleSilverMap(k.flows.out, f); }
      });
      scaleSilverKeys(obj.totals, ['minted', 'burned', 'start'], f);
    } else if (kind === 'world') {
      if (obj.continents) Object.keys(obj.continents).forEach(function (cid) {
        var inf = obj.continents[cid] && obj.continents[cid].influence;
        if (inf) scaleSilverKeys(inf, ['donation'], f);
      });
      scaleSilverMap(obj.treasury, f);
    } else if (kind === 'marriage') {
      scaleSilverKeys(obj, ['npcSilver'], f);
      if (obj.divorce) { scaleSilverKeys(obj.divorce, ['silverTotal'], f); scaleSilverKeys(obj.divorce.split, ['requester', 'other'], f); }
    } else {
      throw new Error('migrateSilver: unknown kind ' + kind);
    }
    obj.silverScale = SILVER_SCALE;
    out.changed = true;
    return out;
  }
  /* 大陸の金庫を5,000万にする移し替え（2026-12-20 本人決定「各金庫に5000万銀貨」）
   *   migrateTreasuryBoost(econ) … economy.js の世界を直接書き換える。戻り値 { changed, added（1大陸に足した額）, continents }
   *   印 treasuryBoost が TREASURY_BOOST_MARK より小さい（ない）とき、7大陸の金庫それぞれに（5,000万 − 前の最初の額 100万）＝ 4,900万を足し、
   *   totals.start（最初の金庫の合計）にも同じだけ足す（銀貨の総量の決まり「総量 = start + minted − burned」をくずさない）。
   *   今までの増減（金庫ごとの差）はそのまま残る（例：99,998 → 999,980（10倍）→ 49,999,980）。
   *   銀貨の倍率がまだ前（印 silverScale が小さい）のときは、先に migrateSilver で10倍にしてから足す。何度呼んでも1回だけ。 */
  function migrateTreasuryBoost(econ) {
    var out = { changed: false, added: 0, continents: [] };
    if (!econ || typeof econ !== 'object' || !econ.continents) return out;
    if (typeof econ.treasuryBoost === 'number' && econ.treasuryBoost >= TREASURY_BOOST_MARK) return out;
    if (silverMarkOf(econ) < SILVER_SCALE) migrateSilver(econ, 'economy');
    var add = TREASURY_START - TREASURY_START_BEFORE_BOOST;
    Object.keys(econ.continents).sort().forEach(function (cid) {
      var k = econ.continents[cid];
      if (!k || typeof k.treasury !== 'number') return;
      k.treasury = Math.round((k.treasury + add) * 100) / 100;
      if (!econ.totals) econ.totals = { minted: 0, burned: 0, start: 0 };
      econ.totals.start = Math.round(((econ.totals.start || 0) + add) * 100) / 100;
      out.continents.push(cid);
    });
    econ.treasuryBoost = TREASURY_BOOST_MARK;
    out.changed = true; out.added = add;
    return out;
  }
  // 世界の行の state を、中の economy も含めて移し替える（economy は自分の印で別に数える）。戻り値 { world, economy, treasuryBoost }
  //   12-20：金庫の5,000万の移し替え（migrateTreasuryBoost）も同じ道で1回だけ
  function migrateSilverWorldState(ws) {
    var r = { world: migrateSilver(ws, 'world'), economy: null, treasuryBoost: null, stage3: null };
    if (ws && ws.economy) { r.economy = migrateSilver(ws.economy, 'economy'); r.treasuryBoost = migrateTreasuryBoost(ws.economy); }
    if (ws && ws.stage3) r.stage3 = migrateSilverStage3(ws.stage3);
    return r;
  }
  /* 12-24 本人「銀貨は10倍」：段階③の世界の入れ物（state.stage3）の銀貨も1回だけ倍にする
   *   段階③は 12-20 の10倍のあとに作ったので、印がないときは倍率10（SILVER_SCALE_STAGE3_BASE）で作ったものとみなす。
   *   ギルドの資産・使ってよい額（貢献の点は変えない）・帳簿（週ごと・合計・最近の出入り・余り・税のあとの収入）・騎士団の資産・市場の売上と手数料・競りの値。
   *   割合・点数・回数は変えない。戻り値 { changed, factor, from } */
  var SILVER_SCALE_STAGE3_BASE = 10;
  function migrateSilverStage3(s3) {
    var out = { changed: false, factor: 1, from: s3 && typeof s3.silverScale === 'number' ? s3.silverScale : SILVER_SCALE_STAGE3_BASE };
    if (!s3 || typeof s3 !== 'object' || out.from >= SILVER_SCALE) return out;
    var f = SILVER_SCALE / out.from; out.factor = f;
    if (s3.gov) Object.keys(s3.gov).forEach(function (g) {
      var gs = s3.gov[g]; if (!gs) return;
      scaleSilverKeys(gs, ['assets'], f);
      scaleSilverKeys(gs.authorized, ['guardBudget', 'auctionLimit'], f); // contrib は貢献の点なので変えない
    });
    if (s3.ledgers) Object.keys(s3.ledgers).forEach(function (g) {
      var L = s3.ledgers[g]; if (!L) return;
      scaleSilverKeys(L, ['sinceTax'], f);
      if (L.totals) { scaleSilverMap(L.totals.in, f); scaleSilverMap(L.totals.out, f); scaleSilverKeys(L.totals, ['overflow'], f); }
      if (L.weeks) Object.keys(L.weeks).forEach(function (wk) { var W = L.weeks[wk]; if (!W) return; scaleSilverKeys(W, ['startAssets', 'overflow'], f); scaleSilverMap(W.in, f); scaleSilverMap(W.out, f); });
      (L.recent || []).forEach(function (e) { scaleSilverKeys(e, ['amount'], f); });
    });
    if (s3.knights) Object.keys(s3.knights).forEach(function (c) { scaleSilverKeys(s3.knights[c], ['assets', 'sinceTax'], f); });
    if (s3.market && s3.market.totals) Object.keys(s3.market.totals).forEach(function (c) {
      var t = s3.market.totals[c]; if (!t) return;
      scaleSilverKeys(t, ['volume', 'stallFee', 'commission'], f); scaleSilverMap(t.days, f);
    });
    if (s3.auctions && s3.auctions.open) Object.keys(s3.auctions.open).forEach(function (k) {
      var a = s3.auctions.open[k]; if (!a) return;
      scaleSilverKeys(a, ['minPrice'], f);
      (a.bids || []).forEach(function (b) { scaleSilverKeys(b, ['amount'], f); });
      scaleSilverKeys(a.highest, ['amount'], f); scaleSilverKeys(a.defense, ['limit', 'assets'], f);
    });
    s3.silverScale = SILVER_SCALE; out.changed = true;
    return out;
  }
  // 12-24：キャラの段階③の銀貨（懸賞金・払った税の合計）。キャラの印（silverScale）を変える前に呼ぶ（migrateSilver の character から）
  function migrateSilverCharStage3(obj, f) {
    if (obj.factions && obj.factions.bounty) scaleSilverKeys(obj.factions.bounty, ['amount'], f);
    scaleSilverKeys(obj.tax, ['paidTotal'], f);
  }

  /* ===================================================================
   * 持ち物（2026-12-17 決定：成長の秘薬。12歳未満の子をすぐ12歳にして、その子に移れる）
   * 銀貨で買える（高価）＋依頼・出来事の報酬でまれに出る。⚠ 名前・値段・出る確率は仮（sim/tuning.js の D）
   * =================================================================== */
  var GROWTH_ITEM_ID = 'growth_elixir';
  var ITEMS = {
    growth_elixir: { id: 'growth_elixir', name: '成長の秘薬', price: 2500 * SILVER_SCALE, dropPerRequestAction: 0.0004, dropPerEvent: 0.003,
      text: '12歳未満の子をすぐに12歳まで育てる秘薬。継ぐ子がまだ幼いとき、その子に移れる。' }
  };
  function itemCount(state, id) { return (state.inventory && state.inventory[id]) || 0; }
  function addItemMut(state, id, n) {
    if (!state.inventory) state.inventory = {};
    state.inventory[id] = Math.max(0, (state.inventory[id] || 0) + n);
    if (!state.inventory[id]) delete state.inventory[id];
  }
  // kind：'event'（出来事が起きた年）| 'request'（行動力の依頼1回）。乱数は n 個ちょうど使う
  function maybeDropItemMut(state, kind, n, rng) {
    var it = ITEMS[GROWTH_ITEM_ID], p = kind === 'request' ? it.dropPerRequestAction : it.dropPerEvent, got = 0;
    for (var i = 0; i < n; i++) if (rnd(rng) < p) got++;
    if (got) { addItemMut(state, it.id, got); addLog(state, '報酬として' + it.name + 'を手に入れた。'); }
    return got;
  }
  // 銀貨で買う。opts = { priceMult（世界の出来事の物価） }。戻り値 { state, cost }（入力の state は変えない）
  function itemPrice(id, opts) {
    var it = ITEMS[id];
    if (!it) throw new Error('unknown item: ' + id);
    return Math.round(it.price * (opts && typeof opts.priceMult === 'number' ? opts.priceMult : 1));
  }
  function buyItem(state, id, count, opts) {
    var n = count === undefined ? 1 : count;
    if (!(n >= 1) || Math.round(n) !== n) throw new Error('count must be a positive integer');
    var cost = itemPrice(id, opts) * n;
    if (state.money < cost) throw new Error('not enough silver: need ' + cost + ', have ' + Math.floor(state.money));
    var s = cloneState(state);
    s.money -= cost;
    ledgerAddMut(s, s.continent, 'in', 'growthItem', cost); // 払った銀貨は金庫へ（段階②、決3 ★。12-20 ⚠F で8割 → 全部）
    addItemMut(s, id, n);
    addLog(s, ITEMS[id].name + 'を' + n + 'つ買った（銀貨' + cost + '）。');
    return { state: s, cost: cost };
  }

  /* ===================================================================
   * 子ども時代のスキップ・追いつき計算（2026-12-17 決定：成人の儀は12歳、12歳から操作）
   * 新しいキャラ・転生：0歳で作り、12歳まで自動で進める（成人の儀は保留にしてプレイヤーが選ぶ）。
   * 子孫：その子の今の年齢まで自動で進める（12歳ちょうどなら成人の儀を保留にする。それより上なら成人の儀も自動）。
   * 追いつきの間は亡くならない（存命の子・スキップした子ども時代なので）。⚠ 伸びの倍率は仮：12歳まで 1.0、成人の儀のあとはログアウト中と同じ
   * =================================================================== */
  var CATCH_UP = { childGrowthMult: 1.0, adultGrowthMult: null /* null = OFFLINE_GROWTH_MULT */ };
  function catchUpMut(state, targetAge, rng, opts) {
    var guard = 0;
    var adultMult = opts && typeof opts.adultGrowthMult === 'number' ? opts.adultGrowthMult
      : (CATCH_UP.adultGrowthMult === null ? OFFLINE_GROWTH_MULT : CATCH_UP.adultGrowthMult);
    while (state.alive && !state.pendingEvent && state.age < targetAge && guard++ < 5000) {
      var last = state.age + 1 >= targetAge;
      var gm = isAdult(state) ? adultMult : CATCH_UP.childGrowthMult;
      var pe = advanceYearMut(state, autoChoice(state, rng), rng, { growthMult: gm, noDeath: true });
      if (pe) {
        if (last && pe.id === COMING_OF_AGE.id && !(opts && opts.autoCeremony)) return; // 志はプレイヤーが選ぶ
        resolveEventMut(state, pe.id, autoOptionIndex(state, rng), rng, { noDeath: true });
      }
    }
  }
  /*
   * 新しく始めるキャラ（大陸と種族を選ぶ。家柄などは割合でランダム）。12歳まで進め、成人の儀（志の選択）を保留にして返す。
   * 戻り値 { state, pendingEvent }。pendingEvent（成人の儀）は resolveEvent(state, 'coming_of_age', 志の番号, rng) で選ぶ。
   */
  // 塔暦の年の書き方（12-18 本人「塔暦1から」）。1より前（最初の世代の生まれ年）は「塔暦前N年」
  function towerYearText(y) {
    if (typeof y !== 'number' || !isFinite(y)) return '';
    return y >= 1 ? '塔暦' + y + '年' : '塔暦前' + (1 - y) + '年';
  }

  function startCharacter(opts, rng) {
    var st = createCharacter(opts, rng);
    catchUpMut(st, COMING_OF_AGE_AGE, rng);
    rollRareOfferMut(st, null); // 段階② バッチ2：ごくまれに希少種族として生まれる（受けるかは本人が選ぶ）
    return { state: st, pendingEvent: st.pendingEvent };
  }

  /* ===================================================================
   * 大陸ごとの種族の割合（選ぶ画面用）。⚠ 人口の表はまだないので、今ある相性の表（主要・普通・相性が悪い）から重みで出す。
   * counts（省略可）= Supabase の選択数 { 大陸id: { 種族id: 人数 } } を渡すと、その割合（プレイヤーの選択割合）も返す。
   * =================================================================== */
  var RACE_POPULATION_WEIGHT = { main: 10, normal: 3, bad: 1 }; // ⚠ 仮
  function continentRaceShares(continentId, counts) {
    var out = {};
    CONTINENTS.forEach(function (c) {
      if (continentId && c.id !== continentId) return;
      var t = 0, ct = 0, cc = counts && counts[c.id] ? counts[c.id] : null;
      RACES.forEach(function (r) { t += RACE_POPULATION_WEIGHT[getAffinity(c.id, r.id)]; if (cc) ct += Math.max(0, cc[r.id] || 0); });
      out[c.id] = RACES.map(function (r) {
        var aff = getAffinity(c.id, r.id);
        var rp = RACE_POWERS[r.id];
        var row = { race: r.id, name: r.name, affinity: aff, share: RACE_POPULATION_WEIGHT[aff] / t, power: rp ? { name: rp.name, text: rp.text } : null };
        if (cc) row.playerShare = ct > 0 ? Math.max(0, cc[r.id] || 0) / ct : null;
        return row;
      });
    });
    if (continentId && !out[continentId]) throw new Error('unknown continent: ' + continentId);
    return continentId ? out[continentId] : out;
  }

  /* ===================================================================
   * 死亡のあと：転生 か 子孫（2026-12-17 決定）
   * =================================================================== */
  // 種族ごとの「生まれたときの最大の素質」（才能「伝説級」× 種族の得意・不得意）。
  function raceBirthMax(raceId) {
    var race = getRace(raceId), top = TALENT_LEVELS[TALENT_LEVELS.length - 1].cap, out = {};
    ABILITY_IDS.forEach(function (id) { out[id] = Math.round(top * raceCapMult(race, id) * 10) / 10; });
    return out;
  }

  /*
   * 継承の割合と世代上限（2026-12-17 決定：割合は種族ごと。短命の種族ほど同じ現実の時間で多くの人生を重ねるので、
   * 1回あたりの割合を低くして、同じ時間ではどの種族も有利にならないようにする。世代上限も「効く」値にする）。
   * descendant = 子孫に移るときの割合、rebirth = 転生のときの割合、ceilingStep = 世代上限の1世代あたりの上がり幅。
   * ⚠ 数字は sim/tuning.js（A）の案。本人の確認待ち。
   * 世代上限（能力ごと）= 種族の「基準の素質」×(1 + ceilingStep ×(世代−1))、最大 INHERITANCE_CEILING.maxMult 倍。
   *   基準の素質 = 才能 TALENT_LEVELS[talentLevel] の素質 × 種族の得意・不得意。
   *   （前は「伝説級120 ×種族」が元で、ふつうの素質（約52）では一度も効かなかった。古い値：+5%/世代・最大2倍・元は伝説級）
   * 受け継いだ分は素質に足すが、上限を超える分は足さない（もともと上限を超える素質は削らない）。転生は世代1（上限 = 基準の素質）。
   */
  var INHERITANCE_CEILING = { talentLevel: 6, maxMult: 1.5 };
  // 案（sim/tuning.js A の「推奨」）：f = その種族の1回の人生の現実の日数 ÷ 人間の日数（継承なしで測った値：
  //   人間1・獣人1.11・有翼人1.89・魔人2.66・ドワーフ4.05・エルフ6.42・竜人6.81）。
  //   子孫の割合 = 10% × √f、転生の割合 = 子孫の半分、世代上限の上がり幅 = 3% × f（上限 1.5 倍に届く日数がどの種族もほぼ同じ）
  var RACE_INHERITANCE = {
    human: { descendant: 0.10, rebirth: 0.05, ceilingStep: 0.03 },
    beast: { descendant: 0.105, rebirth: 0.053, ceilingStep: 0.033 },
    winged: { descendant: 0.137, rebirth: 0.069, ceilingStep: 0.057 },
    demon: { descendant: 0.163, rebirth: 0.082, ceilingStep: 0.08 },
    dwarf: { descendant: 0.201, rebirth: 0.101, ceilingStep: 0.122 },
    elf: { descendant: 0.253, rebirth: 0.127, ceilingStep: 0.193 },
    dragon: { descendant: 0.261, rebirth: 0.131, ceilingStep: 0.204 }
  };
  // 転生で受け継ぐ銀貨の割合（2026-12-17 決定：一部を受け継ぐ）。⚠ 仮 25%（sim/tuning.js の D）
  var REBIRTH_SILVER_SHARE = 0.25;
  // 子孫に移るときの銀貨（12-18 決定）：亡くなった人の銀貨の75%を移った子（養子も）が受け継ぎ、残り25%は亡くなった大陸の金庫へ。
  // 夫婦（プレイヤー同士）で共有していた銀貨は、合計の半分を亡くなった人の分として数える（family.js の nextLifeFor が estateSilver で渡す）。
  // ⚠ 金庫の置き場所は段階②の経済で作る。今は報告（inheritance.toTreasury）に額を出すだけ（サーバーは世界の state に足す）。
  // ⚠ 盗賊ギルドの決まり（死亡時に75%を取られ、子孫・転生の取り分はその残りから）は段階②。まだ入れていない。
  var DESCENDANT_SILVER_SHARE = 0.75;
  function inheritanceParams(raceId) {
    var p = RACE_INHERITANCE[raceId];
    if (!p) throw new Error('unknown race: ' + raceId);
    return p;
  }
  function inheritanceShare(raceId, mode) { return inheritanceParams(raceId)[mode === 'rebirth' ? 'rebirth' : 'descendant']; }
  function inheritanceCeilingBase(raceId) {
    var race = getRace(raceId), base = TALENT_LEVELS[INHERITANCE_CEILING.talentLevel].cap, out = {};
    ABILITY_IDS.forEach(function (id) { out[id] = Math.round(base * raceCapMult(race, id) * 10) / 10; });
    return out;
  }
  // 継承モジュールに渡す設定（種族の割合・上がり幅・最大倍率）。over（省略可）で上書き
  function inheritanceConfigFor(raceId, mode, over) {
    var p = inheritanceParams(raceId), c = { rate: inheritanceShare(raceId, mode), ceilingPerGeneration: p.ceilingStep,
      ceilingMaxMult: INHERITANCE_CEILING.maxMult, ceilingMode: 'additive' };
    if (over) for (var k in over) c[k] = over[k];
    return c;
  }
  // 世代上限（能力ごと）
  function inheritanceCeiling(raceId, generation, over) {
    var mod = Inheritance, cfg = inheritanceConfigFor(raceId, 'descendant', over), base = inheritanceCeilingBase(raceId), out = {};
    var m = mod ? mod.ceilingMult(generation, cfg) : 1;
    ABILITY_IDS.forEach(function (id) { out[id] = base[id] * m; });
    return out;
  }
  function sumCaps(s) { var t = 0; ABILITY_IDS.forEach(function (id) { t += s.abilities[id].cap; }); return Math.round(t * 10) / 10; }

  /*
   * 子孫に移る。deadState = 先に亡くなったプレイヤーのキャラ（死亡時の state）。
   * opts = {
   *   otherParent: もう一方の親のステータス（{abilities} か {id: 数値}）。省略すると deadState.spouse（NPC の今の能力）を使う。
   *               もう一方の親がプレイヤーなら、子に移る時点の今の state（その親も亡くなっていれば死亡時の state）を渡す。
   *   useGrowthItem: 12歳未満の子に移るときに成長の秘薬を1つ使う（持っていなければエラー）,
   *   catchUp: false で、子を0歳のまま返す（計算の確認用。ふだんは子の今の年齢まで自動で進める）,
   *   inheritance: 継承モジュールの差し替え, inheritanceConfig: 設定の上書き（rate・target など）
   * }
   * 子は0歳で作って継承を当てはめ、子の今の年齢（秘薬なら12歳）まで自動で進める（家族は「両親」）。
   * 身分（⚠16-4、12-18 本人決定）：子は亡くなった親の今の身分（deadState.status）をそのまま受け継ぐ（抽選しない）。
   *   今の年齢まで進める前に決めるので、収入・出来事も受け継いだ身分で動く。のちに「取り立て」で上がるのは今までどおり。
   *   ⚠ 解釈：生まれの身分（birthStatus＝出生点の身分）も同じ値にする（家の格を出生点に数える）。
   *   ⚠ 解釈：引き取った孤児・養子に移るときも同じく親の身分を受け継ぐ。転生・孤児転生は今までどおり抽選。
   * 持ち物は子が受け継ぐ（⚠ 解釈）。
   * 銀貨（12-18 決定）：亡くなった人の銀貨（opts.estateSilver があればその額。なければ deadState.money）の75%を子が受け継ぎ、
   *   25%は亡くなった大陸の金庫へ（inheritance.toTreasury = { continent, silver } と戻り値の toTreasury で知らせる）。
   *   受け継いだ銀貨は、子を今の年齢まで進めたあとに足す（⚠ 子の家の所持金はそのまま残る）。opts.silverShare で割合を上書きできる。
   * 養子（12-18 決定：同性の夫婦が追加の銀貨で迎えた子。child.asHeir）は、実の子と同じく両親の能力を受け継ぐ。
   */
  function continueAsDescendant(deadState, childIndex, rng, opts) {
    opts = opts || {};
    if (deadState.alive) throw new Error('character is still alive');
    var heir = null, cands = getHeirCandidates(deadState);
    for (var i = 0; i < cands.length; i++) if (cands[i].index === childIndex) heir = cands[i];
    if (!heir) throw new Error('no eligible child at index ' + childIndex);
    var usedItem = false;
    if (!heir.eligible) {
      if (!opts.useGrowthItem) throw new Error('no eligible child at index ' + childIndex + ' (under ' + FAMILY_MODEL.heirMinAge + ': needs the growth item)');
      if (itemCount(deadState, GROWTH_ITEM_ID) < 1) throw new Error('no growth item');
      usedItem = true;
    }
    var mod = opts.inheritance || Inheritance;
    if (!mod) throw new Error('inheritance module is not loaded (load src/inheritance.js first)');
    var child = heir.child;
    var gen = (deadState.generation || 1) + 1;
    var st = createCharacter({
      continent: deadState.continent, race: child.race, sex: child.sex, family: 'parents',
      familyName: child.familyName || deadState.familyName, playerName: deadState.playerName, lifespan: child.lifespan,
      birthYear: deadState.birthYear + child.birthAge, generation: gen, lifeNumber: (deadState.lifeNumber || 1) + 1,
      status: deadState.status // ⚠16-4：親の身分をそのまま（birthStatus も同じ。⚠ 引き取った孤児・養子も）
    }, rng);
    var other = opts.otherParent !== undefined ? opts.otherParent : deadState.spouse;
    var cfg = inheritanceConfigFor(child.race, 'descendant', opts.inheritanceConfig);
    var famP = evolutionPower(deadState, 'familyGrowth'); // 段階② バッチ2：群れの長「群れの絆」＝子が受け継ぐ量が多い
    if (famP) cfg = merge2(cfg, { rate: cfg.rate * (1 + famP.value) });
    // 工程4（12-18 決定）：引き取った孤児は親から能力を受け継がない（その子自身の能力）。養子（asHeir）は実の子と同じく受け継ぐ
    var asHeir = !!child.adopted && !!child.asHeir;
    var adopted = (!!child.adopted && !asHeir) || !!opts.noInheritance, inh, res;
    if (adopted) {
      inh = { ceilingMult: 1 };
      res = { added: 0, ceilingHits: 0, target: cfg.target || (mod.CONFIG && mod.CONFIG.target) || 'potential' };
    } else {
      inh = mod.computeInheritance({
        abilityIds: ABILITY_IDS, deadParent: deadState, otherParent: other,
        raceBonus: raceInheritanceBonus(child.race), generation: gen, birthMax: inheritanceCeilingBase(child.race)
      }, cfg);
      res = mod.applyInheritance(st, inh, cfg);
    }
    var inv = {};
    for (var key in (deadState.inventory || {})) inv[key] = deadState.inventory[key];
    st.inventory = inv;
    // 装備（段階②）はそのまま子に残す（引き取った子も全部）。ここでは中身を見ずに渡すだけ
    if (deadState.equipment !== undefined && deadState.equipment !== null) st.equipment = cloneState(deadState.equipment);
    // 素材（段階②の狩りの落とし物）も持ち物と同じく子に残す（⚠ 解釈）。作戦（攻め・守り・魔法優先と逃げる線）も引き継ぐ（⚠ 解釈）
    if (deadState.materials) st.materials = cloneState(deadState.materials);
    if (deadState.strategy) st.strategy = cloneState(deadState.strategy);
    // 技能の段階は子孫なら死亡時から2つ下げて残す（12-18 本人決定）。⚠ 引き取った子も同じ扱い
    st.skillBase = descendantSkillBase(skillValues(deadState));
    // 塔の自己最高：子孫は大陸ごとの記録から20階下げて残す（12-18 本人「子孫は20階下から」）。⚠ 引き取った子も同じ扱い
    var tw = descendantTowerRecord(deadState, st.continent);
    if (tw) st.tower = tw;
    if (usedItem) addItemMut(st, GROWTH_ITEM_ID, -1);
    // 銀貨（12-18 決定）：75%を子へ、25%を亡くなった大陸の金庫へ
    var silverShare = typeof opts.silverShare === 'number' ? opts.silverShare : DESCENDANT_SILVER_SHARE;
    var estate = typeof opts.estateSilver === 'number' ? Math.max(0, Math.floor(opts.estateSilver)) : Math.floor(Math.max(0, deadState.money || 0));
    // 段階③ まとまり③（8章3番）：盗賊ギルドの人は、分ける前に銀貨の75%を亡くなった大陸の金庫へ（tax.js の thiefDeath。税の代わり）
    var thiefTaken = stage3ThiefTaken(deadState, estate);
    var heirSilver = Math.floor((estate - thiefTaken) * silverShare), toTreasury = { continent: deadState.continent, silver: estate - heirSilver };
    if (thiefTaken > 0) toTreasury.thiefTaken = thiefTaken;
    st.inheritance = { mode: 'descendant', generation: gen, target: res.target, share: cfg.rate, added: Math.round(res.added * 10) / 10,
      ceilingHits: res.ceilingHits, ceilingMult: inh.ceilingMult, parentFamilyName: deadState.familyName,
      potentialAtBirth: sumCaps(st), usedGrowthItem: usedItem, childAge: usedItem ? FAMILY_MODEL.heirMinAge : heir.age, adopted: !!child.adopted,
      adoptedHeir: asHeir, estateSilver: estate, silver: heirSilver, silverShare: silverShare, toTreasury: toTreasury };
    if (adopted) addLog(st, '先代の' + deadState.name + 'に引き取られた子として歩み始める（第' + gen + '世代）。');
    else if (asHeir) addLog(st, '先代の' + deadState.name + 'の養子として歩み始める（第' + gen + '世代）。親から受け継いだ力：' + fmt(res.added) + '。');
    else addLog(st, '先代の' + deadState.name + 'の子として生まれる（第' + gen + '世代）。親から受け継いだ力：' + fmt(res.added) + '。');
    if (opts.catchUp !== false) {
      catchUpMut(st, usedItem ? FAMILY_MODEL.heirMinAge : heir.age, rng);
      if (usedItem) addLog(st, ITEMS[GROWTH_ITEM_ID].name + 'の力で、すぐに' + FAMILY_MODEL.heirMinAge + '歳まで育った。');
      st.inheritance.ageAtStart = st.age;
    }
    stage2DescendantMut(st, deadState, child); // 段階② バッチ2：進化は親と一緒に（同じ段）、流派・属性の技能は −2段階
    if (deadState.stage3Mark && stage3Ready()) stage3DescendantMut(st, deadState); // 段階③：職業 −2・通行証はそのまま・家系の id を受け継ぐ
    if (heirSilver > 0) {
      addMoney(st, heirSilver); st.inheritedMoney = heirSilver;
      addLog(st, '先代から銀貨' + heirSilver + 'を受け継いだ（' + fmt(toTreasury.silver) + 'は' + getContinent(toTreasury.continent).name + 'の金庫へ）。');
    }
    return { state: st, usedGrowthItem: usedItem, toTreasury: toTreasury, silver: heirSilver };
  }

  /*
   * 転生（2026-12-17 決定）：能力の一部（割合は種族ごと）＋銀貨の一部（REBIRTH_SILVER_SHARE）を受け継ぐ。種族と大陸は自由に選べる。
   * opts = { race, continent（省略すると前と同じ）, orphan（継ぐ子がいないとき：生まれが孤児）, catchUp: false（0歳のまま返す）,
   *          inheritanceConfig, silverShare（上書き） }
   * 世代は 1 に戻る（世代上限 = 基準の素質）。12歳まで自動で進め、成人の儀を保留にして返す。持ち物は受け継がない（⚠ 解釈）。
   * ⚠ 解釈：継ぐ子がいないときの転生（孤児）も、同じ割合で能力と銀貨を受け継ぐ。
   */
  function rebirth(deadState, opts, rng) {
    opts = opts || {};
    if (deadState.alive) throw new Error('character is still alive');
    var raceId = opts.race || deadState.race, contId = opts.continent || deadState.continent;
    if (!getRace(raceId)) throw new Error('unknown race: ' + raceId);
    if (!getContinent(contId)) throw new Error('unknown continent: ' + contId);
    var st = createCharacter({
      continent: contId, race: raceId,
      family: opts.orphan ? 'orphan' : undefined, playerName: deadState.playerName,
      generation: 1, lifeNumber: (deadState.lifeNumber || 1) + 1,
      birthYear: typeof opts.birthYear === 'number' ? opts.birthYear : undefined // 世界の塔暦に合わせる（サーバーが渡す）
    }, rng);
    var mod = opts.inheritance || Inheritance, added = 0, hits = 0, cfg = inheritanceConfigFor(raceId, 'rebirth', opts.inheritanceConfig);
    if (mod) {
      var inh = mod.computeInheritance({ abilityIds: ABILITY_IDS, deadParent: deadState, otherParent: null,
        raceBonus: raceInheritanceBonus(raceId), generation: 1, birthMax: inheritanceCeilingBase(raceId) }, cfg);
      var res = mod.applyInheritance(st, inh, cfg);
      added = res.added; hits = res.ceilingHits;
    }
    // 技能の段階は能力を受け継ぐのと同じ割合だけ残す（決定）
    st.skillBase = scaledSkillBase(skillValues(deadState), cfg.rate);
    var silverShare = typeof opts.silverShare === 'number' ? opts.silverShare : REBIRTH_SILVER_SHARE;
    // 段階②（12-18 決定・12-20 つなぎ込み）：転生では装備を全部売った値（金庫が買い取る）を銀貨に足してから、受け継ぐ割合をかける。
    //   受け継がない分（75%）は亡くなった大陸の金庫へ（inheritance.toTreasury で知らせる。サーバーが金庫に入れる）。
    //   opts.payoutMult：金庫が少ないときの買い取りの倍率（サーバーが渡す。なければ 1）。素材は受け継がない（持ち物と同じ ⚠ 解釈）
    var EQ = mod2('equipment'), sale = 0;
    if (EQ && deadState.equipment) {
      sale = EQ.equipmentSellTotal(deadState);
      if (typeof opts.payoutMult === 'number' && opts.payoutMult >= 0 && opts.payoutMult < 1) sale = Math.floor(sale * opts.payoutMult);
    }
    // 段階③ まとまり③：盗賊は手持ちの75%を先に金庫へ（装備を売った値はそのあとに足す：tax.js の読み）。
    //   魔王軍だった人は転生で銀貨を受け継げない（12-18 本人 ⚠2「罰は転生でアイテム・銀貨を受け継げないだけ残す」）
    var thiefTaken = stage3ThiefTaken(deadState, Math.max(0, deadState.money || 0));
    var estate = Math.max(0, deadState.money || 0) - thiefTaken + sale;
    var demonPenalty = !!(deadState.stage3Mark && stage3Ready() && isFactionMember(deadState, 'demon'));
    var silver = demonPenalty ? 0 : Math.floor(estate * silverShare);
    if (silver > 0) { addMoney(st, silver); st.startMoney = st.money; st.inheritedMoney = silver; }
    var toTreasury = { continent: deadState.continent, silver: Math.round((estate + thiefTaken - silver) * 100) / 100 };
    if (thiefTaken > 0) toTreasury.thiefTaken = thiefTaken;
    st.inheritance = { mode: opts.orphan ? 'orphan_rebirth' : 'rebirth', generation: 1, share: cfg.rate, added: Math.round(added * 10) / 10,
      ceilingHits: hits, silver: silver, silverShare: silverShare, potentialAtBirth: sumCaps(st), equipmentSale: sale, toTreasury: toTreasury };
    if (demonPenalty) { st.inheritance.demonPenalty = true; addLog(st, '魔王軍に身を置いていた前世の銀貨は、何ひとつ受け継げなかった。'); }
    addLog(st, (opts.orphan ? '継ぐ子がいなかったため、' + getContinent(st.continent).name + 'の孤児として生まれ変わった。' : '新しい命として生まれ変わった。') +
      '前世から受け継いだ力：' + fmt(added) + (silver > 0 ? '、銀貨' + silver : '') + '。');
    if (opts.catchUp !== false) { catchUpMut(st, COMING_OF_AGE_AGE, rng); st.inheritance.ageAtStart = st.age; }
    // 段階② バッチ2：進化は失う（次の人生で候補になりやすい）。流派は抜ける（入り直しは無料）。ごくまれに希少種族として生まれる
    stage2RebirthMut(st, deadState, cfg.rate);
    if (deadState.stage3Mark && stage3Ready()) stage3RebirthMut(st, deadState); // 段階③：職業は −2 で持ち越し・通行証はなくなる・家系は新しく
    return { state: st };
  }

  /*
   * 死亡後の選択をまとめた入口。choice = { mode: 'descendant'|'rebirth', childIndex, useGrowthItem, race, continent }
   * 子孫：12歳以上の子に移る（12歳未満の子は useGrowthItem で成長の秘薬を使えば移れる）。
   * 移れる子がいなければ、孤児として転生（種族と大陸は choice で自由に選べる。省略すると前と同じ。2026-12-17 決定）。
   */
  function nextLife(deadState, choice, rng, opts) {
    choice = choice || {};
    var heirs = getEligibleHeirs(deadState);
    if (choice.mode === 'descendant' || !choice.mode) {
      if (choice.childIndex !== undefined && (heirs.length || choice.useGrowthItem)) {
        var o = {}; for (var k in (opts || {})) o[k] = opts[k];
        o.useGrowthItem = !!choice.useGrowthItem;
        var d = continueAsDescendant(deadState, choice.childIndex, rng, o);
        return { mode: 'descendant', state: d.state, usedGrowthItem: d.usedGrowthItem, toTreasury: d.toTreasury };
      }
      if (heirs.length) {
        var d0 = continueAsDescendant(deadState, heirs[0].index, rng, opts);
        return { mode: 'descendant', state: d0.state, usedGrowthItem: false, toTreasury: d0.toTreasury };
      }
      return { mode: 'orphan_rebirth', state: rebirth(deadState, merge2(opts, { race: choice.race, continent: choice.continent, orphan: true }), rng).state };
    }
    return { mode: 'rebirth', state: rebirth(deadState, merge2(opts, { race: choice.race, continent: choice.continent }), rng).state };
  }
  function merge2(a, b) { var o = {}, k; for (k in (a || {})) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }

  /* ===================================================================
   * 戦闘での敗北（受け口だけ。戦闘そのものは段階②）
   * 5% で戦死（deathCause 'battle'）、95% で瀕死（体調がとても低い）で逃げ延びる（決定）。
   * =================================================================== */
  var BATTLE_DEFEAT = { deathChance: 0.05, nearDeathHealth: 5 };
  var NEAR_DEATH_CLEAR_HEALTH = 30; // 体調がここまで戻ったら瀕死が解ける
  // state を直接書き換える版。戻り値 true = 戦死
  function battleDefeatMut(s, rng, opts) {
    var p = opts && typeof opts.deathChance === 'number' ? opts.deathChance : BATTLE_DEFEAT.deathChance;
    if (rnd(rng) < p) { die(s, 'battle'); return true; }
    var ndp = racePower(s, 'nearDeathHealth'); // 竜の体
    s.health = Math.min(s.health, opts && typeof opts.nearDeathHealth === 'number' ? opts.nearDeathHealth : (ndp ? ndp.value : BATTLE_DEFEAT.nearDeathHealth));
    s.nearDeath = true;
    addLog(s, '戦いに敗れ、瀕死の傷を負いながらも逃げ延びた。');
    return false;
  }
  /* 瀕死の治療（12-24 本人「2 落ちる割合も上げる」「銀貨10万にして」）
   *   銀貨を払うと、瀕死が解けて体調が HEAL.health に戻る。払った銀貨は今いる大陸の金庫へ（帳簿 'heal'）
   *   何回目でも同じ額（12-24 本人「1」＝毎回10万）。sameDayMult を2にすると、同じ日（日本時間）の2回目から倍になる。state.healDay = { day, used }
   *   瀕死でないとき（体調が下がっただけ）は使えない。治療をしなければ、今までどおり年ごとに体調が戻る */
  var HEAL = { fee: 100000, sameDayMult: 1, health: 100 };
  function healDayOf(state, nowMs) {
    var day = Math.floor((nowMs + JST_OFFSET_MS) / 86400000), h = state.healDay;
    return h && h.day === day ? h : { day: day, used: 0 };
  }
  function healCost(state, nowMs) { return Math.round(HEAL.fee * Math.pow(HEAL.sameDayMult, healDayOf(state, nowMs).used)); }
  // 画面用：{ need（瀕死か）, cost（次の1回の額）, used（今日の回数）, canPay }
  function healStatus(state, nowMs) {
    var cost = healCost(state, nowMs);
    return { need: !!(state.alive && state.nearDeath), cost: cost, used: healDayOf(state, nowMs).used, canPay: (state.money || 0) >= cost, sameDayMult: HEAL.sameDayMult };
  }
  function healNearDeath(state, nowMs) {
    if (!state.alive) throw s3err('dead', 'character is dead');
    if (!state.nearDeath) throw s3err('not_near_death', '瀕死ではありません。');
    var cost = healCost(state, nowMs), h = healDayOf(state, nowMs);
    if (!((state.money || 0) >= cost)) throw s3err('no_money', '治療には銀貨' + cost + '枚が要ります。');
    var s = cloneState(state);
    s.money = Math.round((s.money - cost) * 100) / 100;
    ledgerAddMut(s, s.continent, 'in', 'heal', cost);
    s.healDay = { day: h.day, used: h.used + 1 };
    s.health = Math.max(s.health, HEAL.health);
    s.nearDeath = false;
    addLog(s, '治療を受けて、瀕死から持ち直した（銀貨' + cost + '枚）。');
    return { state: s, cost: cost, health: s.health };
  }
  function applyBattleDefeat(state, rng, opts) {
    if (!state.alive) throw new Error('character is dead');
    var s = cloneState(state);
    var died = battleDefeatMut(s, rng, opts);
    return { state: s, died: died };
  }

  /* ===================================================================
   * 塔の迷宮（段階① 工程6、2026-12-18 本人決定「案2」）
   * - 7つの大陸に塔が1つずつ（CONTINENTS[].tower）。今住んでいる大陸の塔に登る。中は迷宮で、1階ずつ登る。
   * - 魔物は仮の表（8系統 × 危険度1〜10）。属性は記録するだけで、段階①では戦いに効かない（段階②で使う）。
   * - 戦いは作戦・装備なしの簡単なもの：能力から「強さ」を出し、階の強さとの差で勝率を決める（ロジスティック）。
   *   段階②で本当の戦闘に置き換える（魔物の表は残す）。魅力（cha）はギルド戦の指揮なので使わない。
   * - 負けたら瀕死で戻る。塔では戦死しない（12-18 本人「塔の負けは3」）。瀕死の間は登れない。1回の挑戦は最初の負けで終わる。
   * - 記録するのは「その人生で着いた一番上の階」だけ（state.tower.highestFloor）。ギルドの塔の点数は段階③。
   * - ⚠ 人生ごとの記録（新しい人生では0から。子孫・転生に引き継ぐかは未決）。
   * =================================================================== */
  // 基本属性7つ（2026-12-18 決定）と大陸の結び付き
  var ELEMENTS = [
    { id: 'light', name: '光' }, { id: 'water', name: '水' }, { id: 'earth', name: '地' }, { id: 'wind', name: '風' },
    { id: 'fire', name: '火' }, { id: 'dark', name: '闇' }, { id: 'thunder', name: '雷' }
  ];
  var CONTINENT_ELEMENT = { aldia: 'light', silvan: 'water', grant: 'earth', zarga: 'wind', valka: 'fire', necroa: 'dark', celest: 'thunder' };

  // 迷宮の魔物の系統（本人決定：獣・竜・不死・精霊・虫・植物・魔造・異形。異形はどの大陸でもまれ）
  // weight：出やすさ ⚠ 仮。elementChance：属性を持つ割合 ⚠ 仮
  var MAZE_MONSTER_SYSTEMS = [
    { id: 'beast', name: '獣', weight: 16, elementChance: 0.2 },
    { id: 'dragon', name: '竜', weight: 12, elementChance: 0.7 },
    { id: 'undead', name: '不死', weight: 14, elementChance: 0.3 },
    { id: 'spirit', name: '精霊', weight: 12, elementChance: 0.95 },
    { id: 'insect', name: '虫', weight: 16, elementChance: 0.1 },
    { id: 'plant', name: '植物', weight: 14, elementChance: 0.3 },
    { id: 'construct', name: '魔造', weight: 12, elementChance: 0.5 },
    { id: 'aberrant', name: '異形', weight: 2, elementChance: 0.5 }
  ];
  var MAZE_ELEMENT_HOME_SHARE = 0.8; // ⚠ 仮：属性を持つ魔物のうち、その大陸の属性になる割合（残りはほかの6属性から）
  // 魔物の表（系統 × 危険度1〜10）。⚠ 名前は仮（系統と危険度だけ）。段階②で中身（能力・技）を入れる。
  var MAZE_MONSTERS = [];
  MAZE_MONSTER_SYSTEMS.forEach(function (sys) {
    for (var d = 1; d <= 10; d++) MAZE_MONSTERS.push({ id: sys.id + '_' + d, system: sys.id, systemName: sys.name, danger: d,
      name: sys.name + '・危険度' + d + '（⚠ 仮）' });
  });
  var MAZE_MONSTER_BY_ID = {};
  MAZE_MONSTERS.forEach(function (m) { MAZE_MONSTER_BY_ID[m.id] = m; });

  // 塔のつまみ。⚠ すべて仮（本人の確認待ち）。初期値は sim/tower.js（sim/results-tower.json）で測って選んだもの
  var TOWER = {
    floors: 100,           // 階の数（12-18 本人「100階」。30・50・100 を測った、sim/results-tower.json）
    strengthLow: 25,       // ⚠ 1階の強さ（下の towerPower と同じ単位。成人の強さはだいたい 35〜80）
    strengthHigh: 120,     // ⚠ 最上階の強さ（着くのが一生のうち1%未満になるように）。12-24 伸びの改善で 80 → 120（legacyToNew(80)）
    curve: 1.0,            // ⚠ 階ごとの強さの伸び方（1 = まっすぐ、1より大きいと上の階ほど急）
    fightScale: 4.5,       // ⚠ 勝率の傾き（強さの差がこれだけあると勝率 約73%）。12-24 伸びの改善で 3 → 4.5（強さが約1.5倍になったため）
    floorsPerRun: 20,      // ⚠ 1回の挑戦で登る最大の階数（階の数の1/5）
    startFrom: 'record',   // ⚠ 挑戦の始まり：'record'（自己最高の次の階から）/ 'first'（毎回1階から）
    runsPerEqYear: 0.25,   // ⚠ 「塔に登る」100% のとき、人間換算1年あたりの挑戦の回数（割合で減る）。
                           //   40% で一生に約3回・負け約1.3回 = 今の戦う方針（combatDefeatPerEqYear）とだいたい同じ危なさ
    descendantFloorDrop: 20, // 子孫は先代の自己最高から20階下から続ける、転生は1階から（12-18 本人「子孫は20階下から」）
    topTitle: '塔ごと＋一番乗り' // 最上階の称号の形（12-18 本人「塔ごと＋一番乗り」）。名前は下の towerTitleName（⚠ 仮）
  };
  // 強さの出し方（段階②の役目を目安にした重み ⚠ 仮。合計1）
  //   攻撃 = 筋力（物理）と「魔力0.8＋制御0.2」（魔法。制御は失敗しにくさ）の高いほう → 魔法使いも戦士も登れる
  //   先手・回避 = 敏捷と感応、守り = 耐久（被ダメ軽減）と体力（余力）、心 = 知力（作戦がはまる）と意志（劣勢で崩れない）、
  //   加護・運 = 信仰（加護・回復）と運（会心・危機回避）
  var TOWER_POWER_WEIGHTS = { attack: 0.40, initiative: 0.15, guard: 0.20, mind: 0.10, fortune: 0.15 };
  function towerPowerParts(state) {
    var a = function (id) { return state.abilities[id].cur; };
    var phys = a('str'), magic = 0.8 * a('mag') + 0.2 * a('ctl');
    return { attack: Math.max(phys, magic), physical: phys, magic: magic, initiative: (a('agi') + a('sen')) / 2,
      guard: (a('end') + a('vit')) / 2, mind: (a('int') + a('wil')) / 2, fortune: (a('fai') + a('luk')) / 2 };
  }
  function towerPower(state) {
    var p = towerPowerParts(state), w = TOWER_POWER_WEIGHTS, rp = racePower(state, 'towerStrength'); // 精霊の眼
    return w.attack * p.attack + w.initiative * p.initiative + w.guard * p.guard + w.mind * p.mind + w.fortune * p.fortune + (rp ? rp.value : 0);
  }
  // 階の強さ（1階 = strengthLow、最上階 = strengthHigh）
  function floorStrength(floor, cfg) {
    cfg = cfg || TOWER;
    var h = cfg.floors > 1 ? (clamp(floor, 1, cfg.floors) - 1) / (cfg.floors - 1) : 1;
    return cfg.strengthLow + (cfg.strengthHigh - cfg.strengthLow) * Math.pow(h, cfg.curve);
  }
  // 階の危険度（1〜10）。強さの幅を10等分
  function floorDanger(floor, cfg) {
    cfg = cfg || TOWER;
    var x = (floorStrength(floor, cfg) - cfg.strengthLow) / Math.max(1e-9, cfg.strengthHigh - cfg.strengthLow);
    return clamp(1 + Math.floor(x * 10), 1, 10);
  }
  function fightWinChance(power, strength, cfg) {
    cfg = cfg || TOWER;
    return 1 / (1 + Math.exp(-(power - strength) / cfg.fightScale));
  }
  // その階で出会う魔物（系統・危険度・属性）。属性を持つ魔物は大陸の属性になりやすい
  function drawMazeMonster(continentId, danger, rng) {
    var sys = pickWeighted(rng, MAZE_MONSTER_SYSTEMS, function (x) { return x.weight; });
    var m = MAZE_MONSTER_BY_ID[sys.id + '_' + clamp(danger, 1, 10)];
    var element = null;
    if (rnd(rng) < sys.elementChance) {
      var home = CONTINENT_ELEMENT[continentId];
      if (rnd(rng) < MAZE_ELEMENT_HOME_SHARE || !home) element = home || pick(rng, ELEMENTS).id;
      else element = pick(rng, ELEMENTS.filter(function (e) { return e.id !== home; })).id;
    }
    return { id: m.id, system: m.system, danger: m.danger, element: element, name: m.name };
  }
  // 今住んでいる大陸の塔の記録（なければ作る。大陸が変わったら、その塔の記録に切り替える）
  function towerOf(state) {
    var t = state.tower;
    if (!t) t = state.tower = { towerId: state.continent, highestFloor: 0, records: {}, runs: 0, losses: 0, meter: 0 };
    if (t.towerId !== state.continent) {
      t.records[t.towerId] = t.highestFloor;
      t.towerId = state.continent;
      t.highestFloor = t.records[state.continent] || 0;
    }
    return t;
  }
  // 登れるか（理由つき）。⚠ 成人の儀（志を選ぶ）の前は登れない（仮）
  function towerBlockReason(state) {
    if (!state.alive) return 'dead';
    // ⚠ 眠り（現実2週間ログアウトしたあと）はまだ作っていない。state.sleeping があれば登らない
    if (state.sleeping) return 'sleeping';
    if (state.nearDeath) return 'near_death';
    if (!isAdult(state)) return 'not_adult';
    return null;
  }
  function canClimbTower(state) { return towerBlockReason(state) === null; }
  // 1回の挑戦（state を直接書き換える）。最初の負けで終わる。戻り値は記録用
  function climbRunMut(state, rng) {
    var t = towerOf(state), cfg = TOWER, N = cfg.floors;
    var name = getContinent(state.continent).tower;
    var res = { towerId: t.towerId, from: null, to: null, fights: 0, lost: false, died: false, monster: null, newRecord: false, reachedTop: false };
    if (!canClimbTower(state)) { res.blocked = towerBlockReason(state); return res; }
    var start = cfg.startFrom === 'first' ? 1 : t.highestFloor + 1;
    if (start > N) { res.atTop = true; return res; } // ⚠ 最上階に着いたあとは登らない（仮）
    t.runs++;
    var before = t.highestFloor, top = start - 1;
    // 段階②（12-20）：塔の戦いは本当の戦闘（combat.js）と魔物の表（monsters.js）。作戦と逃げる線はキャラの作戦（初期値 4割で逃げる）。
    //   逃げたら瀕死にならず体調が残りの体力まで下がって、その挑戦は終わる（決4）。モジュールがないときは今までの仮の戦い
    var C = mod2('combat'), MO = mod2('monsters');
    var player = C && MO ? playerCombatant(state, { context: 'tower' }) : null, power = player ? 0 : towerPower(state);
    var holyPower = !!evolutionPower(state, 'holyStrength');
    for (var f = start; f < start + cfg.floorsPerRun && f <= N; f++) {
      res.fights++;
      if (player) {
        var tm = MO.towerMonster(f, state.continent, rng);
        if (holyPower) player = playerCombatant(state, { context: 'tower', foeFamily: tm.family }); // 白き翼：不死・異形にだけ強い
        res.monster = { id: tm.monsterId, system: tm.family, systemName: (MO.FAMILIES.filter(function (x) { return x.id === tm.family; })[0] || {}).name,
          danger: tm.danger, element: tm.element, name: tm.name };
        var br = C.resolveBattle(player, tm.combatant, { context: 'tower' }, rng);
        if (br.winner === 'attacker') { top = f; continue; }
        res.lines = br.lines;
        if (br.fled && br.fledSide === 'attacker') {
          res.fled = true; res.fledFloor = f;
          state.health = Math.min(state.health, Math.max(1, Math.round(100 * br.hpLeft.attacker)));
          break;
        }
        res.lost = true; res.lostFloor = f;
        break;
      }
      var mon = drawMazeMonster(state.continent, floorDanger(f, cfg), rng);
      res.monster = mon;
      if (rnd(rng) < fightWinChance(power, floorStrength(f, cfg), cfg)) { top = f; continue; }
      res.lost = true; res.lostFloor = f;
      break;
    }
    res.from = start; res.to = top;
    if (top > t.highestFloor) { t.highestFloor = top; res.newRecord = true; }
    if (top >= N && before < N) {
      res.reachedTop = true;
      setFlag(state, 'tower_top:' + t.towerId);
      addLog(state, name + 'の最上階（' + N + '階）に着いた。' + (cfg.topTitle ? '「' + cfg.topTitle + '」と呼ばれるようになった。' : ''));
    } else if (res.lost) {
      addLog(state, name + 'の迷宮で' + res.lostFloor + '階の' + (res.monster.systemName || res.monster.name) + '（危険度' + res.monster.danger + '）に敗れた。'
        + (top >= start ? '（' + top + '階まで登った）' : ''));
    } else if (res.fled) {
      addLog(state, name + 'の迷宮の' + res.fledFloor + '階で' + res.monster.name + 'から逃げ帰った。' + (top >= start ? '（' + top + '階まで登った）' : ''));
    } else {
      addLog(state, name + 'の迷宮を' + top + '階まで登った。');
    }
    if (res.lost) {
      t.losses++;
      // 12-18 本人「塔の負けは3」：塔で負けても戦死せず、瀕死で戻るだけ（行動力で何度も挑むと戦死が重なるため）
      res.died = battleDefeatMut(state, rng, { deathChance: 0 });
    }
    return res;
  }
  // 方針「塔に登る」で1年過ごすときの挑戦（割合 share で回数が減る。端数はたまったら1回）
  function towerYearMut(state, share, rng) {
    if (!(share > 0) || !canClimbTower(state)) return [];
    var t = towerOf(state), out = [];
    t.meter += share * TOWER.runsPerEqYear * timeScale(state);
    var n = Math.floor(t.meter);
    t.meter -= n;
    for (var i = 0; i < n && canClimbTower(state); i++) out.push(climbRunMut(state, rng));
    return out;
  }
  // 子孫に渡す塔の記録（大陸ごとに TOWER.descendantFloorDrop 階下げる。0 以下は記録なし）。先代が登っていなければ null
  function descendantTowerRecord(deadState, continentId) {
    var t = deadState.tower;
    if (!t) return null;
    var all = {}, drop = TOWER.descendantFloorDrop, k;
    for (k in (t.records || {})) all[k] = t.records[k];
    all[t.towerId] = t.highestFloor;
    var rec = {};
    for (k in all) { var f = Math.max(0, (all[k] || 0) - drop); if (f > 0) rec[k] = f; }
    var here = rec[continentId] || 0;
    delete rec[continentId];
    return { towerId: continentId, highestFloor: here, records: rec, runs: 0, losses: 0, meter: 0 };
  }
  // 最上階の称号（12-18 本人「塔ごと＋一番乗り」）。⚠ 名前は仮。
  // 塔ごとの称号は条件達成の称号（だれでも着けばもらえる）。一番乗りは各塔で世界で最初の1人だけ（サーバーが世界に記録する）。
  // ⚠ 称号の仕組み（付けるのは1つ・アカウントに残る）は段階②。今は名前を出すだけ
  function towerTitleName(continentId) { var c = getContinent(continentId); return c ? c.tower + 'の踏破者' : null; }
  function towerFirstTitleName(continentId) { var c = getContinent(continentId); return c ? c.tower + 'の最初の踏破者' : null; }
  // このキャラが着いた塔の称号（今の人生の印から）
  function towerTitlesOf(state) {
    var out = [];
    (state.flags || []).forEach(function (f) {
      var m = /^tower_top:([a-z]+)$/.exec(f);
      if (m && getContinent(m[1])) out.push({ id: 'tower_top:' + m[1], kind: 'condition', towerId: m[1], name: towerTitleName(m[1]) });
    });
    return out;
  }
  // 次の階に勝つ見込み。段階②の戦闘があれば、決まった乱数の種で TOWER_ESTIMATE_FIGHTS 回戦って勝った割合（逃げる線も入る）。
  //   同じキャラ・同じ階なら毎回同じ値（乱数の種は階と大陸から作る。ゲームの乱数は使わない）。なければ今までの仮の式
  var TOWER_ESTIMATE_FIGHTS = 40; // ⚠ 仮
  function towerWinEstimate(state, floor) {
    var C = mod2('combat'), MO = mod2('monsters');
    if (!C || !MO || !state.alive) return fightWinChance(towerPower(state), floorStrength(floor));
    var player = playerCombatant(state, { context: 'tower' }), cid = getContinent(state.continent) ? CONTINENTS.indexOf(getContinent(state.continent)) : 0;
    var r = createRng(9001 + floor * 31 + cid * 7919), w = 0;
    for (var i = 0; i < TOWER_ESTIMATE_FIGHTS; i++) {
      var tm = MO.towerMonster(floor, state.continent, r);
      if (C.resolveBattle(player, tm.combatant, { context: 'tower' }, r).winner === 'attacker') w++;
    }
    return w / TOWER_ESTIMATE_FIGHTS;
  }
  // 画面用
  function towerStatus(state) {
    var c = getContinent(state.continent);
    var t0 = state.tower, hf = t0 ? (t0.towerId === state.continent ? t0.highestFloor : (t0.records[state.continent] || 0)) : 0;
    // 次の階に勝つ見込み（12-18 本人「勝つ見込みを表示」）。最上階まで登ったら null
    var next = hf < TOWER.floors ? hf + 1 : null;
    var win = next ? towerWinEstimate(state, next) : null;
    return { towerId: state.continent, towerName: c ? c.tower : null, highestFloor: hf, floors: TOWER.floors,
      canClimb: canClimbTower(state), blockedBy: towerBlockReason(state),
      reachedTop: hasFlag(state, 'tower_top:' + state.continent), topTitle: towerTitleName(state.continent),
      nextFloor: next, nextDanger: next ? floorDanger(next) : null,
      nextWinChance: win === null ? null : Math.round(win * 100) / 100,
      nextWinPercent: win === null ? null : Math.round(win * 100) };
  }

  /* ===================================================================
   * 段階② バッチ1（2026-12-20 つなぎ込み）：作戦・狩り・主・騎士団の腕試し・装備・店・金庫の帳簿
   * - 戦いは src/combat.js、相手は src/monsters.js、装備は src/equipment.js、銀貨の式と金庫は src/economy.js。
   * - 作戦（state.strategy）：攻め／守り／魔法優先（null = 物理と魔法の強いほうを自動）と逃げる線（体力が何割を切ったら逃げるか）。
   *   作戦を決めていない人・ログアウト中の初期値は「4割で逃げる」（12-20 本人）。ログアウト中は事前に決めた作戦で戦う（本人）。
   * - 負け：塔と主と腕試しは死なない（瀕死）。ほかは今までどおり 5%戦死・95%瀕死。逃げたら瀕死にならず体調が残りの体力まで下がるだけ。
   * - 銀貨は大陸の金庫から（帳簿 state.ledger に書き、サーバーが金庫に反映）。金庫が少ないと減る（worldMods の payoutMult）。
   * =================================================================== */
  var DEFAULT_STRATEGY = { style: null, fleeAt: 0.4 };
  var STRATEGY_STYLES = ['attack', 'defend', 'magic'];
  var HUNT = {
    fightsPerEqYear: 6,        // ⚠ 戦う方針100%で、人間換算1年あたりに戦う回数（monsters-stage2.md の前提。前の仮の「1年に6%負ける」の置きかえ）
    autoWinTarget: 0.9,        // 決F ★：ログアウト中・場所を選ばないときは、勝ちの見込みが9割以上のいちばん深い狩り場
    areaOrder: ['outskirts', 'town', 'road', 'middle', 'deep'],
    bagMax: 30                 // ⚠ 持ち物（身に着けていない装備）の上限。あふれた落とし物はその場で店に売る
  };
  function strategyOf(state) {
    var st = state && state.strategy ? state.strategy : {};
    var style = STRATEGY_STYLES.indexOf(st.style) >= 0 ? st.style : null;
    var fleeAt = typeof st.fleeAt === 'number' && isFinite(st.fleeAt) ? clamp(st.fleeAt, 0, 0.9) : DEFAULT_STRATEGY.fleeAt;
    return { style: style, fleeAt: fleeAt, isDefault: !(state && state.strategy) };
  }
  function validateStrategy(o) {
    var errors = [];
    if (!o || typeof o !== 'object') return { ok: false, errors: ['作戦がありません'] };
    if (o.style !== undefined && o.style !== null && o.style !== 'auto' && STRATEGY_STYLES.indexOf(o.style) < 0) errors.push('作戦は attack・defend・magic・auto のどれか');
    if (o.fleeAt !== undefined && !(typeof o.fleeAt === 'number' && isFinite(o.fleeAt) && o.fleeAt >= 0 && o.fleeAt <= 0.9)) errors.push('逃げる線は0〜0.9');
    return { ok: !errors.length, errors: errors };
  }
  function setStrategy(state, o) {
    var v = validateStrategy(o);
    if (!v.ok) throw new Error('invalid strategy: ' + v.errors.join(' / '));
    var s = cloneState(state), cur = strategyOf(state);
    var style = o.style === undefined ? cur.style : (o.style === 'auto' ? null : o.style);
    var fleeAt = o.fleeAt === undefined ? cur.fleeAt : Math.round(o.fleeAt * 100) / 100;
    s.strategy = { style: style, fleeAt: fleeAt };
    return { state: s };
  }
  // 戦う者（combat.js）を作る。装備の能力アップと触媒の属性も入る。opts.context：'tower'（精霊の眼が効く）/ 'wild' / 'duel'
  function playerCombatant(state, opts) {
    var C = mod2('combat');
    if (!C) return null;
    var EQ = mod2('equipment'), SC = mod2('schools'), st = strategyOf(state);
    // 12-20 本人「塔の中だけ逃げない」：塔では逃げる線を使わず最後まで戦う（塔の負けは死なないため）
    var noFlee = !!(opts && (opts.noFlee || opts.context === 'tower'));
    var o = { strategy: { style: st.style || undefined, fleeAt: noFlee ? 0 : st.fleeAt }, context: opts && opts.context, name: state.name };
    // 段階② バッチ2：流派の技（作戦に入れた技、なければ作戦に合う技を自動で）と属性の技能の段階
    var ci = SC && state.schools ? SC.combatInputs(state, { style: st.style }) : null;
    if (ci) { o.techniques = ci.techniques; o.elementSkill = ci.elementSkill; }
    if (EQ) o = EQ.combatOpts(state, o);
    // 魔法の属性：触媒の属性が先（バッチ1の決11）。触媒がなければ魔の流派の属性
    if (ci && !o.magicElement && ci.magicElement) o.magicElement = ci.magicElement;
    // 進化の固有の力（戦いに効くもの）：強さ+N は全部の能力に+N（精霊の眼と同じ形）、鉄壁は受ける傷を減らす（＝体力を 1/(1−割合) 倍）
    var eb = evolutionBattleBonus(state, opts);
    if (eb.strength) {
      var b = {}; ABILITY_IDS.forEach(function (id) { b[id] = eb.strength; });
      o.equipment = (o.equipment || []).concat([{ name: eb.name, slot: 'power', bonus: b }]);
    }
    // 12-24 「仕掛ける」：雇った人の加勢（狩り・主だけ。全部の能力に+N。期限切れはサーバーが消す）
    if (state.ally && state.ally.bonus > 0 && opts && opts.context === 'wild') {
      var ab = {}; ABILITY_IDS.forEach(function (id) { ab[id] = state.ally.bonus; });
      o.equipment = (o.equipment || []).concat([{ name: state.ally.name, slot: 'power', bonus: ab }]);
    }
    var c = C.fromState(state, o);
    if (eb.damageCut > 0 && eb.damageCut < 1) c.hpMult = (c.hpMult || 1) / (1 - eb.damageCut);
    return c;
  }
  // 戦いの結果をキャラに反映（state を直接書き換える）。戻り値 'won' | 'fled' | 'near_death' | 'died'
  function applyFightMut(state, br, rng, side) {
    side = side || 'attacker';
    var pw = evolutionPower(state);
    if (br.loser !== side) {
      // 段階② バッチ2：吸血鬼「血の渇き」＝勝つと体調が戻る
      if (pw && pw.kind === 'lifeDrain' && state.health < 100) state.health = Math.min(100, state.health + pw.value);
      return 'won';
    }
    if (br.fled && br.fledSide === side) {
      state.health = Math.min(state.health, Math.max(1, Math.round(100 * br.hpLeft[side])));
      return 'fled';
    }
    // 段階② バッチ2：刻渡り「刻戻し」＝一生に決まった回数まで、負けをなかったことにする（⚠ 逃げ帰ったのと同じ扱いで、体調は下がらない）
    if (pw && pw.kind === 'rewind' && (state.rewindsUsed || 0) < pw.value) {
      state.rewindsUsed = (state.rewindsUsed || 0) + 1;
      addLog(state, '「' + pw.name + '」で負けをなかったことにした（この一生で' + state.rewindsUsed + '回目）。');
      return 'fled';
    }
    return battleDefeatMut(state, rng, br.deathPossible ? undefined : { deathChance: 0 }) ? 'died' : 'near_death';
  }
  // 狩りに出られるか（塔と同じ：亡くなった・眠り・瀕死・成人の儀の前は出られない）
  function huntBlockReason(state) { return towerBlockReason(state); }
  function canHunt(state) { return combatReady() && huntBlockReason(state) === null; }
  // 狩り場ごとの勝ちの見込み（逃げないとき・乱数なしの目安）。worldEventId：その大陸の今の出来事（襲来の表を見る）
  // 段階③（12-20 まとまり①、8章4番）：世界情勢の倍率（world-state.js の toEngineMods の形）から、monsters.js に渡す欄を作る。
  //   情勢の欄（unrest・demonInfluence・war・monsterMult）がないとき（段階③なし・world.js の倍率）は今までと同じ { worldEvent } だけ
  function encounterOpts(worldEventId, raw) {
    var o = { worldEvent: worldEventId || null };
    if (raw && typeof raw.monsterMult === 'number' && 'unrest' in raw) {
      o.war = !!raw.war;
      // 戦争の1.2倍は monsters.js が opts.war で掛けるので、world-state の monsterMult からは外す（二重にしない）
      var sm = raw.monsterMult / (raw.war ? 1.2 : 1);
      if (Math.abs(sm - 1) > 1e-9) o.strengthMult = sm;
      if (raw.unrest > 0) o.unrest = raw.unrest;
      if (raw.demonInfluence > 0) o.demonInfluence = raw.demonInfluence;
    }
    return o;
  }
  function huntAreas(state, worldEventId, raw) {
    var MO = mod2('monsters');
    if (!MO || !mod2('combat')) return [];
    var p = playerCombatant(state, { context: 'wild', noFlee: true });
    return HUNT.areaOrder.map(function (id) {
      var a = MO.AREAS.filter(function (x) { return x.id === id; })[0];
      var w = MO.areaWinEstimate(p, id, encounterOpts(worldEventId, raw));
      return { id: id, name: a ? a.name : id, winEstimate: Math.round(w * 100) / 100, winPercent: Math.round(w * 100) };
    });
  }
  function autoHuntArea(state, worldEventId, raw) {
    var list = huntAreas(state, worldEventId, raw), pickA = HUNT.areaOrder[0];
    list.forEach(function (a) { if (a.winEstimate >= HUNT.autoWinTarget) pickA = a.id; });
    return pickA;
  }
  function materialKey(d) {
    if (d.kind === 'bossMaterial') return 'boss_' + d.id;
    return d.rareElement ? 'rare_' + d.rareElement + '_' + d.grade : d.family + '_' + d.grade;
  }
  // 落とし物を受け取る（state を直接書き換える）。銀貨は金庫から（帳簿）。装備は持ち物へ（いっぱいならその場で売る）
  function grantDropsMut(state, foe, br, rng, payoutMult, out) {
    var MO = mod2('monsters'), EQ = mod2('equipment'), ECO = mod2('economy');
    var pm = typeof payoutMult === 'number' && payoutMult >= 0 ? payoutMult : 1;
    MO.rollDrops(foe, rng).forEach(function (d) {
      if (d.kind === 'silver') {
        var amt = d.amount;
        if (d.from === 'treasury' && ECO) amt = amt * ECO.gapMultiplier(br.strengthGap);
        amt = Math.round(amt * pm * 100) / 100;
        if (amt > 0) {
          addMoney(state, amt);
          ledgerAddMut(state, state.continent, 'out', d.from === 'foe' ? 'foeSilver' : (foe.type === 'boss' ? 'boss' : 'monster'), amt);
          out.silver = Math.round((out.silver + amt) * 100) / 100;
        }
      } else if (d.kind === 'material' || d.kind === 'bossMaterial') {
        var key = materialKey(d), CR3 = stage3On(state) ? mod3('crafting') : null;
        if (CR3) {
          // 段階③ まとまり②（8章2番）：素材は crafting.js の形 { stacks: { 'm:beast:2': 数 } }（前の形がまざっていても normalizeInv が読む）
          state.materials = CR3.addMaterials(state.materials, [d]).inv;
          out.materials.push({ key: key, craftKey: CR3.materialKey(d), name: d.name || null, family: d.family || null, grade: d.grade || null, rareElement: d.rareElement || null });
        } else {
          if (!state.materials) state.materials = {};
          state.materials[key] = (state.materials[key] || 0) + 1;
          out.materials.push({ key: key, name: d.name || null, family: d.family || null, grade: d.grade || null, rareElement: d.rareElement || null });
        }
      } else if (d.kind === 'equipment' && EQ) {
        var item = EQ.itemFromDrop(d, rng), eq = EQ.equipmentOf(state);
        if (eq.bag.length >= HUNT.bagMax) {
          var v = Math.round(EQ.sellValue(item) * pm * 100) / 100;
          addMoney(state, v);
          ledgerAddMut(state, state.continent, 'out', 'shopBuyback', v);
          out.items.push({ name: EQ.itemName(item), quality: item.quality, soldFor: v });
        } else {
          var a = EQ.addItem(state, item);
          state.equipment = a.state.equipment;
          out.items.push({ uid: a.item.uid, name: EQ.itemName(a.item), slot: EQ.slotOf(a.item), quality: a.item.quality, element: a.item.element });
        }
      }
    });
  }
  function foeSummary(foe) {
    return { type: foe.type, name: foe.name, danger: typeof foe.danger === 'number' ? foe.danger : null, rank: foe.rank || null,
      faction: foe.faction || null, family: foe.family || null, element: foe.element || null, continent: foe.continent || null };
  }
  // 1回戦う（state を直接書き換える）。opts = { area（なければ自動）, worldEventId, payoutMult }
  function huntOnceMut(state, rng, opts) {
    opts = opts || {};
    var C = mod2('combat'), MO = mod2('monsters');
    if (!C || !MO) throw new Error('combat modules are not loaded');
    var area = opts.area || autoHuntArea(state, opts.worldEventId, opts.worldMods);
    if (HUNT.areaOrder.indexOf(area) < 0) throw new Error('unknown area: ' + area);
    var foe = MO.encounter(state.continent, area, rng, encounterOpts(opts.worldEventId, opts.worldMods));
    var player = playerCombatant(state, { context: 'wild', foeFamily: foe.family }); // 乱数を使わないので、相手を先に決めても順番は同じ
    var br = C.resolveBattle(player, foe.combatant, MO.battleOptsFor(foe), rng);
    var out = { area: area, foe: foeSummary(foe), outcome: null, lines: br.lines, strengthGap: br.strengthGap, silver: 0, materials: [], items: [],
      raid: !!foe.raid };
    var oc = applyFightMut(state, br, rng);
    if (oc === 'won' && br.fled) oc = 'foe_fled'; // 相手が逃げた：何も落とさない
    out.outcome = oc;
    if (oc === 'won') grantDropsMut(state, foe, br, rng, opts.payoutMult, out);
    var c = state.hunt || (state.hunt = { meter: 0, fights: 0, wins: 0, flees: 0, losses: 0 });
    c.fights++;
    if (oc === 'won' || oc === 'foe_fled') c.wins++; else if (oc === 'fled') c.flees++; else c.losses++;
    // 記録（ログ）は大事なときだけ（毎回書くと長くなるため）：装備を手に入れた・逃げ帰った。負けは battleDefeatMut が書く
    if (oc === 'won' && out.items.length) addLog(state, foe.name + 'を倒し、' + out.items.map(function (x) { return x.name; }).join('・') + 'を手に入れた。');
    else if (oc === 'fled') addLog(state, foe.name + 'から逃げ帰った。');
    // 段階③ まとまり③：手配度2以上（と正体が知られた魔王軍）は、野外の出会いのたびに騎士団の兵・賞金稼ぎに追われるかを振る（★捕1）
    if (typeof opts.chaseMs === 'number') stage3ChaseMut(state, opts.chaseMs, out);
    return out;
  }
  // NPC（騎士団の兵・賞金稼ぎ）に追われる（bounty-hunt.js の rollNpcHunt・resolveHunt）。乱数は sideRng（本筋の乱数を使わない）。
  //   state を直接書き換える。out.chase に結果。眠っている人は狙われない（⚠7）＝サーバーは眠りに入った年の分を渡さない
  function stage3ChaseMut(state, ms, out) {
    if (!stage3On(state) || !state.alive || state.nearDeath || !state.factions || !state.factions.bounty) return;
    var F = mod3('factions'), BH = mod3('bountyHunt');
    if (!F || !BH) return;
    if (F.wantedInfo(state.factions, ms).level < F.config().knightChaseWanted && !F.isExposed(state.factions, ms)) return;
    var n = (state.hunt && state.hunt.fights) || 0, rng = sideRng(state, 'chase:' + n);
    var me = { charId: 'self', alive: true, sleeping: false, continent: state.continent, state: state, factions: state.factions,
      settings: duelStateOf(state).settings, name: state.name };
    var h = BH.rollNpcHunt(me, ms, rng);
    if (!h) return;
    var r = BH.resolveHunt({ hunter: h, target: me, nowMs: ms }, rng);
    if (!r.ok) return;
    var ns = r.states.target;
    ns.factions = r.factions.target;
    Object.keys(state).forEach(function (k) { if (!(k in ns)) delete state[k]; });
    Object.keys(ns).forEach(function (k) { state[k] = ns[k]; });
    var hn = h.kind === 'knight_npc' ? '騎士団の兵' : '賞金稼ぎ';
    out.chase = { kind: h.kind, rank: h.rank, outcome: r.outcome, bounty: r.bounty, captured: r.captured, certainDeath: r.certainDeath,
      died: r.targetDied, item: r.item && r.item.item ? { name: (mod2('equipment') ? mod2('equipment').itemName(r.item.item) : null), vanished: true } : null, lines: r.lines };
    addLog(state, hn + 'に追われた。' + (r.outcome === 'caught' ? (r.captured ? '捕まり、懸賞金が消えた。' : '倒され、懸賞金が消えた。') : (r.outcome === 'escaped' ? '逃げ切った。' : '追っ手を退けた。')));
  }
  // 方針で1年過ごすときの戦い（戦う方針の割合 share で回数が決まる。端数はたまったら1回）。worldModsRaw は eventId・payoutMult を見る
  function huntYearMut(state, share, rng, worldModsRaw, sink, chaseMs) {
    if (!(share > 0) || !state.alive) return [];
    var c = state.hunt || (state.hunt = { meter: 0, fights: 0, wins: 0, flees: 0, losses: 0 });
    c.meter += share * HUNT.fightsPerEqYear * timeScale(state);
    var n = Math.floor(c.meter), out = [];
    c.meter -= n;
    for (var i = 0; i < n && canHunt(state); i++) {
      var ho = { worldEventId: worldModsRaw && worldModsRaw.eventId, payoutMult: worldModsRaw && worldModsRaw.payoutMult, worldMods: worldModsRaw };
      if (typeof chaseMs === 'number') ho.chaseMs = chaseMs;
      var r = huntOnceMut(state, rng, ho);
      out.push(r);
      if (sink) r.items.forEach(function (it) { if (it.uid) sink.push(eventRecord(state, 'loot', it.name + 'を手に入れた。', { quality: it.quality })); });
      if (sink && r.chase) sink.push(eventRecord(state, 'hunted', (r.chase.kind === 'knight_npc' ? '騎士団の兵' : '賞金稼ぎ') + 'に追われた（' +
        ({ caught: r.chase.captured ? '捕まった' : '倒された', escaped: '逃げ切った', hunter_lost: '退けた' })[r.chase.outcome] + '）。', r.chase));
    }
    return out;
  }
  // 行動力1つで「狩り場で戦う」以外の戦う依頼をしたときの戦い（1回 = 1年の actionGrowthRatio 倍の時間）
  function huntActionMeterMut(state, rng, worldModsRaw) {
    var c = state.hunt || (state.hunt = { meter: 0, fights: 0, wins: 0, flees: 0, losses: 0 });
    c.meter += HUNT.fightsPerEqYear * timeScale(state) * PLAY_TUNING.actionGrowthRatio;
    var res = [];
    while (c.meter >= 1 && canHunt(state)) {
      c.meter -= 1;
      res.push(huntOnceMut(state, rng, { worldEventId: worldModsRaw && worldModsRaw.eventId, payoutMult: worldModsRaw && worldModsRaw.payoutMult, worldMods: worldModsRaw.worldMods,
        chaseMs: worldModsRaw.chaseMs }));
    }
    if (c.meter >= 1) c.meter = 0.999; // 出られない間はためすぎない
    return res;
  }
  // 行動力を1つ使う戦い（主・騎士団の腕試し）の共通の入口
  function spendOnePointFor(state, nowMs) {
    if (!state.alive) throw new Error('character is dead');
    var ap = actionPointsAt(state.actionPoints, nowMs);
    if (ap.points < 1) throw new Error('no action points (next at ' + ap.nextRecoveryMs + ')');
    var s = cloneState(state);
    usePointMut(s, ap);
    return s;
  }
  /*
   * 大陸の主に挑む（行動力1つ）。主がいるかどうか（全員で1つ）はサーバーが monsters.js の bossStatus で確かめ、
   *   勝ったら defeatBoss で世界に記録する（ここでは見ない）。負けても戦死しない（決H ★、瀕死で戻る）
   * opts = { payoutMult }。戻り値 { state, result: { boss, outcome, defeated, lines, silver, materials, items }, actionPoints }
   */
  function challengeBoss(state, nowMs, rng, opts) {
    opts = opts || {};
    if (!combatReady()) throw new Error('combat modules are not loaded');
    var why = huntBlockReason(state);
    if (why) throw new Error('cannot fight: ' + why);
    var C = mod2('combat'), MO = mod2('monsters');
    var s = spendOnePointFor(state, nowMs);
    var foe = MO.bossFoe(s.continent);
    var br = C.resolveBattle(playerCombatant(s, { context: 'wild', foeFamily: foe.family }), foe.combatant, MO.battleOptsFor(foe), rng);
    var out = { boss: foeSummary(foe), outcome: null, defeated: false, lines: br.lines, silver: 0, materials: [], items: [] };
    var oc = applyFightMut(s, br, rng);
    out.outcome = oc;
    if (oc === 'won') {
      out.defeated = true;
      grantDropsMut(s, foe, br, rng, opts.payoutMult, out);
      addLog(s, getContinent(s.continent).name + 'の主「' + foe.name + '」を倒した。');
    } else if (oc === 'fled') addLog(s, getContinent(s.continent).name + 'の主「' + foe.name + '」から逃げ帰った。');
    return { state: s, result: out, actionPoints: actionPointsAt(s.actionPoints, nowMs) };
  }
  // 騎士団への腕試し（自分から申し込む。決J ★：決闘と同じで死なない・落とし物なし。行動力1つ）。rank 1〜10
  function sparKnight(state, rank, nowMs, rng) {
    if (!combatReady()) throw new Error('combat modules are not loaded');
    var r = Math.round(Number(rank));
    if (!(r >= 1 && r <= 10)) throw new Error('rank must be 1-10');
    var why = huntBlockReason(state);
    if (why) throw new Error('cannot fight: ' + why);
    var C = mod2('combat'), MO = mod2('monsters');
    var s = spendOnePointFor(state, nowMs);
    var foe = MO.knightSparring(r);
    var br = C.resolveBattle(playerCombatant(s, { context: 'duel' }), foe.combatant, { context: 'duel' }, rng);
    var oc = applyFightMut(s, br, rng);
    addLog(s, '騎士団の' + foe.name + 'に腕試しを申し込み、' + (oc === 'won' ? '勝った。' : (oc === 'fled' ? '途中で降参した。' : '敗れた。')));
    return { state: s, result: { foe: foeSummary(foe), outcome: oc, lines: br.lines }, actionPoints: actionPointsAt(s.actionPoints, nowMs) };
  }

  /* ---- 段階② バッチ3（12-20）：決闘（src/duel.js）----
   * 決闘の設定・守られている時間・今日挑んだ回数・勝ち負けの数は、キャラの state.duel に置く（次の人生にも引き継ぐ。carryPlayState）。
   *   state.duel = { settings: { strategy: { style, fleeAt } か null（null = ふだんの作戦で戦う）, itemStake: 'accept'|'decline' },
   *                  protectedUntilMs（決闘に負けて、この時刻まで挑まれない）, day（日本時間の日付）, count（その日に挑んだ回数）,
   *                  wins, losses, lastAtMs }
   * 決闘は死なない・体調が下がるだけ（下限20）。挑むと行動力を1つ使う（⚠ 解釈：狩り・主・腕試しと同じ）。
   * アイテムを賭ける設定は「受ける・受けない」の2つだけ（決6 ★。ほかの人には見せない。「そのつど聞く」は使わない） */
  var DUEL_ITEM_STAKES = ['accept', 'decline'];
  function needDuel() {
    var D = mod2('duel');
    if (!D || !combatReady()) throw new Error('duel module is not loaded');
    return D;
  }
  function duelStateOf(state) {
    var d = state && state.duel && typeof state.duel === 'object' ? state.duel : {};
    var set = d.settings && typeof d.settings === 'object' ? d.settings : {};
    var st = set.strategy && typeof set.strategy === 'object' ? set.strategy : null;
    var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : null; };
    return {
      settings: {
        strategy: st ? { style: STRATEGY_STYLES.indexOf(st.style) >= 0 ? st.style : null,
          fleeAt: num(st.fleeAt) === null ? DEFAULT_STRATEGY.fleeAt : clamp(st.fleeAt, 0, 0.9) } : null,
        itemStake: set.itemStake === 'accept' ? 'accept' : 'decline'
      },
      protectedUntilMs: num(d.protectedUntilMs), day: typeof d.day === 'string' ? d.day : null,
      count: num(d.count) > 0 ? Math.floor(d.count) : 0, wins: num(d.wins) > 0 ? Math.floor(d.wins) : 0,
      losses: num(d.losses) > 0 ? Math.floor(d.losses) : 0, lastAtMs: num(d.lastAtMs)
    };
  }
  // 決闘で使う作戦（決闘の設定に作戦があればそれ、なければふだんの作戦 set_strategy）
  function duelStrategyOf(state) {
    var d = duelStateOf(state);
    if (d.settings.strategy) return { style: d.settings.strategy.style, fleeAt: d.settings.strategy.fleeAt, own: true };
    var g = strategyOf(state);
    return { style: g.style, fleeAt: g.fleeAt, own: false };
  }
  // 決闘の設定を変える。o = { style?（attack・defend・magic・auto）, fleeAt?（0〜0.9）, itemStake?（accept・decline）, useMainStrategy?（true = ふだんの作戦で戦う） }
  function validateDuelSettings(o) {
    var errors = [];
    if (!o || typeof o !== 'object') return { ok: false, errors: ['設定がありません'] };
    if (o.style !== undefined && o.style !== null && o.style !== 'auto' && STRATEGY_STYLES.indexOf(o.style) < 0) errors.push('作戦は attack・defend・magic・auto のどれか');
    if (o.fleeAt !== undefined && !(typeof o.fleeAt === 'number' && isFinite(o.fleeAt) && o.fleeAt >= 0 && o.fleeAt <= 0.9)) errors.push('逃げる線は0〜0.9');
    if (o.itemStake !== undefined && DUEL_ITEM_STAKES.indexOf(o.itemStake) < 0) errors.push('アイテムを賭ける条件は accept・decline のどちらか');
    return { ok: !errors.length, errors: errors };
  }
  function setDuelSettings(state, o) {
    var v = validateDuelSettings(o);
    if (!v.ok) throw new Error('invalid duel settings: ' + v.errors.join(' / '));
    var s = cloneState(state), d = duelStateOf(state);
    if (o.useMainStrategy === true) d.settings.strategy = null;
    else if (o.style !== undefined || o.fleeAt !== undefined) {
      var cur = duelStrategyOf(state);
      d.settings.strategy = { style: o.style === undefined ? cur.style : (o.style === 'auto' || o.style === null ? null : o.style),
        fleeAt: o.fleeAt === undefined ? cur.fleeAt : Math.round(o.fleeAt * 100) / 100 };
    }
    if (o.itemStake !== undefined) d.settings.itemStake = o.itemStake;
    s.duel = d;
    return { state: s };
  }
  // 画面に見せる決闘の様子（守られている残り・今日あと何回・設定）
  function duelStatus(state, nowMs) {
    var D = mod2('duel'), d = duelStateOf(state);
    var limit = D && typeof D.DUEL.dailyLimit === 'number' ? D.DUEL.dailyLimit : null;
    var today = D ? D.jstDay(nowMs) : null, used = d.day === today ? d.count : 0;
    var left = typeof d.protectedUntilMs === 'number' ? Math.max(0, d.protectedUntilMs - nowMs) : 0;
    var strat = duelStrategyOf(state);
    return { available: !!(D && combatReady()), settings: { strategy: { style: strat.style, fleeAt: strat.fleeAt }, ownStrategy: strat.own, itemStake: d.settings.itemStake },
      protectedUntilMs: left > 0 ? d.protectedUntilMs : null, protectedMsLeft: left, today: used, dailyLimit: limit,
      todayLeft: limit === null ? null : Math.max(0, limit - used), wins: d.wins, losses: d.losses, lastAtMs: d.lastAtMs };
  }
  // 決闘の戦う者（決闘の作戦で。strategyOverride は「今回だけの作戦」）
  function duelCombatant(state, strategyOverride) {
    var st = duelStrategyOf(state);
    if (strategyOverride && typeof strategyOverride === 'object') {
      if (strategyOverride.style !== undefined) st.style = strategyOverride.style === 'auto' ? null : strategyOverride.style;
      if (typeof strategyOverride.fleeAt === 'number') st.fleeAt = clamp(strategyOverride.fleeAt, 0, 0.9);
    }
    var tmp = {};
    Object.keys(state).forEach(function (k) { tmp[k] = state[k]; }); // 浅い写し（作戦だけ差し替える。中身は変えない）
    tmp.strategy = { style: st.style, fleeAt: st.fleeAt };
    return demonPvpScale(state, playerCombatant(tmp, { context: 'duel' }));
  }
  // 段階③ まとまり③：魔王軍の人は、プレイヤーとの戦い（決闘）で能力が上がる（factions.js の demonPvpBuff。★襲9）
  function demonPvpScale(state, c) {
    if (!stage3On(state) || !isFactionMember(state, 'demon')) return c;
    var F = mod3('factions'), m = F ? 1 + F.perks(state.factions).demonPvpBuff : 1;
    if (!(m > 1) || !c || !c.abilities) return c;
    Object.keys(c.abilities).forEach(function (id) { c.abilities[id] = Math.round(c.abilities[id] * m * 10) / 10; });
    return c;
  }
  // 挑む前の勝つ見込み（塔の「勝つ見込みの表示」と同じ考え）と、アイテムを賭けられるか（見込み7割まで：決4 ★）
  function duelWinEstimate(challengerState, targetState, strategyOverride) {
    var D = needDuel();
    var chance = D.winChance(duelCombatant(challengerState, strategyOverride), duelCombatant(targetState));
    return { winChance: chance, itemStakeAllowed: D.itemStakeAllowed(chance) };
  }
  /*
   * 決闘を1回（挑む人の行動力を1つ使う）。挑めるかどうか（相手・大陸・守られている・1日の回数）はサーバーが duel.js の checkChallenge で先に確かめる。
   * opts = { nowMs, itemStake（両方が同意したときだけ true）, strategy（挑む人の今回だけの作戦）, challengerCharId, targetCharId }
   * 戻り値 { challenger, target（どちらも写し）, result: { winner, won, winChance, silver, item, itemStake, loserOutcome, protectedUntilMs, lines, record }, actionPoints }
   */
  function fightDuel(challengerState, targetState, opts, rng) {
    var D = needDuel();
    opts = opts || {};
    var nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : 0;
    var why = huntBlockReason(challengerState);
    if (why) throw new Error('cannot fight: ' + why);
    if (!targetState || !targetState.alive) throw new Error('target cannot fight: dead');
    var whyT = huntBlockReason(targetState);
    if (whyT) throw new Error('target cannot fight: ' + whyT);
    var s = spendOnePointFor(challengerState, nowMs);
    var res = D.resolveDuel({
      challenger: { state: s, charId: opts.challengerCharId, combatant: duelCombatant(s, opts.strategy) },
      target: { state: targetState, charId: opts.targetCharId, combatant: duelCombatant(targetState) },
      itemStake: !!opts.itemStake, nowMs: nowMs
    }, rng);
    var a = res.states.challenger, b = res.states.target;
    var win = res.winner === 'challenger' ? a : b;
    // 進化の「血の渇き」：勝つと体調が戻る（ほかの戦いと同じ）
    var pw = evolutionPower(win);
    if (pw && pw.kind === 'lifeDrain' && win.health < 100) win.health = Math.min(100, win.health + pw.value);
    if (res.silver > 0 && (win.money || 0) > (win.peakMoney || 0)) win.peakMoney = win.money;
    var day = D.jstDay(nowMs), da = duelStateOf(a), db = duelStateOf(b);
    da.count = (da.day === day ? da.count : 0) + 1; da.day = day;
    if (D.DUEL.challengeDropsProtection) da.protectedUntilMs = null; // 決11 ★：自分から挑むと守りが外れる
    if (res.loser === 'challenger') { da.protectedUntilMs = res.protectedUntilMs; da.losses++; db.wins++; }
    else { db.protectedUntilMs = res.protectedUntilMs; da.wins++; db.losses++; }
    da.lastAtMs = nowMs; db.lastAtMs = nowMs;
    a.duel = da; b.duel = db;
    var tail = res.silver > 0 ? '（銀貨' + res.silver + (res.item ? '・' + res.record.itemName : '') + '）' : (res.item ? '（' + res.record.itemName + '）' : '');
    addLog(a, (b.name || '相手') + 'に決闘を挑み、' + (res.winner === 'challenger' ? '勝った' + tail.replace('（', '（手に入れた：') : '敗れた' + tail.replace('（', '（取られた：')) + '。');
    addLog(b, (a.name || '相手') + 'に決闘を挑まれ、' + (res.winner === 'target' ? '勝った' + tail.replace('（', '（手に入れた：') : '敗れた' + tail.replace('（', '（取られた：')) + '。');
    return { challenger: a, target: b, result: { winner: res.winner, won: res.winner === 'challenger', winChance: res.winChance, silver: res.silver,
      item: res.item, itemStake: res.itemStake, loserOutcome: res.loserOutcome, protectedUntilMs: res.protectedUntilMs, lines: res.lines,
      rounds: res.battle.rounds, fled: !!res.battle.fled, record: res.record }, actionPoints: actionPointsAt(s.actionPoints, nowMs) };
  }

  /* ---- 装備と店（src/equipment.js）。払った銀貨は帳簿へ（全部金庫に戻る。12-20 ⚠F で8割から変更）、売った銀貨は金庫から ---- */
  function needEquipment() { var EQ = mod2('equipment'); if (!EQ) throw new Error('equipment module is not loaded'); return EQ; }
  function equipItem(state, uid) { return { state: needEquipment().equip(state, uid) }; }
  function unequipItem(state, slot) { return { state: needEquipment().unequip(state, slot) }; }
  // offerId：equipment.js の shopStock の offerId（'sword:3' / 'staff:2:fire'）。今住んでいる大陸の店で買う
  function buyEquipment(state, offerId, opts) {
    var EQ = needEquipment();
    if (!state.alive) throw new Error('character is dead');
    if (EQ.equipmentOf(state).bag.length >= HUNT.bagMax && !(opts && opts.equip)) throw new Error('bag is full');
    // 段階③（12-20 まとまり①）：opts.priceMult（大陸ごとの物価。prices.js）。1 か省略なら今までどおり
    var pmul = opts && typeof opts.priceMult === 'number' && isFinite(opts.priceMult) && opts.priceMult > 0 && opts.priceMult !== 1 ? opts.priceMult : null, extra = 0;
    if (pmul) {
      var offer = EQ.shopStock(state.continent).filter(function (o) { return o.offerId === offerId; })[0];
      if (offer) { extra = Math.max(1 * SILVER_SCALE, Math.ceil(offer.price * pmul)) - offer.price; if (state.money < offer.price + extra) throw new Error('not enough silver'); }
    }
    var r = EQ.buyFromShop(state, state.continent, offerId, { equip: !!(opts && opts.equip) });
    if (extra) { r.state.money = Math.round((r.state.money - extra) * 100) / 100; r.cost += extra; }
    ledgerAddMut(r.state, r.state.continent, 'in', 'shop', r.cost);
    addLog(r.state, EQ.itemName(r.item) + 'を買った（銀貨' + r.cost + '）。');
    return { state: r.state, item: r.item, cost: r.cost };
  }
  // 店に売る。opts.payoutMult：金庫が少ないときの倍率
  function sellEquipment(state, uid, opts) {
    var EQ = needEquipment();
    if (!state.alive) throw new Error('character is dead');
    var f = EQ.findItem(state, uid);
    if (!f) throw new Error('no such item: ' + uid);
    var pm = opts && typeof opts.payoutMult === 'number' && opts.payoutMult >= 0 ? Math.min(1, opts.payoutMult) : 1;
    var v = Math.floor(EQ.sellValue(f.item) * pm);
    var r = EQ.sellItem(state, uid, { value: v });
    ledgerAddMut(r.state, r.state.continent, 'out', 'shopBuyback', v);
    addLog(r.state, EQ.itemName(r.item) + 'を売った（銀貨' + v + '）。');
    return { state: r.state, item: r.item, value: v };
  }
  // 画面用：装備・素材・作戦のまとめ
  function gearStatus(state) {
    var EQ = mod2('equipment'), st = strategyOf(state);
    var out = { strategy: { style: st.style, fleeAt: st.fleeAt, isDefault: st.isDefault }, materials: state.materials || {}, equipment: null, bagMax: HUNT.bagMax };
    // 段階③ まとまり②：素材は crafting.js の形で持つ。画面の切り替えの間は、前の名前（beast_2 など）の materials と、新しい名前の materialStacks の両方を返す
    var CR3 = stage3On(state) ? mod3('crafting') : null;
    if (CR3) { out.materials = CR3.toEngineMaterials(state.materials).materials; out.materialStacks = CR3.normalizeInv(state.materials).stacks; }
    if (EQ) {
      var e = EQ.equipmentOf(state), worn = {};
      EQ.SLOT_IDS.forEach(function (sl) { worn[sl] = e.worn[sl] ? EQ.describe(e.worn[sl], state) : null; });
      out.equipment = { worn: worn, bag: e.bag.map(function (it) { return EQ.describe(it, state); }) };
    }
    var c = state.hunt;
    out.hunt = c ? { fights: c.fights, wins: c.wins, flees: c.flees, losses: c.losses } : { fights: 0, wins: 0, flees: 0, losses: 0 };
    return out;
  }

  /* ===================================================================
   * 時間（現実1日 = ゲーム3年、1年 = 現実8時間、日本時間に合わせる。2026-12-17 決定）
   * エンジンは時計を読まない。時刻はミリ秒（Date.now() など）を呼ぶ側が渡す。
   * 年の切れ目は日本時間の 0時・8時・16時。
   * =================================================================== */
  var REAL_MS_PER_GAME_YEAR = 8 * 3600 * 1000;
  var JST_OFFSET_MS = 9 * 3600 * 1000;
  function gameYearIndex(ms) { return Math.floor((ms + JST_OFFSET_MS) / REAL_MS_PER_GAME_YEAR); }
  // msA から msB までに越えた年の切れ目の数（= 進めるゲーム年数）。msB < msA なら負の数。
  function gameYearsBetween(msA, msB) { return gameYearIndex(msB) - gameYearIndex(msA); }
  // その年の何割が過ぎたか（0〜1）。画面で日付を割合で進める用。
  function gameYearProgress(ms) {
    var r = (ms + JST_OFFSET_MS) % REAL_MS_PER_GAME_YEAR;
    if (r < 0) r += REAL_MS_PER_GAME_YEAR;
    return r / REAL_MS_PER_GAME_YEAR;
  }

  /* ===================================================================
   * ログアウト中（2026-12-17 決定）：ログアウト前に選んだ方針（修行・仕事・交流・休養の配分）を続ける。
   * 伸びは自分で遊ぶときより控えめ（OFFLINE_GROWTH_MULT、⚠ 仮の値。シミュレーションで決める）。
   * 控えめにするのは毎年の伸び（修行などの成長）だけ。イベントは自動で選ばれる。
   * サーバー（Deno の Edge Function）でも動くように、Node 専用の機能は使わない。入力の state は変えない。
   * =================================================================== */
  var OFFLINE_GROWTH_MULT = 0.7; // 決定（2026-12-18 本人）：通常の7割。⚠ シミュレーションで確認中
  // policy：{ train, work, social, rest }（省略すると毎年 autoChoice）。opts：{ spouseQuality, growthMult }
  function advanceOffline(state, years, policy, rng, opts) {
    var s = cloneState(state);
    var start = s.log.length, run = 0;
    var n = Math.max(0, Math.floor(years || 0));
    var yopts = {
      growthMult: opts && typeof opts.growthMult === 'number' ? opts.growthMult : OFFLINE_GROWTH_MULT,
      spouseQuality: opts && opts.spouseQuality
    };
    if (s.alive && s.pendingEvent && n > 0) {
      // 遊んでいる途中で止まっていた選択肢は自動で選ぶ（その年はすでに進んでいるので年数には数えない）
      resolveEventMut(s, s.pendingEvent.id, autoOptionIndex(s, rng), rng);
    }
    while (s.alive && run < n) {
      var choice = policy ? normalizeChoice(policy) : autoChoice(s, rng);
      var pe = advanceYearMut(s, choice, rng, yopts);
      if (pe) resolveEventMut(s, pe.id, autoOptionIndex(s, rng), rng);
      run++;
    }
    return { state: s, log: s.log.slice(start), yearsAdvanced: run, died: !s.alive };
  }

  /* ===================================================================
   * 方針・ログアウト中・ログイン中（2026-12-18 決定）
   * - 方針：志ごとの細かい方針から2つまで選び、割合（合計100）を決める。成人の儀の前や誰でも使える「共通」の方針もある。
   * - ログアウト中：伸びは通常の OFFLINE_GROWTH_MULT 倍。ほかは全部いつもどおり（戦う方針のときだけ戦いで敗れることがある）。
   *   亡くなったら事前の設定（state.afterDeath）で子孫か転生へ自動で進み、残りの年も続ける。戻ったら報告を返す。
   * - ログイン中：選択肢のあるイベントは保留の一覧へ。ゲーム1年（現実8時間）選ばなければ自動で選ぶ。
   *   行動力：現実10分で1回復（1年で48）、上限72（現実12時間分）。1つ使うと、その場で修行か依頼を1回する。
   * エンジンは時計を読まない。時刻（ミリ秒）は呼ぶ側が渡す。
   * =================================================================== */
  // alloc：修行・仕事・交流・休養の配分（'auto' = 年齢に合わせたおまかせ = autoChoice）
  // focus：その方針で伸びやすい能力。combat：戦いがある方針（このときだけ戦闘での敗北が起こる）
  // action：行動力で使えるか（'train' 修行 / 'request' 依頼 / 'tower' 塔の挑戦 / null 使えない）。path：null = 共通（誰でも・成人の儀の前でも）
  // ⚠ 名前・配分・得意能力・戦闘の有無はすべて仮（本人の確認待ち）
  var OFFLINE_POLICIES = [
    // 共通
    { id: 'daily_life', path: null, name: 'ふだんの暮らし（おまかせ）', alloc: 'auto', focus: [], combat: false, action: null },
    { id: 'rest', path: null, name: '休養', alloc: { train: 0, work: 1, social: 3, rest: 6 }, focus: [], combat: false, action: null },
    { id: 'basic_training', path: null, name: '基礎鍛錬', alloc: { train: 6, work: 1, social: 2, rest: 1 }, focus: [], combat: false, action: 'train' },
    { id: 'town_errands', path: null, name: '町の手伝い', alloc: { train: 1, work: 6, social: 2, rest: 1 }, focus: [], combat: false, action: 'request' },
    // 塔の迷宮（工程6）：action 'tower' = 行動力1回で1回挑戦。戦いは塔の中だけ（一般の戦いの判定はしない）。
    // ⚠ 配分は仮：迷宮の素材・報酬で稼ぐので「仕事」を多めに（仕事が少ないとランクが大きく下がるのを sim/tower.js で確かめた）
    { id: 'climb_tower', path: null, name: '塔に登る', alloc: { train: 3, work: 5, social: 1, rest: 1 }, focus: [], combat: true, action: 'tower' },
    // 段階② バッチ1（12-20）：狩り場で戦う。行動力1回で1回戦う（場所は選べる。選ばなければ勝ちの見込みが9割以上のいちばん深い所）。
    //   方針にすると、ログアウト中も事前の作戦で戦う（100%で人間換算1年に6回）。稼ぎは魔物の銀貨（金庫から）と落とし物。⚠ 名前・配分は仮
    { id: 'hunt', path: null, name: '狩り場で戦う', alloc: { train: 3, work: 5, social: 1, rest: 1 }, focus: [], combat: true, action: 'hunt' },
    // 武の道
    { id: 'sword_training', path: 'martial', name: '剣の修行', alloc: { train: 7, work: 1, social: 1, rest: 1 }, focus: ['str', 'agi'], combat: false, action: 'train' },
    { id: 'town_guard', path: 'martial', name: '町の警護', alloc: { train: 2, work: 6, social: 1, rest: 1 }, focus: ['end', 'sen'], combat: false, action: 'request' },
    { id: 'mercenary', path: 'martial', name: '傭兵仕事', alloc: { train: 2, work: 6, social: 1, rest: 1 }, focus: ['str', 'end'], combat: true, action: 'request' },
    { id: 'monster_hunt', path: 'martial', name: '魔物狩り', alloc: { train: 4, work: 5, social: 0, rest: 1 }, focus: ['agi', 'vit'], combat: true, action: 'request' },
    // 学びの道
    { id: 'library_study', path: 'scholar', name: '書庫での研究', alloc: { train: 7, work: 1, social: 1, rest: 1 }, focus: ['int', 'wil'], combat: false, action: 'train' },
    { id: 'tutoring', path: 'scholar', name: '家庭教師', alloc: { train: 2, work: 6, social: 2, rest: 0 }, focus: ['int', 'cha'], combat: false, action: 'request' },
    { id: 'ruin_survey', path: 'scholar', name: '遺跡の調査', alloc: { train: 4, work: 5, social: 0, rest: 1 }, focus: ['int', 'sen'], combat: true, action: 'request' },
    // 商いの道
    { id: 'market_study', path: 'trade', name: '帳簿と相場の勉強', alloc: { train: 6, work: 2, social: 1, rest: 1 }, focus: ['int', 'cha'], combat: false, action: 'train' },
    { id: 'peddling', path: 'trade', name: '行商', alloc: { train: 1, work: 6, social: 3, rest: 0 }, focus: ['cha', 'luk'], combat: false, action: 'request' },
    { id: 'caravan', path: 'trade', name: '隊商を率いる旅', alloc: { train: 2, work: 6, social: 1, rest: 1 }, focus: ['cha', 'end'], combat: true, action: 'request' },
    // 秘術の道
    { id: 'meditation', path: 'mystic', name: '魔力の瞑想', alloc: { train: 7, work: 0, social: 1, rest: 2 }, focus: ['mag', 'ctl'], combat: false, action: 'train' },
    { id: 'charm_making', path: 'mystic', name: 'まじない札づくり', alloc: { train: 2, work: 6, social: 1, rest: 1 }, focus: ['ctl', 'int'], combat: false, action: 'request' },
    { id: 'monster_subjugation', path: 'mystic', name: '魔物討伐の依頼', alloc: { train: 3, work: 6, social: 0, rest: 1 }, focus: ['mag', 'sen'], combat: true, action: 'request' },
    // 祈りの道
    { id: 'prayer', path: 'faith', name: '祈りの修行', alloc: { train: 7, work: 0, social: 2, rest: 1 }, focus: ['fai', 'wil'], combat: false, action: 'train' },
    { id: 'healing', path: 'faith', name: '施療院の手伝い', alloc: { train: 2, work: 5, social: 2, rest: 1 }, focus: ['fai', 'sen'], combat: false, action: 'request' },
    { id: 'temple_guard', path: 'faith', name: '神殿の護衛', alloc: { train: 3, work: 5, social: 1, rest: 1 }, focus: ['fai', 'end'], combat: true, action: 'request' },
    // 自由に生きる
    { id: 'wandering', path: 'free', name: '気ままな旅', alloc: { train: 4, work: 2, social: 3, rest: 1 }, focus: ['luk', 'agi'], combat: false, action: 'train' },
    { id: 'odd_jobs', path: 'free', name: '何でも屋', alloc: { train: 1, work: 6, social: 2, rest: 1 }, focus: ['cha', 'luk'], combat: false, action: 'request' },
    { id: 'adventurer', path: 'free', name: '冒険者の依頼', alloc: { train: 3, work: 5, social: 1, rest: 1 }, focus: ['agi', 'sen'], combat: true, action: 'request' }
  ];
  var POLICY_BY_ID = {};
  /* ===================================================================
   * 依頼と修行の段（2026-12-24 本人の決定。計画 proposals/rank-quests/plan-rank-quests.md）
   * - 階級（playerRank＝一番高い技能の段階）2つごとに、修行1つ・依頼1つが増える（段1〜5。段1は今までの修行・依頼そのまま＝いつも成功）。前の段も残る
   * - 自分の段の1つ上まで選べる。成功の見込みは関係する能力で決まる。失敗は見返りが減るだけ（けがなし）
   * - いちばん上の依頼は約10倍。長寿の種族も、自分でこなす依頼の銀貨は人間と同じ。上の修行は大きく伸び、失敗は伸びが半分
   * - 留守の方針でも使える。増える分は3割だけ
   * 数字の表は RANK_QUESTS だけ。on を false にすると前の決まりに戻る。画面は status.quests と questInfo を並べるだけでよい
   * =================================================================== */
  var RANK_QUESTS = {
    on: true,
    stagesPerTier: 2, tiers: 5, reach: 1,      // reach：自分の段のいくつ上まで選べるか
    need: [10, 30, 52, 70, 88],                // ★段の難しさの目安（関係する能力の技能の値。今の物差し）
    chanceBase: 0.7, chanceSlope: 60, abovePenalty: 0.2, chanceMin: 0.1, chanceMax: 0.95, // ★
    greatShare: 0.1, greatMult: 1.5,           // ★成功の1割は大成功で1.5倍
    silver: [1, 1.5, 2.6, 5, 10], failSilver: 0.25, // ★段ごとの銀貨の倍率・失敗の銀貨
    growth: [1, 1.3, 1.6, 2, 2.5], failGrowth: 0.5,   // ★段ごとの伸びの倍率・失敗の伸び（本人「失敗は半分」）
    offlineShare: 0.3,                         // 留守：増える分の3割（本人）
    equalRequestPay: true                      // 自分でこなす依頼の銀貨に寿命の係数をかけない（本人「依頼だけそろえる」）
  };
  // ★名前は仮。base：段1（配分と得意な能力はこれと同じ）。names：段2〜5
  var QUEST_LINES = [
    { path: null, kind: 'train', base: 'basic_training', names: ['走り込みと素振り', '重荷の鍛錬', '山ごもり', '極限の荒行'] },
    { path: null, kind: 'request', base: 'town_errands', names: ['村の困りごと', '街道の整備', '災害の救援', '国の大事業'] },
    { path: 'martial', kind: 'train', base: 'sword_training', names: ['真剣の立ち合い', '百人組手', '滝と岩の荒行', '無想の剣'] },
    { path: 'martial', kind: 'request', base: 'town_guard', names: ['用心棒', '隊商の護衛隊長', '砦の守備隊長', '王の盾'] },
    { path: 'scholar', kind: 'train', base: 'library_study', names: ['古文書の読み解き', '星図の研究', '禁書庫の研究', '世界の理の研究'] },
    { path: 'scholar', kind: 'request', base: 'tutoring', names: ['代筆と翻訳', '学び舎の講師', '領主の相談役', '王国史の編さん'] },
    { path: 'trade', kind: 'train', base: 'market_study', names: ['値切りの修行', '諸国の相場めぐり', '大商人への弟子入り', '市場を読む極意'] },
    { path: 'trade', kind: 'request', base: 'peddling', names: ['問屋の取りまとめ', '港の大口取引', '大陸をまたぐ商談', '王家の御用商い'] },
    { path: 'mystic', kind: 'train', base: 'meditation', names: ['精霊との対話', '魔法陣の研究', '深淵の瞑想', '星の魔力を編む'] },
    { path: 'mystic', kind: 'request', base: 'charm_making', names: ['呪い解き', '結界の修理', '魔導炉の調整', '天変地異をしずめる'] },
    { path: 'faith', kind: 'train', base: 'prayer', names: ['夜通しの祈り', '聖地めぐり', '沈黙の行', '神の声を聞く'] },
    { path: 'faith', kind: 'request', base: 'healing', names: ['巡回の癒し手', '悪霊ばらい', '疫病の町の救護', '大聖堂の奉献'] },
    { path: 'free', kind: 'train', base: 'wandering', names: ['野山の暮らし', '諸国放浪', '秘境の探検', '世界の果てへの旅'] },
    { path: 'free', kind: 'request', base: 'odd_jobs', names: ['失せもの探し', '宝の地図の調査', '王都の密使', '伝説の遺物さがし'] }
  ];
  QUEST_LINES.forEach(function (L) {
    var b = OFFLINE_POLICIES.filter(function (p) { return p.id === L.base; })[0];
    L.id = (L.path || 'common') + '_' + L.kind;
    L.ids = [b.id];
    L.names.forEach(function (name, i) {
      var id = L.id + '_' + (i + 2);
      L.ids.push(id);
      OFFLINE_POLICIES.push({ id: id, path: L.path, name: name, alloc: b.alloc, focus: b.focus, combat: false, action: L.kind, quest: { line: L.id, tier: i + 2 } });
    });
  });
  OFFLINE_POLICIES.forEach(function (p) { POLICY_BY_ID[p.id] = p; });
  // 段階③ まとまり②（12-20、★仮決め 9章6番）：方針「職人の仕事」。作る職（鍛冶師・防具師・細工師・錬金術師）が本業か副業のとき、
  //   この方針の割合 × 3年に1つ（crafting.js の craftsPerYear ★職人11）で装備を1つ作る。集める職はこの方針がなくても1年に1回集める。
  //   段階③が動いているキャラ（stage3On）だけが選べる（段階③を外すと、方針の一覧も前と同じ）。⚠ 名前・配分は仮
  var CRAFT_POLICY = { id: 'craft_work', path: null, name: '職人の仕事', alloc: { train: 2, work: 6, social: 1, rest: 1 }, focus: [], combat: false, action: null, stage3: true };
  POLICY_BY_ID[CRAFT_POLICY.id] = CRAFT_POLICY;

  var PLAY_TUNING = {
    onlineGrowthMult: 1.0,         // ログイン中の1年の伸び（= 通常。ランクの境目はこの伸びで決めてある）
    // 行動力1回の伸び = 「その方針で1年まるごと過ごしたときの伸び」× この割合（⚠ 仮。sim/playstyles.js で決めた初期値）
    // 決め方：ふだんはログアウト中（0.7倍）で、行動力を毎年48回ぜんぶ使う人の「能力の伸び」が、ログイン中の通常の伸び（1.0倍）と同じになる値。
    // = 足りない 0.3 年分を 48 回で埋める 0.3/48。sim/playstyles.js --calibrate で測った値は 0.00618（素質の天井なしで成人後10年の伸び）。
    actionGrowthRatio: 0.00625,
    actionMoneyKeep: 0.4,          // ⚠ 依頼1回の稼ぎのうち手元に残る割合（1年の暮らしの計算で、増えた稼ぎの4割が残るのに合わせた）
    policyFocusMult: 1.2,          // ⚠ 方針の得意能力の伸び（ほかの能力は全体の平均が変わらないように少し下げる）
    combatDefeatPerEqYear: 0.06,   // ⚠ 戦う方針100%で、人間換算1年あたりに戦いで敗れる確率（敗れたら 5% 戦死・95% 瀕死）
    actionPointMs: 10 * 60 * 1000, // 現実10分で1回復（決定）
    actionPointMax: 72,            // 上限 = 現実12時間分（決定）
    actionPointsStart: 72,         // ⚠ はじめの行動力（満タンで始める）
    // 12-24 本人「スタミナを無くして欲しい」「1にして報酬は減らさずに」：行動力を使わない（何でも無制限。1回の伸び・報酬はそのまま）。
    //   true の間は actionPointsAt がいつも満タンを返し、行動しても減らさない。保存してある残りはそのまま持つ（false にすれば前の決まりに戻る）
    actionUnlimited: true,
    actionBatchMax: 10,            // 12-24 本人「2A」：修行・依頼は1回の呼び出しで10回までまとめてできる（12-24 本人「2」で狩りも）
    worldActionsPerDay: 144,       // 12-24 本人「1B」：世界情勢・魔王軍の勢力値・塔の点を動かせるのは1人1日（日本時間）144回分まで（前の行動力の1日分）。伸びと銀貨は無制限
    pendingExpireMs: REAL_MS_PER_GAME_YEAR // 保留の選択肢は1年（現実8時間）で自動（決定）
  };
  var PATH_CHANGE_MS = 7 * 24 * 3600 * 1000; // 12-24 本人「1 だれでも全部」：志は現実7日に1回変えられる
  var DEFAULT_POLICY = [{ id: 'daily_life', share: 100 }];      // ⚠ 方針が未設定・新しい人生の最初の方針
  var DEFAULT_AFTER_DEATH = { mode: 'descendant' };              // ⚠ 死亡後の設定がないとき
  var MILESTONE_TIER_NAMES = ['一人前', '一流', '伝説'];          // milestoneCheck の節目の名前（値は MILESTONE_VALUES）

  function getPolicy(id) {
    var p = POLICY_BY_ID[id] || null;
    if (p && p.stage3 && !mod3('crafting')) return null; // 段階③の方針は、段階③のモジュールがあるときだけ
    return p;
  }
  function policyPathOk(state, p) { return (!p.path || !!state.path) && (!p.stage3 || stage3On(state)); }
  function policyAllowed(state, p) { return policyPathOk(state, p) && questTierOk(state, p); }

  /* ---- 依頼と修行の段（12-24。表は RANK_QUESTS・QUEST_LINES） ---- */
  function questTierOf(p) { return p.quest ? p.quest.tier : 1; }
  // 自分の段（1〜5）
  function ownQuestTier(state) { return Math.min(RANK_QUESTS.tiers, Math.floor(playerRank(state).stage / RANK_QUESTS.stagesPerTier) + 1); }
  function questTierOk(state, p) { return !p.quest || (RANK_QUESTS.on && p.quest.tier <= ownQuestTier(state) + RANK_QUESTS.reach); }
  // 関係する能力の技能の値（得意な能力の平均。決まっていない「共通」は、いちばん高い2つの平均）
  function questValue(state, p) {
    var v = skillValues(state), a = p.focus.length ? p.focus.map(function (id) { return v[id]; })
      : ABILITY_IDS.map(function (id) { return v[id]; }).sort(function (x, y) { return y - x; }).slice(0, 2);
    return a.reduce(function (t, x) { return t + x; }, 0) / a.length;
  }
  // 成功の見込み（0〜1）。段1はいつも成功
  function questChance(state, p) {
    if (!p.quest) return 1;
    var Q = RANK_QUESTS, t = p.quest.tier, c = Q.chanceBase + (questValue(state, p) - Q.need[t - 1]) / Q.chanceSlope - (t > ownQuestTier(state) ? Q.abovePenalty : 0);
    return Math.max(Q.chanceMin, Math.min(Q.chanceMax, c));
  }
  // 見返りの倍率の平均（依頼＝銀貨、修行＝伸び）。留守の計算・おすすめ・CPU が使う
  function questExpected(state, p, chance) {
    if (!p.quest) return 1;
    var Q = RANK_QUESTS, c = typeof chance === 'number' ? chance : questChance(state, p), req = p.action === 'request';
    return (req ? Q.silver : Q.growth)[p.quest.tier - 1] * (c * (1 + Q.greatShare * (Q.greatMult - 1)) + (1 - c) * (req ? Q.failSilver : Q.failGrowth));
  }
  // n 回分をためす。戻り値 { mult（1回あたりの倍率の平均）, tier, percent, great, ok, fail }。段1は null（乱数も使わない）
  function questRoll(state, p, n, rng) {
    if (!p.quest) return null;
    var Q = RANK_QUESTS, c = questChance(state, p), req = p.action === 'request', top = (req ? Q.silver : Q.growth)[p.quest.tier - 1], N = Math.max(1, Math.round(n));
    var out = { tier: p.quest.tier, percent: Math.round(c * 100), great: 0, ok: 0, fail: 0, mult: 0 };
    for (var i = 0; i < N; i++) {
      var x = rnd(rng);
      if (x < c * Q.greatShare) { out.great++; out.mult += top * Q.greatMult; } else if (x < c) { out.ok++; out.mult += top; } else { out.fail++; out.mult += top * (req ? Q.failSilver : Q.failGrowth); }
    }
    out.mult /= N;
    return out;
  }
  // 段の中でいちばん得なもの。{ line の id: 方針の id }（次の一手・CPU・シミュ用）
  function bestQuests(state) {
    var out = {};
    QUEST_LINES.forEach(function (L) {
      var b = null, bv = -1;
      L.ids.forEach(function (id) { var p = POLICY_BY_ID[id]; if (!policyAllowed(state, p)) return; var v = questExpected(state, p); if (v > bv) { bv = v; b = id; } });
      if (b) out[L.id] = b;
    });
    return out;
  }
  // 画面用：選べる修行・依頼ごとの [見込み%, 依頼なら成功したときの銀貨の目安（世界の出来事はなしで計算）]
  function questStatus(state) {
    var out = {}, k = timeScale(state), e = eqAge(state);
    OFFLINE_POLICIES.forEach(function (p) {
      if ((p.action !== 'train' && p.action !== 'request') || !policyAllowed(state, p)) return;
      out[p.id] = [Math.round(questChance(state, p) * 100)];
      if (p.action === 'request') out[p.id].push(Math.round(requestIncome(state, normalizeChoice(p.alloc), k, e, 1) * PLAY_TUNING.actionGrowthRatio * PLAY_TUNING.actionMoneyKeep * (p.quest ? RANK_QUESTS.silver[p.quest.tier - 1] : 1)));
    });
    return out;
  }
  // 依頼の稼ぎ（その配分で1年ぶん。行動力1回は × actionGrowthRatio）
  function requestIncome(state, sh, k, e, incomeMult) {
    var workEff = isAdult(state) ? 1 : (e < 12 ? 0.2 : 0.5), st = STATUSES[state.status], pv = stage3WorkValue(state), wv = pv ? pv.value : bestWork(state).value; // 段階③：職業があれば職業の能力 × 階級の倍率（yearlyEconomy と同じ）
    return sh.work * 2.5 * workEff * (st.income + wv * 0.5 * SILVER_SCALE * (1 + state.status * 0.25)) * EARN_SCALE * (RANK_QUESTS.on && RANK_QUESTS.equalRequestPay ? 1 : k) * incomeMult; // 12-20 獲得量5倍
  }
  // 階級が下がった（子孫に移った）などで選べなくなった段の方針を、同じ並びの自分の段に置き換える
  function questPolicyDown(state) {
    var own = ownQuestTier(state), out = [];
    state.policy.forEach(function (x) {
      var p = POLICY_BY_ID[x.id], id = x.id;
      if (p && p.quest && !questTierOk(state, p)) id = QUEST_LINES.filter(function (L) { return L.id === p.quest.line; })[0].ids[RANK_QUESTS.on ? own - 1 : 0];
      var same = out.filter(function (y) { return y.id === id; })[0];
      if (same) same.share += x.share; else out.push({ id: id, share: x.share });
    });
    return out;
  }
  function policiesFor(state) {
    var list = OFFLINE_POLICIES.filter(function (p) { return policyAllowed(state, p); });
    if (stage3On(state) && mod3('crafting')) list.push(CRAFT_POLICY);
    return list;
  }

  // policy = [{ id, share }]：1〜2個、割合は1以上の整数で合計100、その志で選べる方針だけ
  function validatePolicy(state, policy) {
    var errors = [];
    if (!Array.isArray(policy) || policy.length < 1 || policy.length > 2) {
      errors.push('方針は1つか2つ選んでください');
      return { ok: false, errors: errors };
    }
    var sum = 0, seen = {};
    policy.forEach(function (x) {
      var p = x && getPolicy(x.id);
      if (!p) { errors.push('知らない方針: ' + (x && x.id)); return; }
      if (seen[p.id]) errors.push('同じ方針が2回選ばれています: ' + p.name);
      seen[p.id] = true;
      if (!policyAllowed(state, p)) errors.push('今の志では選べない方針です: ' + p.name);
      if (typeof x.share !== 'number' || !isFinite(x.share) || x.share <= 0 || Math.round(x.share) !== x.share) errors.push('割合は1以上の整数にしてください: ' + p.name);
      else sum += x.share;
    });
    if (!errors.length && sum !== 100) errors.push('割合の合計を100にしてください（今は' + sum + '）');
    return { ok: errors.length === 0, errors: errors };
  }
  function setPolicy(state, policy) {
    var v = validatePolicy(state, policy);
    if (!v.ok) throw new Error('invalid policy: ' + v.errors.join(' / '));
    var s = cloneState(state);
    s.policy = policy.map(function (x) { return { id: x.id, share: x.share }; });
    return { state: s };
  }
  // 今使う方針。未設定・今の志で使えないものは既定に戻す
  function changePath(state, pathId, nowMs) {
    var p = getPath(pathId);
    if (!p) throw new Error('unknown path: ' + pathId);
    if (!state.alive || !state.path) throw new Error('path: not adult');
    if (p.id === state.path) throw new Error('path: same');
    if (state.pathChangedMs && nowMs - state.pathChangedMs < PATH_CHANGE_MS) throw new Error('path: too soon');
    var s = cloneState(state); s.path = p.id; s.pathChangedMs = nowMs; s.pathTurns = (s.pathTurns || 0) + 1; addLog(s, '「' + p.name + '」に志を改めた。');
    return { state: s };
  }
  function effectivePolicy(state) {
    if (!state.policy) return DEFAULT_POLICY;
    if (validatePolicy(state, state.policy).ok) return state.policy;
    if (!Array.isArray(state.policy) || !state.policy.some(function (x) { var p = x && POLICY_BY_ID[x.id]; return p && p.quest; })) return DEFAULT_POLICY;
    var down = questPolicyDown(state); // 12-24：段が合わなくなったら、同じ並びの自分の段で続ける
    return validatePolicy(state, down).ok ? down : DEFAULT_POLICY;
  }

  function policyFocusMults(p) {
    var n = p.focus.length, N = ABILITY_IDS.length, F = PLAY_TUNING.policyFocusMult, out = {};
    var nf = n ? (N - n * F) / (N - n) : 1;
    for (var i = 0; i < N; i++) { var id = ABILITY_IDS[i]; out[id] = n ? (p.focus.indexOf(id) >= 0 ? F : nf) : 1; }
    return out;
  }
  // 方針 → その年の配分・能力ごとの倍率・戦いの割合（2つの方針は割合で混ぜる）
  function policyMix(state, policy, rng) {
    var sh = { train: 0, work: 0, social: 0, rest: 0 }, mult = {}, combat = 0, tower = 0, qg = 0, qw = 0; // qg・qw：段の修行・依頼で増える分（留守は3割だけ）
    ABILITY_IDS.forEach(function (id) { mult[id] = 0; });
    policy.forEach(function (x) {
      var p = getPolicy(x.id), w = x.share / 100;
      var a = normalizeChoice(p.alloc === 'auto' ? autoChoice(state, rng) : p.alloc);
      sh.train += w * a.train; sh.work += w * a.work; sh.social += w * a.social; sh.rest += w * a.rest;
      if (p.quest) { var qx = questExpected(state, p) - 1; if (qx > 0) qx *= RANK_QUESTS.offlineShare; if (p.action === 'train') qg += w * a.train * qx; else qw += w * a.work * qx; }
      var fm = policyFocusMults(p);
      ABILITY_IDS.forEach(function (id) { mult[id] += w * fm[id]; });
      // 塔の方針は塔の中の戦いだけ（一般の戦いの判定には数えない）
      if (p.action === 'tower') tower += w;
      else if (p.combat) combat += w;
    });
    return { choice: sh, abilityMult: mult, combatShare: combat, towerShare: tower,
      questGrowth: sh.train > 0 ? 1 + qg / sh.train : 1, questIncome: sh.work > 0 ? 1 + qw / sh.work : 1 };
  }

  // 戦いで敗れるかの判定（人間換算の1年あたり、寿命で伸び縮み）。scale：1年 = 1、行動力1回 = actionGrowthRatio。戻り値 true = 敗れた
  // 世界の出来事の倍率（src/world.js の modifiersAt の戻り値）。省略・足りない項目は 1
  // payoutMult：大陸の金庫の様子による報酬の倍率（economy.js の payoutMultiplier。サーバーが渡す。なければ 1）
  var NEUTRAL_WORLD = { growthMult: 1, illnessMult: 1, incomeMult: 1, priceMult: 1, combatMult: 1, payoutMult: 1 };
  function worldModsOf(w) {
    if (!w) return NEUTRAL_WORLD;
    var o = {};
    for (var k in NEUTRAL_WORLD) o[k] = typeof w[k] === 'number' && isFinite(w[k]) && w[k] >= 0 ? w[k] : 1;
    return o;
  }
  // opts.worldMods は倍率のオブジェクトか、関数 (ms, 大陸id) => 倍率
  function worldModsAt(src, ms, continentId) {
    if (!src) return null;
    return typeof src === 'function' ? src(ms, continentId) : src;
  }
  function combatRollMut(state, share, scale, rng) {
    if (!(share > 0) || !state.alive) return false;
    var p = share * scale * (1 - Math.pow(1 - PLAY_TUNING.combatDefeatPerEqYear, timeScale(state)));
    if (rnd(rng) >= p) return false;
    battleDefeatMut(state, rng);
    return true;
  }

  // 年の切れ目（ゲーム年 index の始まり）の現実の時刻
  function yearStartMs(yearIdx) { return yearIdx * REAL_MS_PER_GAME_YEAR - JST_OFFSET_MS; }

  /* ---- 保留の選択肢（ログイン中） ---- */
  // advanceYearMut が止めた選択肢を保留の一覧へ移し、その年の残り（病気・死亡の判定）を済ませる
  function deferPendingMut(state, arisenAtMs, rng) {
    var p = state.pendingEvent;
    state.pendingEvent = null;
    state.pendingSeq = (state.pendingSeq || 0) + 1;
    if (!state.pendingList) state.pendingList = [];
    state.pendingList.push({ uid: 'p' + state.pendingSeq, id: p.id, title: p.title, text: p.text, options: p.options.slice(),
      age: state.age, year: state.birthYear + state.age, arisenAtMs: arisenAtMs, expiresAtMs: arisenAtMs + PLAY_TUNING.pendingExpireMs });
    endOfYear(state, state.lastChoice || normalizeChoice(null), rng);
  }
  function resolvePendingMut(state, uid, optionIndex, rng) {
    var list = state.pendingList || [], at = -1;
    for (var i = 0; i < list.length; i++) if (list[i].uid === uid) at = i;
    if (at < 0) throw new Error('no pending event: ' + uid);
    if (!state.alive) throw new Error('character is dead');
    var item = list[at], ev = EVENT_BY_ID[item.id], opt = ev.options[optionIndex];
    if (!opt) throw new Error('invalid option index: ' + optionIndex);
    list.splice(at, 1);
    var t = effectWithLedger(state, opt.effect, rng);
    noteChoiceMut(state, ev.id, optionIndex);
    addLog(state, ev.title + '（' + opt.label + '）：' + t);
    return { uid: uid, id: item.id, title: ev.title, label: opt.label, text: t };
  }
  // 期限（1年）を過ぎた保留を自動で選ぶ。⚠ 今は「方針」は選び方に効かず、イベントごとの自動の重み（autoOptionIndex）で選ぶ。
  //   方針に合わせた選び方にするには、選択肢に印（戦い向き・学び向きなど）を付ける必要がある（未決）。
  function autoResolveExpiredMut(state, nowMs, rng, sink) {
    var out = [];
    while (state.alive && state.pendingList && state.pendingList.length) {
      var next = null;
      for (var i = 0; i < state.pendingList.length; i++) {
        var it = state.pendingList[i];
        if (it.expiresAtMs <= nowMs && (!next || it.expiresAtMs < next.expiresAtMs)) next = it;
      }
      if (!next) break;
      state.pendingEvent = { id: next.id };
      var idx = autoOptionIndex(state, rng);
      state.pendingEvent = null;
      var r = resolvePendingMut(state, next.uid, idx, rng);
      r.auto = true;
      out.push(r);
      if (sink) sink.push(eventRecord(state, 'auto_choice', r.title + '：「' + r.label + '」を自動で選んだ。', { eventId: r.id, label: r.label }));
    }
    return out;
  }

  /* ---- 報告（大きな出来事） ---- */
  function eventRecord(s, type, text, extra) {
    var age = s.alive ? s.age : s.deathAge;
    var e = { type: type, lifeNumber: s.lifeNumber || 1, name: s.name, age: age, year: s.birthYear + age, text: text };
    if (extra) for (var k in extra) e[k] = extra[k];
    return e;
  }
  function snapOf(s) {
    return { married: s.married, children: (s.children || []).length, status: s.status, flags: s.flags.length,
      nearDeath: !!s.nearDeath, alive: s.alive, log: s.log.length, items: itemCount(s, GROWTH_ITEM_ID),
      towerFloor: s.tower ? s.tower.highestFloor : 0, towerId: s.tower ? s.tower.towerId : null };
  }
  function collectEvents(s, b, out) {
    if (!b.married && s.married) out.push(eventRecord(s, 'marriage', s.spouse ? getRace(s.spouse.race).name + 'の' + s.spouse.name + 'と結婚した。' : '結婚した。'));
    for (var i = b.children; i < (s.children || []).length; i++) {
      var c = s.children[i];
      out.push(eventRecord(s, 'birth', getRace(c.race).name + 'の' + (c.sex === 'male' ? '男の子' : '女の子') + 'が生まれた。', { childId: c.id || ('c' + (i + 1)) }));
    }
    if (s.status > b.status) out.push(eventRecord(s, 'status_up', STATUSES[s.status].name + 'の身分になった。'));
    for (var j = b.flags; j < s.flags.length; j++) {
      var m = /^ms:([a-z]+):(\d)$/.exec(s.flags[j]);
      if (m) out.push(eventRecord(s, 'skill_rank', abilityName(m[1]) + 'が' + MILESTONE_TIER_NAMES[+m[2]] + 'の域に達した。', { ability: m[1], tier: +m[2] }));
    }
    for (var l = b.log; l < s.log.length; l++) {
      var t = s.log[l].text;
      if (/病にかか/.test(t)) out.push(eventRecord(s, 'illness', t, { severe: /重い病/.test(t) }));
      else if (/大けが/.test(t)) out.push(eventRecord(s, 'injury', t));
    }
    if (!b.nearDeath && s.nearDeath) out.push(eventRecord(s, 'near_death', '瀕死の重傷を負った。'));
    if (b.towerFloor !== undefined && s.tower && s.tower.towerId === b.towerId && s.tower.highestFloor > b.towerFloor)
      out.push(eventRecord(s, 'tower_floor', getContinent(s.tower.towerId).tower + 'の' + s.tower.highestFloor + '階まで登った（自己最高）。',
        { towerId: s.tower.towerId, floor: s.tower.highestFloor }));
    if (b.items !== undefined && itemCount(s, GROWTH_ITEM_ID) > b.items) out.push(eventRecord(s, 'item', ITEMS[GROWTH_ITEM_ID].name + 'を手に入れた。', { itemId: GROWTH_ITEM_ID }));
    if (b.alive && !s.alive) out.push(eventRecord(s, 'death', s.deathAge + '歳で' + (DEATH_CAUSE_LABEL[s.deathCause] || s.deathCause) + 'により世を去った。' + (s.lifeName ? 'その一生は「' + s.lifeName.name + '」と呼ばれた。' : ''), { cause: s.deathCause, lifeName: s.lifeName ? s.lifeName.name : null }));
  }
  function abilitySnap(s) { var o = {}; ABILITY_IDS.forEach(function (id) { o[id] = s.abilities[id].cur; }); return o; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function charRecord(s, before, ageFrom) {
    var tb = 0, ta = 0;
    var abilities = ABILITY_IDS.map(function (id) {
      var a = before[id], z = s.abilities[id].cur; tb += a; ta += z;
      return { id: id, name: abilityName(id), before: r1(a), after: r1(z), diff: r1(z - a) };
    });
    return { lifeNumber: s.lifeNumber || 1, name: s.name, familyName: s.familyName, race: s.race, generation: s.generation || 1,
      ageFrom: ageFrom, ageTo: s.alive ? s.age : s.deathAge, alive: s.alive, lifeName: s.alive ? null : s.lifeName || null, deathCause: s.alive ? null : s.deathCause,
      abilities: abilities, total: { before: r1(tb), after: r1(ta), diff: r1(ta - tb) } };
  }

  /* ---- 方針で1年進める（state を直接書き換える） ---- */
  // mode 'offline'：選択肢はその場で自動。'online'：保留の一覧へ（年の切れ目 boundaryMs から1年で自動）
  // worldMods（省略可）：その年の世界の出来事の倍率
  // s3（省略可、段階③ まとまり①）：サーバーが渡すその人の文脈（ギルド・納めの率・税率・最後に開いた時刻など。stage3YearMut を見る）
  function policyYearMut(state, rng, mode, growthMult, boundaryMs, sink, worldMods, s3) {
    var mix = policyMix(state, effectivePolicy(state), rng);
    if (isAdult(state)) effectivePolicy(state).forEach(function (q) { noteDeedMut(state, q.id, q.share / 100 * DEED_YEAR); }); // 12-24 人生の名前
    var wm = worldModsOf(worldMods);
    // ⚠ 戦いは年の初めに（敗れて瀕死なら、その年の病気・死亡の判定は低い体調のまま行う）
    // 段階②（12-20）：戦う方針は本当の戦い（狩り場で、事前の作戦で）。モジュールがないときは今までの仮の判定（1年に6%負ける）
    var s3on = !!(s3 && stage3On(state)), s3y = s3on ? merge2(s3, { bMs: boundaryMs, mode: mode }) : null; // 段階③ まとまり②：塔の点・塔を持つ得
    if (mix.combatShare > 0) {
      if (combatReady()) {
        var hr = huntYearMut(state, mix.combatShare, rng, worldMods || null, sink, s3on && stage3SleepOk(s3y) ? boundaryMs : undefined);
        if (stage3On(state)) stage3PointsMut(state, 'monster', hr.filter(function (x) { return x.outcome === 'won' || x.outcome === 'foe_fled'; }).length);
        if (s3on) stage3TowerPointsMut(state, s3y, 'battle', hr.filter(function (x) { return x.outcome === 'won' || x.outcome === 'foe_fled'; }).length);
        if (sink && hr.length) sink.push(eventRecord(state, 'hunt', '狩り：' + hr.length + '回戦い、' + hr.filter(function (x) { return x.outcome === 'won' || x.outcome === 'foe_fled'; }).length + '回勝った。',
          { fights: hr.length, silver: Math.round(hr.reduce(function (t, x) { return t + x.silver; }, 0) * 100) / 100 }));
        if (!state.alive) return;
      } else if (combatRollMut(state, mix.combatShare * wm.combatMult, 1, rng) && !state.alive) return;
    }
    // 塔の挑戦も年の初めに（⚠ 世界の出来事の戦いの倍率は塔には効かせない・仮）
    if (mix.towerShare > 0) {
      var tr = towerYearMut(state, mix.towerShare, rng);
      if (sink) tr.forEach(function (r) { if (r.reachedTop) sink.push(eventRecord(state, 'tower_top', getContinent(r.towerId).tower + 'の最上階に着いた。', { towerId: r.towerId, floor: r.to })); });
      if (s3on) stage3TowerPointsMut(state, s3y, 'maze', tr.reduce(function (m, r) { return Math.max(m, r.to || 0); }, 0));
      if (!state.alive) return;
    }
    // 塔の点「依頼」：依頼の方針の割合 × 1年に1つ（★ STAGE3_TUNING.towerQuestsPerYear）× 寿命の速さ（ログアウト中は tower-war.js が0.7倍）
    if (s3on) stage3TowerPointsMut(state, s3y, 'quest', requestShareOf(state) * STAGE3_TUNING.towerQuestsPerYear * timeScale(state));
    if (s3on) growthMult = growthMult * stage3TowerGrowth(state, s3); // 塔を持つギルドの人は、その大陸で伸びが5%上がる（tower-war.js ★決9）
    if (mix.questGrowth !== 1) growthMult = (typeof growthMult === 'number' ? growthMult : 1) * mix.questGrowth; // 12-24 段の修行
    if (mix.questIncome !== 1) wm = merge2(wm, { incomeMult: wm.incomeMult * mix.questIncome });                 // 12-24 段の依頼
    var yo = { growthMult: growthMult, abilityMult: mix.abilityMult, world: worldMods || mix.questIncome !== 1 ? wm : undefined };
    if (s3 && stage3On(state)) yo.stage3 = merge2(s3, { bMs: boundaryMs, mode: mode, sink: sink || null });
    var pe = advanceYearMut(state, mix.choice, rng, yo);
    if (!pe) return;
    if (mode === 'online') { deferPendingMut(state, boundaryMs, rng); return; }
    var ev = EVENT_BY_ID[pe.id], idx = autoOptionIndex(state, rng);
    resolveEventMut(state, pe.id, idx, rng);
    if (sink) sink.push(eventRecord(state, 'auto_choice', ev.title + '：「' + ev.options[idx].label + '」を自動で選んだ。', { eventId: ev.id, label: ev.options[idx].label }));
  }

  /* ---- 死亡後の自動の続き ---- */
  function childIdOf(c, i) { return c.id || ('c' + (i + 1)); }
  // afterDeath = { mode: 'descendant'|'rebirth', designatedChildId?, rebirthRace?, rebirthContinent?, useGrowthItem?（既定 true） }
  function validateAfterDeath(state, ad) {
    var errors = [];
    if (!ad || (ad.mode !== 'descendant' && ad.mode !== 'rebirth')) errors.push("mode は 'descendant' か 'rebirth'");
    else {
      if (ad.rebirthRace !== undefined && ad.rebirthRace !== null && !getRace(ad.rebirthRace)) errors.push('知らない種族: ' + ad.rebirthRace);
      if (ad.rebirthContinent !== undefined && ad.rebirthContinent !== null && !getContinent(ad.rebirthContinent)) errors.push('知らない大陸: ' + ad.rebirthContinent);
      if (ad.designatedChildId !== undefined && ad.designatedChildId !== null) {
        var ok = (state.children || []).some(function (c, i) { return childIdOf(c, i) === ad.designatedChildId; });
        if (!ok) errors.push('その子はいません: ' + ad.designatedChildId);
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }
  function setAfterDeath(state, ad) {
    var v = validateAfterDeath(state, ad);
    if (!v.ok) throw new Error('invalid afterDeath: ' + v.errors.join(' / '));
    var s = cloneState(state);
    s.afterDeath = { mode: ad.mode, designatedChildId: ad.designatedChildId || null, rebirthRace: ad.rebirthRace || null,
      rebirthContinent: ad.rebirthContinent || null, useGrowthItem: ad.useGrowthItem !== false };
    return { state: s };
  }
  function sumCur(s) { var t = 0; ABILITY_IDS.forEach(function (id) { t += s.abilities[id].cur; }); return t; }
  /*
   * 事前の設定で次の人生へ（ログアウト中に亡くなったとき）。戻り値 { mode, state, reason, childId }
   * 子孫：指名した子が継げればその子、だめなら継げる子（12歳以上）のうち能力の合計（現在値）がいちばん高い子。
   * 12歳以上の子がいなくて、成長の秘薬を持っていて12歳未満の子がいれば、秘薬を使う（⚠ 既定で使う。afterDeath.useGrowthItem=false で使わない）：
   *   指名した子がいればその子、いなければいちばん年上の子。それもだめなら孤児として転生（種族・大陸は afterDeath の転生の設定）。
   * ⚠ 子の能力は移るときに初めて作るので、「能力合計が一番高い子」は継げる子を全員作って比べる（選ばれなかった子の分は捨てる）。
   */
  function autoNextLife(deadState, afterDeath, rng, opts) {
    if (deadState.alive) throw new Error('character is still alive');
    var ad = afterDeath || deadState.afterDeath || DEFAULT_AFTER_DEATH;
    if (ad.mode === 'rebirth') {
      var rb = nextLife(deadState, { mode: 'rebirth', race: ad.rebirthRace || undefined, continent: ad.rebirthContinent || undefined }, rng, opts);
      return { mode: rb.mode, state: rb.state, reason: 'rebirth', childId: null };
    }
    var heirs = getEligibleHeirs(deadState);
    if (!heirs.length) {
      var young = getHeirCandidates(deadState).filter(function (h) { return h.needsGrowthItem; });
      if (young.length && ad.useGrowthItem !== false && itemCount(deadState, GROWTH_ITEM_ID) > 0) {
        var pickY = null;
        young.forEach(function (h) { if (ad.designatedChildId && childIdOf(h.child, h.index) === ad.designatedChildId) pickY = h; });
        if (!pickY) young.forEach(function (h) { if (!pickY || h.age > pickY.age) pickY = h; });
        var g = nextLife(deadState, { mode: 'descendant', childIndex: pickY.index, useGrowthItem: true }, rng, opts);
        return { mode: g.mode, state: g.state, reason: 'growth_item', childId: childIdOf(pickY.child, pickY.index) };
      }
      var orp = nextLife(deadState, { mode: 'descendant', race: ad.rebirthRace || undefined, continent: ad.rebirthContinent || undefined }, rng, opts);
      return { mode: orp.mode, state: orp.state, reason: 'no_heir', childId: null };
    }
    for (var i = 0; i < heirs.length; i++) {
      if (ad.designatedChildId && childIdOf(heirs[i].child, heirs[i].index) === ad.designatedChildId) {
        return { mode: 'descendant', state: continueAsDescendant(deadState, heirs[i].index, rng, opts).state, reason: 'designated',
          childId: ad.designatedChildId };
      }
    }
    var best = null, bestId = null, bestT = -1;
    for (var j = 0; j < heirs.length; j++) {
      var cand = continueAsDescendant(deadState, heirs[j].index, rng, opts).state, t = sumCur(cand);
      if (t > bestT) { best = cand; bestT = t; bestId = childIdOf(heirs[j].child, heirs[j].index); }
    }
    return { mode: 'descendant', state: best, reason: 'highest_total', childId: bestId };
  }
  // 新しい人生に引き継ぐ遊びの情報（時計・行動力・死亡後の設定）
  function carryPlayState(from, to) {
    to.clock = from.clock ? { lastMs: from.clock.lastMs } : undefined;
    if (from.actionPoints) to.actionPoints = { points: from.actionPoints.points, updatedAtMs: from.actionPoints.updatedAtMs };
    var ad = from.afterDeath || DEFAULT_AFTER_DEATH;
    to.afterDeath = { mode: ad.mode, designatedChildId: null, rebirthRace: ad.rebirthRace || null, rebirthContinent: ad.rebirthContinent || null,
      useGrowthItem: ad.useGrowthItem !== false };
    to.policy = DEFAULT_POLICY.map(function (x) { return { id: x.id, share: x.share }; });
    to.pendingList = [];
    if (from.strategy) to.strategy = { style: from.strategy.style || null, fleeAt: from.strategy.fleeAt }; // 作戦は次の人生にも残す（⚠ 解釈）
    if (from.duel) to.duel = JSON.parse(JSON.stringify(from.duel)); // 決闘の設定・守られている時間・今日の回数も残す（アカウントごとの決まり。バッチ3）
    if (from.worldDay) to.worldDay = { day: from.worldDay.day, used: from.worldDay.used }; // 世界に効く回数も人ごと（12-24）
    if (to.clock === undefined) delete to.clock;
  }

  /* ---- 遊びの状態の初期化・行動力 ---- */
  function initPlayState(state, nowMs, opts) {
    opts = opts || {};
    var s = cloneState(state);
    s.clock = { lastMs: nowMs };
    s.actionPoints = { points: typeof opts.actionPoints === 'number' ? opts.actionPoints : PLAY_TUNING.actionPointsStart, updatedAtMs: nowMs };
    if (!s.policy) s.policy = DEFAULT_POLICY.map(function (x) { return { id: x.id, share: x.share }; });
    if (!s.afterDeath) s.afterDeath = { mode: DEFAULT_AFTER_DEATH.mode, designatedChildId: null, rebirthRace: null, rebirthContinent: null, useGrowthItem: true };
    if (!s.pendingList) s.pendingList = [];
    return { state: s };
  }
  // 純粋な計算：保存してある { points, updatedAtMs } と今の時刻から、今の行動力を出す。
  // updatedAtMs は「次の回復を数え始めた時刻」。満タンの間は時計が止まり、使った時刻から数え直す。
  function actionPointsAt(ap, nowMs) {
    var MAX = PLAY_TUNING.actionPointMax, STEP = PLAY_TUNING.actionPointMs;
    if (PLAY_TUNING.actionUnlimited) return { points: MAX, max: MAX, updatedAtMs: nowMs, nextRecoveryMs: null, fullAtMs: nowMs }; // 12-24 スタミナなし
    var p = ap && typeof ap.points === 'number' ? clamp(ap.points, 0, MAX) : PLAY_TUNING.actionPointsStart;
    var t = ap && typeof ap.updatedAtMs === 'number' ? ap.updatedAtMs : nowMs;
    if (p < MAX && nowMs > t) {
      var gained = Math.floor((nowMs - t) / STEP);
      p += gained; t += gained * STEP;
    }
    if (p >= MAX) { p = MAX; t = Math.max(t, nowMs); }
    return { points: p, max: MAX, updatedAtMs: t, nextRecoveryMs: p < MAX ? t + STEP : null, fullAtMs: p < MAX ? t + (MAX - p) * STEP : t };
  }
  // 行動力を1つ減らす（state を直接書き換える）。12-24 スタミナなしの間は減らさない（保存してある残りもさわらない）
  function usePointMut(s, ap) {
    if (!PLAY_TUNING.actionUnlimited) s.actionPoints = { points: ap.points - 1, updatedAtMs: ap.updatedAtMs };
  }
  // 12-24 本人「1B」：世界（情勢・魔王軍の勢力値・塔の点）を動かせる回数を n 回分使う。戻り値：効く回数（0〜n。上限を超えた分は世界に効かない）。
  //   state.worldDay = { day（日本時間の日）, used }。次の人生にも引き継ぐ。時刻がわからないとき（シミュなど）は数えない
  function worldDayOf(state, nowMs) {
    var day = Math.floor((nowMs + JST_OFFSET_MS) / 86400000), w = state.worldDay;
    return w && w.day === day ? w : { day: day, used: 0 };
  }
  function takeWorldShareMut(state, n, nowMs) {
    if (!PLAY_TUNING.actionUnlimited || typeof nowMs !== 'number') return n;
    var w = worldDayOf(state, nowMs), k = Math.min(n, Math.max(0, PLAY_TUNING.worldActionsPerDay - w.used));
    state.worldDay = { day: w.day, used: w.used + k };
    return k;
  }
  // 行動力を n 回分まとめて使う（state を直接書き換える。行動力の残りは見ない）。1回 = その方針で1年過ごしたときの actionGrowthRatio 倍
  // opts（省略可）：{ area }（狩り場で戦うときの場所）
  function applyActionsMut(state, p, n, rng, worldMods, opts) {
    var wm = withRacePowerMods(state, worldModsOf(worldMods));
    var k = timeScale(state), e = eqAge(state), before = abilitySnap(state), m0 = state.money, f0 = state.fame;
    var sh = normalizeChoice(p.alloc === 'auto' ? autoChoice(state, rng) : p.alloc);
    var r = PLAY_TUNING.actionGrowthRatio * n;
    if (isAdult(state)) noteDeedMut(state, p.id, n); // 12-24 人生の名前
    var s3a = opts && opts.stage3 && stage3On(state) ? opts.stage3 : null; // 段階③ まとまり②：塔の点（ログイン中）・塔を持つ得
    // 世界に効く割合（1日の上限を超えた分は 0。伸び・銀貨・名声・階級には関係しない）
    var wk = (p.action === 'request' || p.action === 'hunt') && stage3On(state) ? takeWorldShareMut(state, n, opts && opts.nowMs) / n : 1;
    var q = questRoll(state, p, n, rng), qt = q && p.action === 'train' ? q.mult : 1, qs = q && p.action === 'request' ? q.mult : 1; // 12-24 段：修行は伸び、依頼は銀貨にかける
    growAbilities(state, sh, k * r * GROWTH.actionAbilityBoost, e, qt * PLAY_TUNING.onlineGrowthMult * wm.growthMult * (s3a ? stage3TowerGrowth(state, s3a) : 1), policyFocusMults(p), true);
    var items = 0;
    if (p.action === 'request') {
      var adult = isAdult(state), w = bestWork(state), pv = stage3WorkValue(state);
      var income = requestIncome(state, sh, k, e, wm.incomeMult) * r * qs;
      var keep = income * PLAY_TUNING.actionMoneyKeep * wm.payoutMult, mk0 = state.money; // 依頼の報酬はNPC＝大陸の金庫から（段階②）
      addMoney(state, keep);
      ledgerAddMut(state, state.continent, 'out', 'wages', state.money - mk0);
      if (stage3On(state)) { if (pv) stage3DuesMut(state, keep, opts && opts.stage3); stage3PointsMut(state, 'request', n * wk); }
      if (s3a) stage3TowerPointsMut(state, s3a, 'quest', n * PLAY_TUNING.actionGrowthRatio * STAGE3_TUNING.towerQuestsPerYear * k * wk);
      if (adult) addFame(state, k * r * sh.work * Math.max(0, w.value - 45) / 12);
      items = maybeDropItemMut(state, 'request', n, rng);
    }
    milestoneCheck(state);
    var defeats = 0, tower = null, hunts = null;
    if (p.action === 'tower') {
      // 1回 = 塔に1回挑戦（瀕死になったらそこで止まる）
      tower = [];
      for (var j = 0; j < n && canClimbTower(state); j++) { var tr = climbRunMut(state, rng); tower.push(tr); if (tr.lost) defeats++; }
      if (s3a) stage3TowerPointsMut(state, s3a, 'maze', tower.reduce(function (m, x) { return Math.max(m, x.to || 0); }, 0));
    } else if (p.action === 'hunt') {
      // 1回 = 狩り場で1回戦う（段階②。瀕死・亡くなったらそこで止まる）
      hunts = [];
      for (var h = 0; h < n && canHunt(state); h++) {
        var hr1 = huntOnceMut(state, rng, { area: opts && opts.area, worldEventId: worldMods && worldMods.eventId, payoutMult: wm.payoutMult, worldMods: worldMods,
          chaseMs: s3a && opts && typeof opts.nowMs === 'number' ? opts.nowMs : undefined });
        hunts.push(hr1);
        if (hr1.outcome === 'near_death' || hr1.outcome === 'died') defeats++;
      }
    } else if (p.combat) {
      if (combatReady()) {
        // 戦う依頼：時間の割合ぶんだけ狩り場の戦い（1回 = 1年の actionGrowthRatio 倍。たまったら1回）
        for (var i2 = 0; i2 < n && state.alive; i2++) {
          var hm = huntActionMeterMut(state, rng, { eventId: worldMods && worldMods.eventId, payoutMult: wm.payoutMult, worldMods: worldMods,
            chaseMs: s3a && opts && typeof opts.nowMs === 'number' ? opts.nowMs : undefined });
          if (hm.length) { hunts = (hunts || []).concat(hm); hm.forEach(function (x) { if (x.outcome === 'near_death' || x.outcome === 'died') defeats++; }); }
        }
      } else for (var i = 0; i < n && state.alive; i++) if (combatRollMut(state, wm.combatMult, PLAY_TUNING.actionGrowthRatio, rng)) defeats++;
    }
    if (hunts && stage3On(state)) stage3PointsMut(state, 'monster', wk * hunts.filter(function (x) { return x.outcome === 'won' || x.outcome === 'foe_fled'; }).length);
    if (hunts && s3a) stage3TowerPointsMut(state, s3a, 'battle', wk * hunts.filter(function (x) { return x.outcome === 'won' || x.outcome === 'foe_fled'; }).length);
    var gains = {};
    ABILITY_IDS.forEach(function (id) { gains[id] = Math.round((state.abilities[id].cur - before[id]) * 1000) / 1000; });
    var out = { policy: p.id, kind: p.action, count: n, gains: gains, money: r1(state.money - m0), fame: r1(state.fame - f0),
      defeated: defeats, died: !state.alive, items: items };
    if (q) out.quest = { tier: q.tier, percent: q.percent, great: q.great, ok: q.ok, fail: q.fail };
    if (tower) { out.tower = tower; out.highestFloor = state.tower ? state.tower.highestFloor : 0; }
    if (hunts) out.hunts = hunts;
    return out;
  }
  // まとめてした分の結果を1つに足す
  function addActionResult(a, b) {
    a.count += b.count;
    ABILITY_IDS.forEach(function (id) { a.gains[id] = Math.round((a.gains[id] + b.gains[id]) * 1000) / 1000; });
    a.money = r1(a.money + b.money); a.fame = r1(a.fame + b.fame);
    a.defeated += b.defeated; a.died = a.died || b.died; a.items += b.items;
    if (b.hunts) a.hunts = (a.hunts || []).concat(b.hunts);
    if (a.quest && b.quest) { a.quest.great += b.quest.great; a.quest.ok += b.quest.ok; a.quest.fail += b.quest.fail; }
    return a;
  }
  // 行動力を1つ使って、その場で修行か依頼を1回する
  // opts（省略可）：{ worldMods, count }。count（1〜actionBatchMax）：修行・依頼・狩りをまとめてする回数。1回ずつ count 回したのと同じで、
  //   戦いに敗れた・亡くなったら（狩りは逃げ帰ったときも＝体調が下がったままなので）そこで止まる（戻り値の result.count ＝ した回数、result.asked ＝ 頼んだ回数）
  function spendAction(state, policyId, nowMs, rng, opts) {
    if (!state.alive) throw new Error('character is dead');
    var p = getPolicy(policyId);
    if (!p) throw new Error('unknown policy: ' + policyId);
    if (!policyAllowed(state, p)) throw new Error('policy not allowed for this path: ' + policyId);
    if (!p.action) throw new Error('policy cannot be used as an action: ' + policyId);
    if (p.action === 'tower' && !canClimbTower(state)) throw new Error('cannot climb the tower: ' + towerBlockReason(state));
    if (p.action === 'hunt') {
      if (!combatReady()) throw new Error('combat modules are not loaded');
      if (!canHunt(state)) throw new Error('cannot hunt: ' + huntBlockReason(state));
      if (opts && opts.area && HUNT.areaOrder.indexOf(opts.area) < 0) throw new Error('unknown area: ' + opts.area);
    }
    var ap = actionPointsAt(state.actionPoints, nowMs);
    if (ap.points < 1) throw new Error('no action points (next at ' + ap.nextRecoveryMs + ')');
    var cnt = opts && opts.count !== undefined && opts.count !== null ? opts.count : 1;
    if (!(typeof cnt === 'number' && cnt >= 1 && cnt <= PLAY_TUNING.actionBatchMax && Math.round(cnt) === cnt)) throw new Error('count must be 1-' + PLAY_TUNING.actionBatchMax);
    if (cnt > 1 && p.action !== 'train' && p.action !== 'request' && p.action !== 'hunt') throw new Error('count is only for training, requests and hunting');
    var s = cloneState(state), res = null;
    for (var i = 0; i < cnt; i++) {
      if (i && actionPointsAt(s.actionPoints, nowMs).points < 1) break;
      usePointMut(s, actionPointsAt(s.actionPoints, nowMs));
      var one = applyActionsMut(s, p, 1, rng, worldModsAt(opts && opts.worldMods, nowMs, s.continent), { area: opts && opts.area, stage3: opts && opts.stage3, nowMs: nowMs });
      res = res ? addActionResult(res, one) : one;
      if (one.died || one.defeated) break;
      if (p.action === 'hunt' && (!canHunt(s) || (one.hunts || []).some(function (x) { return x.outcome === 'fled'; }))) break;
    }
    if (cnt > 1) res.asked = cnt;
    return { state: s, result: res, actionPoints: actionPointsAt(s.actionPoints, nowMs) };
  }
  function resolvePending(state, uid, optionIndex, rng) {
    var s = cloneState(state);
    var r = resolvePendingMut(s, uid, optionIndex, rng);
    return { state: s, result: r };
  }
  function autoResolveExpired(state, nowMs, rng) {
    var s = cloneState(state);
    var r = autoResolveExpiredMut(s, nowMs, rng);
    return { state: s, resolved: r };
  }
  // 画面・通知用のデータ（通知を送るのはサーバー・画面の仕事）
  function getPlayStatus(state, nowMs) {
    var ap = actionPointsAt(state.actionPoints, nowMs);
    return {
      alive: state.alive, actionPoints: ap.points, maxActionPoints: ap.max, nextRecoveryMs: ap.nextRecoveryMs, fullAtMs: ap.fullAtMs,
      // 12-24 スタミナなし：actionUnlimited が true なら画面は行動力を出さない。worldShare：今日、世界を動かした回数と上限
      actionUnlimited: !!PLAY_TUNING.actionUnlimited, actionBatchMax: PLAY_TUNING.actionBatchMax,
      worldShare: { used: worldDayOf(state, nowMs).used, max: PLAY_TUNING.worldActionsPerDay },
      huntBatchMax: PLAY_TUNING.actionBatchMax, heal: healStatus(state, nowMs), // 12-24：狩りのまとめて・瀕死の治療
      pending: (state.pendingList || []).map(function (x) {
        return { uid: x.uid, id: x.id, title: x.title, text: x.text, options: x.options.slice(), age: x.age, year: x.year,
          arisenAtMs: x.arisenAtMs, expiresAtMs: x.expiresAtMs, msLeft: Math.max(0, x.expiresAtMs - nowMs) };
      }),
      policy: effectivePolicy(state), availablePolicies: policiesFor(state).map(function (p) { return p.id; }),
      quests: RANK_QUESTS.on ? questStatus(state) : undefined, questTier: RANK_QUESTS.on ? ownQuestTier(state) : undefined, // 12-24 依頼と修行の段
      afterDeath: state.afterDeath || DEFAULT_AFTER_DEATH, gameYearProgress: gameYearProgress(nowMs),
      tower: towerStatus(state),
      // 段階②（12-20）：作戦・狩りに出られるか（狩り場ごとの見込みはサーバーが出来事を見て足す）
      strategy: strategyOf(state), canHunt: canHunt(state), huntBlockedBy: combatReady() ? huntBlockReason(state) : 'not_loaded'
    };
  }

  // 進める年数。state.clock.lastMs があればそこから（前回の続き。fromMs は使わない）、なければ fromMs から。
  // 年の切れ目（日本時間 0・8・16時）を越えた数だけ進むので、何回に分けて呼んでも1日でちょうど3年になる。
  function spanStart(s, fromMs) {
    var start = s.clock && typeof s.clock.lastMs === 'number' ? s.clock.lastMs : fromMs;
    if (typeof start !== 'number' || !isFinite(start)) throw new Error('fromMs is required when state has no clock');
    return start;
  }
  function setClock(s, toMs) { s.clock = { lastMs: toMs, yearIndex: gameYearIndex(toMs), yearProgress: gameYearProgress(toMs) }; }

  /*
   * ログアウト中のまとめ計算（開いたときにサーバーが呼ぶ）。入力の state は変えない。
   * opts = { growthMult（既定 OFFLINE_GROWTH_MULT）, worldMods（倍率か関数 (ms, 大陸id) => 倍率）, inheritanceConfig など nextLife に渡すもの }
   * 戻り値 { state, report: { mode, fromMs, toMs, yearsAdvanced, events, characters, characterChanged, nextLives } }
   * ⚠ ログイン中に亡くなったまま閉じた場合も、最初の年の切れ目で事前の設定どおりに次の人生へ進める（解釈）。
   */
  function advanceOfflineSpan(state, fromMs, toMs, rng, opts) {
    opts = opts || {};
    var s = cloneState(state);
    var startMs = spanStart(s, fromMs);
    var years = Math.max(0, gameYearsBetween(startMs, toMs));
    var mult = typeof opts.growthMult === 'number' ? opts.growthMult : OFFLINE_GROWTH_MULT;
    var firstIdx = gameYearIndex(startMs);
    var events = [], chars = [], nextLives = [];
    var before = abilitySnap(s), ageFrom = s.alive ? s.age : s.deathAge;
    if (s.alive && s.pendingEvent && years > 0) {
      // 遊んでいる途中で止まっていた選択肢（古い形式）は自動で選ぶ
      var ev0 = EVENT_BY_ID[s.pendingEvent.id], i0 = autoOptionIndex(s, rng);
      resolveEventMut(s, s.pendingEvent.id, i0, rng);
      events.push(eventRecord(s, 'auto_choice', ev0.title + '：「' + ev0.options[i0].label + '」を自動で選んだ。', { eventId: ev0.id, label: ev0.options[i0].label }));
    }
    function toNextLife(atMs) {
      chars.push(charRecord(s, before, ageFrom));
      var nx = autoNextLife(s, s.afterDeath, rng, opts);
      carryPlayState(s, nx.state);
      nextLives.push({ mode: nx.mode, reason: nx.reason, childId: nx.childId, atMs: atMs });
      events.push(eventRecord(nx.state, 'next_life', nx.mode === 'descendant' ? '子孫（' + nx.state.name + '）として次の人生が始まった。'
        : (nx.mode === 'orphan_rebirth' ? '継ぐ子がいなかったため、孤児として生まれ変わった。' : '新しい命として生まれ変わった。'),
        { mode: nx.mode, reason: nx.reason, childId: nx.childId }));
      s = nx.state;
      // 新しい人生で保留になっている成人の儀は、ログアウト中なので自動で選ぶ
      if (s.alive && s.pendingEvent) {
        var evp = EVENT_BY_ID[s.pendingEvent.id], ip = autoOptionIndex(s, rng);
        resolveEventMut(s, s.pendingEvent.id, ip, rng);
        events.push(eventRecord(s, 'auto_choice', evp.title + '：「' + evp.options[ip].label + '」を自動で選んだ。', { eventId: evp.id, label: evp.options[ip].label }));
      }
      before = abilitySnap(s); ageFrom = s.alive ? s.age : s.deathAge;
    }
    for (var y = 1; y <= years; y++) {
      var bMs = yearStartMs(firstIdx + y);
      if (!s.alive) toNextLife(bMs); // ログイン中に亡くなったまま閉じていた場合
      autoResolveExpiredMut(s, bMs, rng, events);
      var b = snapOf(s);
      policyYearMut(s, rng, 'offline', mult, bMs, events, worldModsAt(opts.worldMods, bMs, s.continent), stage3CtxAt(opts.stage3, bMs, s));
      collectEvents(s, b, events);
      // 亡くなったら、その年の切れ目で事前の設定どおり次の人生へ（新しい人生は0歳から、次の年の切れ目で進む）
      if (!s.alive) toNextLife(bMs);
    }
    if (s.alive) autoResolveExpiredMut(s, toMs, rng, events);
    setClock(s, toMs);
    chars.push(charRecord(s, before, ageFrom));
    return { state: s, report: { mode: 'offline', fromMs: startMs, toMs: toMs, yearsAdvanced: years, events: events,
      characters: chars, characterChanged: chars.length > 1, nextLives: nextLives } };
  }

  /*
   * ログイン中の時間を進める（画面を開いている間、年の切れ目ごとに呼ぶ）。入力の state は変えない。
   * 選択肢は保留の一覧へ（1年で自動）。亡くなったらそこで止まり、次の人生はプレイヤーが選ぶ（今までどおり）。
   * 戻り値 { state, yearsAdvanced, died, events, pending }
   */
  function advanceOnlineSpan(state, fromMs, toMs, rng, opts) {
    opts = opts || {};
    var s = cloneState(state);
    var startMs = spanStart(s, fromMs);
    var years = Math.max(0, gameYearsBetween(startMs, toMs));
    var mult = typeof opts.growthMult === 'number' ? opts.growthMult : PLAY_TUNING.onlineGrowthMult;
    var firstIdx = gameYearIndex(startMs), events = [], run = 0;
    if (s.alive && s.pendingEvent && years > 0) deferPendingMut(s, startMs, rng); // 古い形式の止まった選択肢は保留の一覧へ
    for (var y = 1; y <= years && s.alive; y++) {
      var bMs = yearStartMs(firstIdx + y);
      autoResolveExpiredMut(s, bMs, rng, events);
      var b = snapOf(s);
      policyYearMut(s, rng, 'online', mult, bMs, events, worldModsAt(opts.worldMods, bMs, s.continent), stage3CtxAt(opts.stage3, bMs, s));
      collectEvents(s, b, events);
      run++;
    }
    if (s.alive) autoResolveExpiredMut(s, toMs, rng, events);
    setClock(s, toMs);
    return { state: s, yearsAdvanced: run, died: !s.alive, events: events, pending: (s.pendingList || []).slice() };
  }

  /* ===================================================================
   * 全自動の一生
   * =================================================================== */
  function runLife(opts, seed, options) {
    var rng = (seed && typeof seed === 'object') ? seed : createRng(seed === undefined ? 1 : seed);
    var state = createCharacter(opts, rng);
    var guard = 0;
    var yopts = options && options.spouseQuality ? { spouseQuality: options.spouseQuality } : undefined;
    while (state.alive && guard++ < 2000) {
      var pe = advanceYearMut(state, autoChoice(state, rng), rng, yopts);
      if (pe) resolveEventMut(state, pe.id, autoOptionIndex(state, rng), rng);
    }
    var ev = evaluateRank(state, options && options.thresholds);
    if (state.alive) throw new Error('life did not end');
    addLog(state, '評価：' + ev.rank + '（' + ev.score.toFixed(1) + '点）');
    return { state: state, evaluation: ev };
  }
  // 作ってある state（子孫・転生のキャラなど）から全自動で一生を終える（state を直接書き換える。シミュレーション用）
  function runLifeFromMut(state, rng, options) {
    var yopts = options && options.spouseQuality ? { spouseQuality: options.spouseQuality } : undefined;
    var guard = 0;
    while (state.alive && guard++ < 2000) {
      var pe = advanceYearMut(state, autoChoice(state, rng), rng, yopts);
      if (pe) resolveEventMut(state, pe.id, autoOptionIndex(state, rng), rng);
    }
    if (state.alive) throw new Error('life did not end');
    var ev = evaluateRank(state, options && options.thresholds);
    addLog(state, '評価：' + ev.rank + '（' + ev.score.toFixed(1) + '点）');
    return { state: state, evaluation: ev };
  }

  /* ===================================================================
   * 段階② バッチ2（2026-12-20）：流派と属性の技能・師匠（src/schools.js）・進化と希少種族（src/evolution.js）のつなぎ込み
   * - どちらのモジュールもないとき（画面が engine.js だけを読む今の形など）は、何もしない（今までと同じ）。
   * - 乱数：進化の判定・希少種族の生まれは、本筋の乱数を使わない（キャラごと・年ごとに決まった別の乱数 sideRng）。
   *   こうすると、進化しない人の流れは前と1つも変わらない。
   * - 本人の決まり（plan-shared-world.md）：子孫は段位・技能の段階を −2、進化は「親と一緒に進化した」ことにして同じ段、
   *   種族が違う子は子の種族の同じ段（どちらの道かは子が選ぶ）。転生は進化を失うが次の人生で候補になりやすい。
   *   希少種族は生まれ・転生でごくまれに出て、受けるかは本人が選ぶ（⚠10）。師弟の関係は亡くなると終わる。師匠は武と魔で最大2人。
   *   属性の技能は、その属性の魔の流派の中でだけ伸びる。進化しても基本の種族の力は残る。
   * - 師匠への謝礼：ネームドNPC → その大陸の金庫（帳簿 'masterFee'）。⚠ 設計では「その大陸の塔を持つギルドの資産」だが、
   *   ギルドの資産は段階③なので、それまでは大陸の金庫に入れる。プレイヤーの師匠 → state.masterDues にためて、サーバーが師匠に渡す。
   * =================================================================== */
  function schoolsMod() { return mod2('schools'); }
  function evolutionMod() { return mod2('evolution'); }
  function hashStr(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  // キャラごとの別の乱数の種（最初に使ったときに、変わらない値から作って state.sideSeed に覚える）
  function sideSeedOf(state) {
    if (typeof state.sideSeed !== 'number') {
      state.sideSeed = hashStr(['side', state.playerName || '', state.name, state.familyName, state.birthYear, state.lifeNumber || 1,
        state.generation || 1, state.sex, state.race, state.continent, state.lifespan, JSON.stringify(state.talents || {})].join('|'));
    }
    return state.sideSeed;
  }
  function sideRng(state, label) { return createRng(hashStr(sideSeedOf(state) + '|' + label + '|' + state.age)); }

  // 今の姿の固有の力（kind を渡すと、その種類のときだけ）。進化していない・モジュールがないときは null
  function evolutionPower(state, kind) {
    var EV = evolutionMod();
    if (!EV || !state || !state.evolution) return null;
    return EV.powerOf(state, kind);
  }
  // 伸びの倍率 { 能力id: 倍率 }：流派の修行（+15%、師匠がいれば +10%）× 進化の道の2能力（+10% / +20%）・探求者（全部 +10% / +20%）
  function stage2GrowthMults(state) {
    var SC = state.schools ? schoolsMod() : null, EV = state.evolution ? evolutionMod() : null, out = null, k;
    if (SC) { var a = SC.trainingMultipliers(state); for (k in a) { out = out || {}; out[k] = a[k]; } }
    if (EV) { var b = EV.growthMultsFor(state.evolution); for (k in b) { out = out || {}; out[k] = (out[k] || 1) * b[k]; } }
    // 吸血鬼：光の大陸（アルディア）では伸びが2割少ない（evolution.js の力の説明）
    if (EV && state.evolution.rare === 'vampire' && state.continent === 'aldia') {
      out = out || {};
      ABILITY_IDS.forEach(function (id) { out[id] = (out[id] || 1) * 0.8; });
    }
    return out;
  }
  // 戦いに効く進化の力。{ strength: 全部の能力に足す値, damageCut: 受ける傷を減らす割合, name }
  //   opts.context：'tower' / 'wild' / 'duel'、opts.foeFamily：相手の系統（白き翼は不死・異形にだけ）
  function evolutionBattleBonus(state, opts) {
    var out = { strength: 0, damageCut: 0, name: null }, p = evolutionPower(state);
    if (!p) return out;
    var ctx = opts && opts.context, fam = opts && opts.foeFamily;
    if (p.kind === 'dragonStrength' || p.kind === 'gravityStrength') out.strength = p.value;          // 竜の血・重き一撃
    else if (p.kind === 'soloStrength' && (ctx === 'tower' || ctx === 'wild')) out.strength = p.value; // 月下の狩り（一人で戦うとき：塔・狩り）
    else if (p.kind === 'holyStrength' && (fam === 'undead' || fam === 'aberrant')) out.strength = p.value; // 聖なる羽
    else if (p.kind === 'damageCut') out.damageCut = p.value;                                         // 不動の盾（鉄壁）
    if (out.strength || out.damageCut) out.name = p.name;
    return out;
  }
  // 寿命が延びた進化の人の子の寿命の倍率（進化④：子も生まれたときから同じ倍率）。family.js（プレイヤー同士の夫婦の子）も使う
  function newbornLifespanMultOf(state) {
    var EV = evolutionMod();
    return EV && state && state.evolution ? EV.newbornLifespanMult(state) : 1;
  }
  // 師匠に渡すもの（プレイヤーの師匠だけ）：謝礼の銀貨と功績。サーバーが師匠のキャラに渡して消す
  function masterDueMut(state, ref, kind, silver, merit) {
    var D = state.masterDues || (state.masterDues = {});
    var d = D[ref] || (D[ref] = { kind: kind, silver: 0, merit: 0 });
    d.silver = Math.round((d.silver + silver) * 100) / 100;
    d.merit = Math.round((d.merit + merit) * 1000) / 1000;
  }
  // 希少種族と目覚める系統（流派の希少系統。吸血鬼は系統なし）
  var RARE_AWAKENING = { time_walker: 'time', giant: 'gravity', between: 'space', starborn: 'fate' };
  function syncAwakenedMut(state) {
    var SC = schoolsMod();
    if (!SC) return;
    var e = state.evolution, el = e && e.rare ? (RARE_AWAKENING[e.rare] || null) : null;
    if (!el && !(state.schools && state.schools.awakened)) return;
    var sc = SC.schoolsOf(state);
    sc.awakened = el;
    // 目覚めが消えたら、希少系統の流派からは外れる（技能の値は残る）
    if (sc.magic && SC.getSchool(sc.magic.id).rare && SC.getSchool(sc.magic.id).element !== el) {
      state.schools = sc;
      sc = SC.leave(state, 'magic').state.schools;
    }
    state.schools = sc;
  }

  /* ---- 1年ごと（advanceYearMut の中、伸びのすぐあと） ---- */
  function stage2YearMut(state, sh, k, opts) {
    if (state.schools) { var SC = schoolsMod(); if (SC) schoolYearMut(state, sh, k, SC); }
    // 進化の判定は大人（成人の儀のあと）だけ。子に移るときの追いつき計算（noDeath）ではしない（親の進化を当てはめるため）
    if (state.path && !(opts && opts.noDeath)) { var EV = evolutionMod(); if (EV) evolutionYearMut(state, EV); }
  }
  function schoolYearMut(state, sh, k, SC) {
    var r = SC.yearEnd(state, { k: k, train: sh.train });
    state.schools = r.state.schools;
    r.stageUps.forEach(function (u) {
      addLog(state, SC.getSchool(u.schoolId).name + 'の段位が「' + u.stageName + '」に上がった。');
      var m = state.schools.masters[u.kind];
      if (m && m.kind === 'player') masterDueMut(state, m.ref, u.kind, 0, SC.meritForStageUp());
    });
    // 師匠への謝礼（ゲーム1年ごと）。払えないときは師弟の関係が終わる
    ['martial', 'magic'].forEach(function (kind) {
      var m = state.schools.masters[kind];
      if (!m) return;
      var fee = SC.masterFee(m);
      if (!(fee > 0)) return;
      if (state.money < fee) {
        state.schools = SC.endApprenticeship(state, kind).state.schools;
        addLog(state, '謝礼が払えず、師匠のもとを離れた。');
        if (m.kind === 'player') masterDueMut(state, m.ref, kind, 0, 0); // サーバーが師匠の弟子の一覧から外す印
        return;
      }
      state.money = Math.round((state.money - fee) * 100) / 100;
      if (m.kind === 'npc') ledgerAddMut(state, m.continent || state.continent, 'in', 'masterFee', fee);
      else masterDueMut(state, m.ref, kind, fee, 0);
    });
  }
  function evolutionYearMut(state, EV) {
    var cands = EV.candidates(state);
    if (!cands.length) return;
    var r = EV.checkYearMut(state, sideRng(state, 'evo'));
    if (!r.changed) return;
    state.evolutionChoice = null;
    if (r.kind === 'tier1') {
      // 両方の道の候補だったとき：先に当たった道で進化し、そのあと本人が選び直せる（⚠ 解釈。evolution_choose_path）
      var paths = cands.filter(function (c) { return c.kind === 'tier1'; }).map(function (c) { return c.to.path; });
      if (paths.length > 1) state.evolutionChoice = { tier: 1, options: paths, reason: 'both', chosen: r.to.path };
    }
    syncAwakenedMut(state);
  }

  /* ---- 生まれ・子孫・転生 ---- */
  // 希少種族として生まれるか（とてもまれ）。当たったら「受けるか」を本人に聞く（state.rareOffer）。memory = 前世の進化の記録
  function rollRareOfferMut(state, memory) {
    var EV = evolutionMod();
    if (!EV) return;
    var id = EV.rollBirthRare(sideRng(state, 'rare-birth'), { memory: memory || null });
    if (!id) return;
    state.rareOffer = { rare: id, age: state.age };
    addLog(state, '生まれつき、希少種族「' + EV.getRare(id).name + '」の力が眠っている。目覚めさせるかは自分で決められる。');
  }
  function stage2DescendantMut(st, dead, child) {
    var EV = evolutionMod(), SC = schoolsMod();
    // 進化（流派より先：希少種族を受け継ぐと希少系統に目覚めるので、流派の所属がそのまま残る）
    if (EV && dead.evolution && (dead.evolution.tier || dead.evolution.rare)) {
      var d = EV.descendantEvolution(dead.evolution, st.race);
      var born = child && typeof child.lifespanMult === 'number' ? child.lifespanMult : 1;
      EV.applyDescendantMut(st, dead, null, { keepLifespan: true });
      // 寿命：生まれたときの倍率（born）から、今の姿の倍率へ（残りの寿命に）。⚠ 若返りはしない
      var target = EV.lifespanMultFor(st.evolution);
      if (target !== born && st.lifespan) st.lifespan = Math.max(st.age + 1, Math.round(st.age + Math.max(0, st.lifespan - st.age) * target / born));
      if (d.needsChoice) st.evolutionChoice = { tier: d.tier, options: d.options.map(function (o) { return o.path; }), reason: 'descendant', chosen: st.evolution.path };
      syncAwakenedMut(st);
    } else if (EV) st.evolutionMemory = null;
    if (SC && dead.schools) st.schools = SC.descendant(dead, st).schools;
    if (st.schools) syncAwakenedMut(st);
  }
  function stage2RebirthMut(st, dead, share) {
    var EV = evolutionMod(), SC = schoolsMod();
    if (EV) EV.applyRebirthMut(st, dead);
    if (SC && dead.schools) st.schools = SC.rebirth(dead, st, share).schools;
    rollRareOfferMut(st, EV ? EV.rebirthMemory(dead) : null);
  }

  /* ===================================================================
   * 段階③ まとまり①（工程11、12-20）：一般職業・大陸の移動・税・世界の点・ギルドへの納め
   *   どれも stage3On(state)（モジュールがあり、キャラに印 stage3Mark がある）のときだけ動く。
   *   乱数は sideRng（本筋の乱数を使わない）→ 段階③を外しても、段階②までの人生の流れは1つも変わらない。
   *   サーバーが渡す文脈 s3（opts.stage3）：{ guildId, guildOwnerKind（'npc'|'player'）, duesRate, taxRates: { 大陸: { playerTax } },
   *     lastSeenMs（最後に開いた時刻。眠っているかに使う）, sleepAfterMs }。1年ごとに engine が { bMs, mode, sink } を足す。
   *   キャラに足す欄：prof（professions.js の形）・travel（travel.js の形＋ freeMoveUsed・expiredNoticed）・lineageId（家系）・
   *     tax（{ lastMs, paidTotal }）・guildLedger（{ ギルドid: { dues, toll } }、サーバーがギルド資産へ入れて消す）・
   *     stage3Points（{ 大陸: { request, monster, donation } }、サーバーが世界情勢に入れて消す）・profQuestOffer（来た昇格の依頼）
   * =================================================================== */
  // 印：1＝まとまり①の欄（職業・通行証・家系・税）、2＝まとまり②（素材を crafting.js の形に。12-20）、
  //   3＝まとまり③（勢力・懸賞金 factions・雇っている護衛 guards・襲撃の歯止め raidLog。12-20）、
  //   4＝まとまり④（闘技大会の設定 tournament：{ entered（null＝既定の「出る」）, strategy（null＝決闘の作戦） }。12-20）。古いキャラは足りない分だけ1回ずつ足す
  var STAGE3_MARK = 4;
  var STAGE3_TUNING = {
    sleepAfterMs: 14 * 24 * 3600 * 1000, // 眠っている人（現実2週間ひらいていない）は税なし（tax.js ★税4）・塔の点なし（tower-war.js）
    // まとまり②（12-20 ★仮決め）：塔の点「依頼」は、依頼の方針で1年まるごと過ごすと1つ（sim/stage3/tower-war.js の「ふつうの人 1日3つ」＝1年1つ）。
    //   行動力1回の依頼は、その1回の時間の分（actionGrowthRatio 年）だけ数える。⚠ 仮
    towerQuestsPerYear: 1
  };
  function needMod3(name) { var m = mod3(name); if (!m) throw new Error('stage3 module is not loaded: ' + name); return m; }
  function s3err(reason, message) { var e = new Error(message || reason); e.code = reason; return e; }
  function stage3CtxAt(src, ms, s) {
    if (!src) return null;
    return typeof src === 'function' ? src(ms, s) : src;
  }
  // 古いキャラに段階③の欄を足す（1回だけ。印 stage3Mark）。opts.lineageId：家系の id（サーバーが最初の人生のキャラid を渡す）
  function migrateStage3Mut(s, opts) {
    if (!stage3Ready() || !s || (s.stage3Mark || 0) >= STAGE3_MARK) return false;
    if (!s.stage3Mark) {
      var PR = mod3('professions'), TV = mod3('travel');
      s.prof = s.prof ? PR.normalizeProf(s.prof) : PR.emptyProf();
      if (!s.prof.trait) s.prof.trait = PR.rollTrait(sideRng(s, 'prof-trait'));
      var fm = !!(s.travel && s.travel.freeMoveUsed);
      s.travel = TV ? TV.normalizeTravel(s.travel) : { passport: null, reissueOnly: false };
      s.travel.freeMoveUsed = fm;
      if (s.lineageId === undefined) s.lineageId = opts && opts.lineageId ? opts.lineageId : null;
      if (!s.tax) s.tax = { lastMs: null, paidTotal: 0 };
    }
    stage3MaterialsMut(s); // まとまり②：素材の形を crafting.js の形に（1回だけ）
    if ((s.stage3Mark || 0) < 3) stage3FactionsInitMut(s); // まとまり③：勢力の欄（1回だけ。もう持っていれば形だけそろえる）
    if ((s.stage3Mark || 0) < 4) s.tournament = normalizeTournamentSettings(s.tournament); // まとまり④：闘技大会の設定（1回だけ）
    s.stage3Mark = STAGE3_MARK;
    return true;
  }
  // まとまり③：勢力（factions.js の形）・雇っている護衛の約束（guard.js の contract の並び）・襲撃と捕まえる歯止め
  function emptyRaidLog() { return { day: null, raids: 0, hunts: 0, seizes: 0, lastByTarget: {}, protectedUntilMs: null, huntProtectedUntilMs: null }; }
  function stage3FactionsInitMut(s) {
    var F = mod3('factions');
    s.factions = F ? F.normalizeState(s.factions) : (s.factions || null);
    if (!Array.isArray(s.guards)) s.guards = [];
    if (!s.raidLog || typeof s.raidLog !== 'object') s.raidLog = emptyRaidLog();
  }
  // まとまり④：闘技大会の設定（出る/出ない・大会だけの作戦）。entered null は tournament.js の既定（★決12「出る」）
  function normalizeTournamentSettings(t) {
    var o = t && typeof t === 'object' ? t : {};
    var st = o.strategy && typeof o.strategy === 'object' ? o.strategy : null;
    return { entered: typeof o.entered === 'boolean' ? o.entered : null,
      strategy: st ? { style: st.style === undefined || st.style === 'auto' ? null : st.style, fleeAt: typeof st.fleeAt === 'number' ? clamp(st.fleeAt, 0, 0.9) : null } : null };
  }
  // 設定を変える（写しを返す）。p：{ enter: true|false, strategy: { style, fleeAt } | null（null で決闘の作戦に戻す） }
  function setTournamentSettings(state, p) {
    var C = mod2('combat');
    var s = cloneState(state), t = normalizeTournamentSettings(s.tournament);
    p = p || {};
    if (p.enter !== undefined) { if (typeof p.enter !== 'boolean') throw s3err('bad_args', 'enter must be true or false'); t.entered = p.enter; }
    if (p.strategy !== undefined) {
      if (p.strategy === null) t.strategy = null;
      else {
        if (typeof p.strategy !== 'object') throw s3err('bad_args', 'strategy must be an object');
        var style = p.strategy.style === undefined || p.strategy.style === 'auto' || p.strategy.style === null ? null : String(p.strategy.style);
        if (style && C && C.STYLES && C.STYLES.map(function (x) { return x.id; }).indexOf(style) < 0) throw s3err('bad_args', 'unknown style');
        var fa = p.strategy.fleeAt;
        if (fa !== undefined && fa !== null && !(typeof fa === 'number' && isFinite(fa))) throw s3err('bad_args', 'fleeAt must be a number');
        t.strategy = { style: style, fleeAt: typeof fa === 'number' ? clamp(fa, 0, 0.9) : null };
      }
    }
    s.tournament = t;
    return { state: s, settings: t };
  }
  // 大会に出る設定か（null は tournament.js の既定）
  function tournamentEntered(state) {
    var T = mod3('tournament'), t = normalizeTournamentSettings(state && state.tournament);
    return typeof t.entered === 'boolean' ? t.entered : !!(T ? T.TUNING.defaultEntered : true);
  }
  // 魔王軍の人のプレイヤーとの戦いの倍率（factions.js の demonPvpBuff。★襲9）。魔王軍でなければ 1
  function demonPvpMult(state) {
    if (!stage3On(state) || !isFactionMember(state, 'demon')) return 1;
    var F = mod3('factions');
    return F ? 1 + F.perks(state.factions).demonPvpBuff : 1;
  }
  /*
   * まとまり④：戦いの札（総力戦の守り手・闘技大会・プレイヤーの魔王に使う。サーバーが表 septinent_combat_cards に写す）
   *   opts.use：'tournament'（大会の作戦があればそれ、なければ決闘の作戦）| 'duel'（決闘の作戦）。opts.strategy：今回だけの作戦
   *   返す：{ combatant（combat.js の戦う者。魔王軍の倍率はかけない）, pvpMult（魔王軍の倍率。使う側がかける）, power（combatRating。並べる目安） }
   *   段階②のモジュールがなければ null
   */
  function combatCard(state, opts) {
    var C = mod2('combat');
    if (!C || !state || !state.abilities) return null;
    var use = opts && opts.use === 'duel' ? 'duel' : 'tournament';
    var st = duelStrategyOf(state), t = use === 'tournament' && state.tournament ? normalizeTournamentSettings(state.tournament).strategy : null;
    if (t) { if (t.style !== null) st.style = t.style; if (typeof t.fleeAt === 'number') st.fleeAt = t.fleeAt; }
    // opts.strategy：今回だけの作戦（総力戦・魔王への挑戦。決闘の strategyOverride と同じ形）
    var ov = opts && opts.strategy && typeof opts.strategy === 'object' ? opts.strategy : null;
    if (ov) { if (ov.style !== undefined) st.style = ov.style === 'auto' ? null : ov.style; if (typeof ov.fleeAt === 'number') st.fleeAt = clamp(ov.fleeAt, 0, 0.9); }
    var tmp = {};
    Object.keys(state).forEach(function (k) { tmp[k] = state[k]; });
    tmp.strategy = { style: st.style, fleeAt: st.fleeAt };
    var c = playerCombatant(tmp, { context: 'duel' });
    if (!c) return null;
    c = JSON.parse(JSON.stringify(c));
    return { combatant: c, pvpMult: Math.round(demonPvpMult(state) * 10000) / 10000, power: Math.round(C.combatRating(c) * 100) / 100 };
  }
  // 札の戦う者に倍率をかけた写し（魔王軍の pvpMult など）
  function scaleCardCombatant(c, mult) {
    var b = JSON.parse(JSON.stringify(c));
    if (!(mult > 0) || mult === 1 || !b.abilities) return b;
    Object.keys(b.abilities).forEach(function (id) { b.abilities[id] = Math.round(b.abilities[id] * mult * 10) / 10; });
    return b;
  }
  // 素材を crafting.js の形 { stacks } に直す（8章2番）。engine の前の形（beast_2・rare_time_3・boss_aldia_mane）を読み替える。
  //   読めないかぎ（あれば）は捨てずに materialsUnknown に残す
  function stage3MaterialsMut(s) {
    var CR = mod3('crafting');
    if (!CR || !s.materials) return;
    var keys = Object.keys(s.materials);
    if (keys.length === 1 && keys[0] === 'stacks') return;
    var r = CR.fromEngineMaterials(s.materials);
    s.materials = r.inv;
    var uk = Object.keys(r.unknown);
    if (uk.length) { var U = s.materialsUnknown || (s.materialsUnknown = {}); uk.forEach(function (k) { U[k] = (U[k] || 0) + r.unknown[k]; }); }
  }
  function migrateStage3(state, opts) {
    var s = cloneState(state), ch = migrateStage3Mut(s, opts);
    return { state: ch ? s : state, changed: ch };
  }
  // 職業があるときの「仕事の能力の値」：本業（なければ今の bestWork の値）＋副業の分。どちらも 関係する能力 × 階級の収入の倍率
  function stage3WorkValue(state) {
    if (!stage3On(state) || !state.prof) return null;
    var p = state.prof;
    if (!p.main && !p.side) return null;
    var PR = mod3('professions'), v = 0;
    if (p.main && p.records[p.main]) v += PR.relatedValue(p.main, state.abilities) * PR.rankEffects(p.records[p.main].rank, 'main').incomeMult;
    else v += bestWork(state).value;
    if (p.side && p.records[p.side]) v += PR.relatedValue(p.side, state.abilities) * PR.rankEffects(p.records[p.side].rank, 'side').incomeMult;
    return { value: v };
  }
  function guildLedgerAddMut(state, guildId, kind, amount) {
    if (!(amount > 0) || !guildId) return;
    var G = state.guildLedger || (state.guildLedger = {});
    var g = G[guildId] || (G[guildId] = {});
    g[kind] = Math.round(((g[kind] || 0) + amount) * 100) / 100;
  }
  // 職業の収入の納め（ギルドに入っている人だけ）。income はその年（その依頼）の仕事の稼ぎ。率はギルドの持ち主が決めた率（NPCは5%）
  function stage3DuesMut(state, income, s3) {
    if (!s3 || !s3.guildId || !(income > 0)) return 0;
    var GI = mod3('guildIncome');
    if (!GI) return 0;
    var d = GI.dues(income, { guildId: s3.guildId, owner: { kind: s3.guildOwnerKind === 'player' ? 'player' : 'npc' }, duesRate: typeof s3.duesRate === 'number' ? s3.duesRate : null });
    var amt = Math.min(d.amount, Math.floor(Math.max(0, state.money)));
    if (!(amt > 0)) return 0;
    state.money = Math.round((state.money - amt) * 100) / 100;
    guildLedgerAddMut(state, s3.guildId, 'dues', amt);
    return amt;
  }
  // 世界情勢の点（依頼・魔物退治・寄付）。サーバーが world-state の applyAction に入れて消す
  function stage3PointsMut(state, kind, n) {
    if (!(n > 0)) return;
    var P = state.stage3Points || (state.stage3Points = {});
    var c = P[state.continent] || (P[state.continent] = {});
    c[kind] = Math.round(((c[kind] || 0) + n) * 100) / 100;
  }
  /* ---- まとまり②（12-20）：塔の点・塔を持つ得・職人 ---- */
  // 塔の点（tower-war.js の battle・quest・maze）。state.towerPoints = { 大陸: { battle, quest, maze, battleOff, questOff, mazeOff } }
  //   Off ＝ログアウト中の方針の分（サーバーが tower-war.js に offline で渡す＝0.7倍）。maze は「着いた一番上の階」（足さずに大きいほう）。
  //   ギルドに入っていない人・眠っている人（最後に開いてから現実14日）は点が入らない。サーバーが塔の争いに入れて消す
  function stage3TowerPointsMut(state, s3, kind, amount) {
    if (!s3 || !s3.guildId || !(amount > 0) || !mod3('towerWar')) return;
    var offline = s3.mode === 'offline';
    if (offline && typeof s3.lastSeenMs === 'number' && typeof s3.bMs === 'number' &&
      s3.bMs - s3.lastSeenMs >= (typeof s3.sleepAfterMs === 'number' ? s3.sleepAfterMs : STAGE3_TUNING.sleepAfterMs)) return;
    var T = state.towerPoints || (state.towerPoints = {});
    var c = T[state.continent] || (T[state.continent] = {});
    var key = offline ? kind + 'Off' : kind;
    if (kind === 'maze') c[key] = Math.max(c[key] || 0, Math.floor(amount));
    else c[key] = Math.round(((c[key] || 0) + amount) * 1e6) / 1e6;
  }
  // 依頼の方針の割合（0〜1）
  function requestShareOf(state) {
    return effectivePolicy(state).reduce(function (t, x) { var p = getPolicy(x.id); return t + (p && p.action === 'request' ? x.share / 100 : 0); }, 0);
  }
  // 塔を持つギルドの人の伸びの倍率（サーバーが s3.towerGrowth = { 大陸: 1.05 } を渡す。今いる大陸だけ）
  // 眠っている人（最後に開いてから現実14日）は狙われない（⚠7）。ログイン中はいつも起きている
  function stage3SleepOk(s3y) {
    if (!s3y || s3y.mode !== 'offline' || typeof s3y.lastSeenMs !== 'number' || typeof s3y.bMs !== 'number') return true;
    return s3y.bMs - s3y.lastSeenMs < (typeof s3y.sleepAfterMs === 'number' ? s3y.sleepAfterMs : STAGE3_TUNING.sleepAfterMs);
  }
  function stage3TowerGrowth(state, s3) {
    var g = s3 && s3.towerGrowth && s3.towerGrowth[state.continent];
    return typeof g === 'number' && g > 0 ? g : 1;
  }
  // 職人の文脈（crafting.js の ctx）
  function crafterCtx(state, slot, s3) {
    var p = state.prof, pid = p && p[slot], rec = pid && p.records[pid];
    if (!rec) return null;
    return { crafterId: s3 && s3.playerId ? s3.playerId : null, makerName: (state.familyName ? state.familyName + ' ' : '') + state.name,
      familyKey: state.lineageId || null, profId: pid, slot: slot, rank: rec.rank, abilities: state.abilities, trait: p.trait || null,
      raceId: state.race, continent: state.continent, reputationPoints: s3 && typeof s3.reputationPoints === 'number' ? s3.reputationPoints : 0 };
  }
  // 作る職の枠（本業を先に）
  function crafterSlotOf(state) {
    var CR = mod3('crafting'), p = state.prof;
    if (!CR || !p) return null;
    if (p.main && CR.isCrafter(p.main) && p.records[p.main]) return 'main';
    if (p.side && CR.isCrafter(p.side) && p.records[p.side]) return 'side';
    return null;
  }
  // できた品を持ち物へ（いっぱいなら店に売る。職人の品は買い叩かれる＝crafting.js の shopBuyValue）。工房の代金は金庫の帳簿へ（'craft'）
  function placeCraftedMut(state, r, s3) {
    var EQ = mod2('equipment'), CR = mod3('crafting');
    if (r.fee > 0) ledgerAddMut(state, state.continent, 'in', 'craft', r.fee);
    var rep = state.craftRep || (state.craftRep = { gain: 0, crafted: 0, best: 0 });
    rep.gain += r.reputationGain || 0; rep.crafted += 1; rep.best = Math.max(rep.best, r.quality || 0);
    if (EQ.equipmentOf(state).bag.length > HUNT.bagMax) {
      var it = EQ.findItem(state, r.item.uid);
      if (it) {
        var v = CR.shopBuyValue(it.item);
        var sr = EQ.sellItem(state, r.item.uid, { value: 0 }); // 銀貨は addMoney で（最高の持ち金も見る）
        state.equipment = sr.state.equipment; addMoney(state, v);
        ledgerAddMut(state, state.continent, 'out', 'shopBuyback', v);
        return { sold: v };
      }
    }
    return { sold: 0 };
  }
  // 1年ごと：集める職は1年に1回（★職人10、寿命の速さで伸び縮み）、作る職は方針「職人の仕事」の割合 × 3年に1つ（★職人11）
  function stage3CraftYearMut(state, s3) {
    var CR = mod3('crafting');
    if (!CR || !state.prof || !isAdult(state) || !state.alive) return;
    var p = state.prof, k = timeScale(state), M = state.craftMeter || (state.craftMeter = { gather: 0, craft: 0 });
    ['main', 'side'].forEach(function (slot) {
      var pid = p[slot];
      if (!pid || !CR.isGatherer(pid) || !p.records[pid]) return;
      M['gather_' + slot] = Math.round(((M['gather_' + slot] || 0) + k) * 1e9) / 1e9; // 足し算の小さな誤差で1回減らないように
      while (M['gather_' + slot] >= 1) {
        M['gather_' + slot] -= 1;
        var g = CR.gather(crafterCtx(state, slot, s3), sideRng(state, 'gather:' + slot + ':' + M['gather_' + slot]));
        if (g.ok && g.materials.length) state.materials = CR.addMaterials(state.materials, g.materials).inv;
      }
    });
    var slot2 = crafterSlotOf(state);
    var share = effectivePolicy(state).reduce(function (t, x) { return t + (x.id === CRAFT_POLICY.id ? x.share / 100 : 0); }, 0);
    if (!slot2 || !(share > 0)) return;
    M.craft = Math.min(1, Math.round((M.craft + share * CR.DEFAULTS.craftsPerYear * k) * 1e9) / 1e9);
    if (M.craft < 1) return;
    var EQ = mod2('equipment'), ctx = crafterCtx(state, slot2, s3), ab = abilitySnap(state);
    var tpl = EQ.bestTemplateFor(CR.slotFor(ctx.profId), ab, Math.max(1, CR.rankCap(ctx.rank))).template;
    var r = CR.craftToState(state, ctx, { templateId: tpl.id }, sideRng(state, 'craft'));
    if (!r.ok) return; // 素材か代金が足りない：たまったまま待つ（1つ分まで）
    M.craft -= 1;
    state.materials = r.state.materials; state.equipment = r.state.equipment; state.money = r.state.money;
    if (!r.success) return;
    var pl = placeCraftedMut(state, r, s3);
    addLog(state, EQ.itemName(r.item) + 'を作った（品質' + r.quality + '）。' + (pl.sold ? '持ち物がいっぱいなので店に売った（銀貨' + pl.sold + '）。' : ''));
    stage3Sink(s3, state, 'crafted', EQ.itemName(r.item) + 'を作った（品質' + r.quality + '）。', { quality: r.quality, sold: pl.sold || 0 });
  }

  // 昇格の依頼（ログイン中に来たとき）：保留の選択肢の一覧に入れる（1年で自動＝受ける。★仮決め 9章5番）
  var PROF_QUEST_EVENT = { id: 'prof_quest', title: '昇格の依頼', text: '', options: [
    { label: '受ける', auto: 1, effect: function (s, rng) { return answerProfQuestMut(s, true, rng); } },
    { label: '見送る', auto: 0, effect: function (s, rng) { return answerProfQuestMut(s, false, rng); } }
  ] };
  EVENT_BY_ID[PROF_QUEST_EVENT.id] = PROF_QUEST_EVENT; // ふつうの抽選（EVENTS）には入れない
  function answerProfQuestMut(s, accept, rng) {
    var o = s.profQuestOffer;
    s.profQuestOffer = null;
    if (!o) return '昇格の依頼はもう終わっていた。';
    if (!accept) return '昇格の依頼を見送った。また依頼が来るのを待つ。';
    var PR = mod3('professions');
    if (!PR || !s.prof) return '職業の仕組みが使えなかった。';
    var r = PR.attemptPromotionQuest(s.prof, o.profession, s.abilities, rng);
    if (!r.ok) return r.message;
    s.prof = r.prof;
    if (r.merit > 0) addAch(s, r.merit);
    return r.events.map(function (x) { return x.text; }).join('');
  }
  function offerQuestMut(state, q, bMs) {
    if (state.profQuestOffer) return;
    state.profQuestOffer = { profession: q.profession, rank: q.rank, name: q.name };
    state.pendingSeq = (state.pendingSeq || 0) + 1;
    if (!state.pendingList) state.pendingList = [];
    var at = typeof bMs === 'number' ? bMs : 0;
    state.pendingList.push({ uid: 'p' + state.pendingSeq, id: PROF_QUEST_EVENT.id, title: q.name, text: q.text, options: ['受ける', '見送る'],
      age: state.age, year: state.birthYear + state.age, arisenAtMs: at, expiresAtMs: at + PLAY_TUNING.pendingExpireMs });
  }
  function profQuestPendingUid(state) {
    var l = (state.pendingList || []).filter(function (x) { return x.id === PROF_QUEST_EVENT.id; });
    return l.length ? l[0].uid : null;
  }
  // 入っている勢力の id（まとまり③の factions.js の形が決まるまで、配列でも { id: … } でも読む）
  function factionIdsOf(s) {
    var f = s && s.factions;
    if (!f) return null;
    if (Array.isArray(f)) return f.slice();
    var F = mod3('factions');
    if (F && f.members && typeof f.members === 'object') return F.factionsOf(f); // まとまり③：factions.js の形
    return Object.keys(f);
  }
  // まとまり③：入っている勢力（盗賊・魔王軍か）・手配度（時刻がなければ懸賞金を計った時刻のまま＝下がりを見ない）
  function isFactionMember(s, id) { var l = s && s.stage3Mark ? factionIdsOf(s) : null; return !!(l && l.indexOf(id) >= 0); }
  function wantedLevelOf(s, nowMs) {
    var F = mod3('factions');
    if (!F || !s || !s.factions || !s.factions.bounty) return 0;
    var ms = typeof nowMs === 'number' ? nowMs : s.factions.bounty.atMs;
    return F.wantedInfo(s.factions, ms).level;
  }
  // 盗賊の死（8章3番）：取られる額（盗賊でなければ 0）
  function stage3ThiefTaken(dead, money) {
    var TX = mod3('tax');
    if (!TX || !dead || !dead.stage3Mark || !stage3Ready() || !isFactionMember(dead, 'bandit') || !(money > 0)) return 0;
    return TX.thiefDeath(money, 'descendant').taken;
  }
  function topFactionRank(s) {
    var F = mod3('factions');
    if (!F || !s || !s.factions || !s.factions.members) return 0;
    return F.FACTION_IDS.reduce(function (m, id) { return Math.max(m, F.rankIn(s.factions, id)); }, 0);
  }
  function stage3Sink(s3, state, type, text, extra) { if (s3 && s3.sink) s3.sink.push(eventRecord(state, type, text, extra)); }
  // 1年ごと（advanceYearMut の中、暮らしのお金のすぐあと）
  function stage3YearMut(state, sh, k, opts) {
    var s3 = (opts && opts.stage3) || null, PR = mod3('professions'), TX = mod3('tax');
    // 1) 職業の経験・昇格（ログアウト中は依頼が来たら受ける＝方針で自動。ログイン中は保留の一覧へ）
    if (PR && isAdult(state) && state.prof && (state.prof.main || state.prof.side) && state.alive) {
      var online = !!(s3 && s3.mode === 'online');
      var r = PR.yearTick(state.prof, { abilities: state.abilities, raceId: state.race, guildId: s3 ? s3.guildId || null : null,
        workShare: sh.work, timeScale: k, autoQuest: !online }, sideRng(state, 'prof'));
      state.prof = r.prof;
      if (r.merit > 0) addAch(state, r.merit);
      r.events.forEach(function (ev) {
        if (ev.kind === 'questOffered') return;
        addLog(state, ev.text);
        stage3Sink(s3, state, ev.kind === 'rankUp' ? 'prof_rank_up' : 'prof_quest', ev.text, { profession: ev.profession, rank: ev.rank });
      });
      r.offered.forEach(function (q) { offerQuestMut(state, q, s3 && s3.bMs); stage3Sink(s3, state, 'prof_quest', q.name + 'の依頼が来た。', { profession: q.profession, rank: q.rank, offered: true }); });
    }
    // 2) 税（日本時間0時の年の切れ目だけ。tax.js の playerTax：眠り・始めたばかり・盗賊・少しの銀貨は税なし）。金庫へ全部戻る（帳簿の 'tax'）
    if (TX && s3 && typeof s3.bMs === 'number' && TX.nextTaxMs(s3.bMs - 1) === s3.bMs && state.alive) {
      var sleepMs = typeof s3.sleepAfterMs === 'number' ? s3.sleepAfterMs : STAGE3_TUNING.sleepAfterMs;
      var person = { alive: state.alive, continent: state.continent, money: state.money, lifeNumber: state.lifeNumber || 1, starter: state.starter || null,
        factions: factionIdsOf(state),
        sleeping: typeof s3.lastSeenMs === 'number' && s3.bMs - s3.lastSeenMs >= sleepMs };
      var rates = (s3.taxRates && s3.taxRates[state.continent]) || TX.ratesFor(null, state.continent);
      var t = TX.playerTax(person, rates, s3.bMs);
      var tx = state.tax || (state.tax = { lastMs: null, paidTotal: 0 });
      tx.lastMs = s3.bMs;
      if (t.amount > 0) {
        state.money = Math.round((state.money - t.amount) * 100) / 100;
        ledgerAddMut(state, state.continent, 'in', 'tax', t.amount);
        tx.paidTotal = Math.round((tx.paidTotal + t.amount) * 100) / 100;
        stage3Sink(s3, state, 'tax_paid', getContinent(state.continent).name + 'に税を銀貨' + t.amount + '枚納めた（' + Math.round(t.rate * 1000) / 10 + '%）。', { amount: t.amount, rate: t.rate });
      }
    }
    // 3) 通行証の期限（塔暦＝生まれ年＋年齢で数える）。切れたら1回だけ知らせる
    var tv = state.travel;
    if (tv && tv.passport && !tv.expiredNoticed && state.birthYear + state.age >= tv.passport.expiresYear) {
      tv.expiredNoticed = true;
      addLog(state, '通行証の期限が切れた。');
      stage3Sink(s3, state, 'passport_expired', '通行証の期限が切れた。更新すると、また大陸を移れる。', {});
    }
    // 4) まとまり②：集める・作る（職人）
    stage3CraftYearMut(state, s3);
  }
  function stage3DescendantMut(st, dead) {
    var PR = mod3('professions'), TV = mod3('travel');
    st.prof = PR.onDescendant(dead.prof, null).prof;
    st.prof.trait = PR.inheritTrait(dead.prof ? dead.prof.trait : null, null, sideRng(st, 'prof-trait')).trait; // ⚠ 相手の性質は見ない（NPCの連れ合いは性質を持たない）
    st.travel = TV ? TV.onNextLife(dead.travel, 'descendant').travel : { passport: null, reissueOnly: false };
    st.travel.freeMoveUsed = true; // 最初の人生だけの無料の移動（子孫は使えない）
    if (dead.travel && dead.travel.expiredNoticed) st.travel.expiredNoticed = true;
    st.lineageId = dead.lineageId || null;
    st.tax = { lastMs: dead.tax ? dead.tax.lastMs : null, paidTotal: 0 };
    stage3MaterialsMut(st); // 受け継いだ素材も crafting.js の形に（親が前の形のままでも）
    delete st.towerPoints; delete st.craftRep; delete st.craftMeter;
    stage3FactionsNextLifeMut(st, dead, 'descendant');
    st.tournament = normalizeTournamentSettings(dead.tournament); // まとまり④：★大会の設定は次の人生も同じ（工11-67）
    st.stage3Mark = STAGE3_MARK;
  }
  // まとまり③：子孫は所属と勢力内階級のまま・懸賞金と知られた正体は消える。転生は全部外れる（factions.js の onNextLife）。
  //   雇っていた護衛の約束は次の人生で終わる（★ 前払いなので返さない）。襲撃の歯止めも新しく
  function stage3FactionsNextLifeMut(st, dead, mode) {
    var F = mod3('factions');
    st.factions = F ? F.onNextLife(dead.factions || F.emptyState(), mode, null).state : null;
    st.guards = [];
    st.raidLog = emptyRaidLog();
    // サーバーが手配書・護衛の騎士の表を書き直すための印（前の人生の分を引き継ぎ、次に読んだときに消すか書き直す）
    if (dead.wantedListed) st.wantedListed = dead.wantedListed;
    if (dead.guardOffer) st.guardOffer = dead.guardOffer;
  }
  function stage3RebirthMut(st, dead) {
    var PR = mod3('professions'), TV = mod3('travel');
    st.prof = PR.onRebirth(dead.prof, sideRng(st, 'prof-rebirth')).prof;
    st.travel = TV ? TV.onNextLife(dead.travel, 'rebirth').travel : { passport: null, reissueOnly: true };
    st.travel.freeMoveUsed = true;
    st.lineageId = null; // 転生は新しい家系（サーバーが新しいキャラid を入れる）
    st.tax = { lastMs: dead.tax ? dead.tax.lastMs : null, paidTotal: 0 };
    stage3FactionsNextLifeMut(st, dead, 'rebirth');
    st.tournament = normalizeTournamentSettings(dead.tournament);
    st.stage3Mark = STAGE3_MARK;
  }

  /* ---- 段階③ 画面・サーバーから呼ぶもの（写しを返す） ---- */
  function needStage3(state) {
    if (!state.alive) throw s3err('dead', 'character is dead');
    if (!stage3Ready()) throw s3err('not_loaded', 'stage3 modules are not loaded');
    var s = cloneState(state);
    migrateStage3Mut(s);
    return s;
  }
  // 職業の一覧（就けるか・階級・次に要るもの）。opts.guildId：入っているギルド（得意職業）
  function professionStatus(state, opts) {
    var PR = mod3('professions');
    if (!PR) return null;
    var p = state.prof ? PR.normalizeProf(state.prof) : PR.emptyProf();
    var who = { abilities: state.abilities, adult: isAdult(state) };
    var gid = opts && opts.guildId;
    return {
      main: p.main, side: p.side, trait: p.trait ? PR.TRAIT_BY_ID[p.trait] : null, offer: state.profQuestOffer || null,
      professions: PR.PROFESSIONS.map(function (x) {
        var j = PR.canJoin(p, x.id, who), rec = p.records[x.id] || null;
        return { id: x.id, name: x.name, group: x.group, abilities: x.abilities.slice(), canJoin: !!j.ok, why: j.ok ? null : j.message,
          rank: rec ? rec.rank : 0, exp: rec ? Math.round(rec.exp * 10) / 10 : 0, carry: p.carry[x.id] || null, slot: PR.slotOf(p, x.id),
          next: rec ? PR.nextRankNeeds(p, x.id, state.abilities) : null, favoredByGuild: PR.guildFavors(gid, x.id),
          favoredByRace: PR.raceFavored(state.race).indexOf(x.id) >= 0, effects: rec ? PR.rankEffects(rec.rank, PR.slotOf(p, x.id) || 'main') : null };
      })
    };
  }
  function takeProfession(state, profId, slot) {
    var s = needStage3(state), PR = mod3('professions');
    var r = PR.takeJob(s.prof, profId, slot, { abilities: s.abilities, adult: isAdult(s) });
    if (!r.ok) throw s3err(r.reason, r.message);
    s.prof = r.prof; addLog(s, r.message);
    return { state: s, message: r.message };
  }
  function leaveProfession(state, slot) {
    var s = needStage3(state), PR = mod3('professions');
    var r = PR.leaveJob(s.prof, slot);
    if (!r.ok) throw s3err(r.reason, r.message);
    s.prof = r.prof; addLog(s, r.message);
    return { state: s, message: r.message };
  }
  function swapProfessions(state) {
    var s = needStage3(state), PR = mod3('professions');
    if (!s.prof.main && !s.prof.side) throw s3err('empty', '職業に就いていません。');
    s.prof = PR.swapSlots(s.prof).prof;
    return { state: s };
  }
  // 通行証の条件に使う「その人」
  function passportPerson(state, nowMs) {
    var PR = mod3('professions');
    // まとまり③：勢力内階級（一番高いもの）と手配度（opts なしは懸賞金を計った時刻のまま）
    return { profRank: PR && state.prof ? PR.bestSlotRank(state.prof) : 0, factionRank: topFactionRank(state), merit: state.achievement || 0,
      wantedStage: wantedLevelOf(state, nowMs), money: state.money, continent: state.continent };
  }
  function towerYearOf(state) { return state.birthYear + state.age; }
  // opts.tolls：{ 大陸: { amount, payTo } }（サーバーが塔の持ち主と物価から作る）
  function travelStatus(state, opts) {
    var TV = mod3('travel');
    if (!TV) return null;
    var t = TV.normalizeTravel(state.travel), year = towerYearOf(state), person = passportPerson(state, opts && opts.nowMs);
    var ports = TV.portsOf(state.continent);
    return { passport: t.passport, valid: TV.isValid(t, year), year: year, reissueOnly: t.reissueOnly,
      yearsLeft: t.passport ? t.passport.expiresYear - year : null, canRenew: !!(t.passport && t.passport.expiresYear - year <= TV.DEFAULTS.renewWindowYears),
      eligibility: TV.eligibility(person), wantedRefused: TV.wantedRefused(person), fees: { issue: TV.DEFAULTS.issueFee, renew: TV.DEFAULTS.renewFee },
      port: ports[0] || null, ports: TV.PORTS.map(function (p) { return { id: p.id, continent: p.continent, name: p.name, kind: p.kind }; }),
      freeMoveLeft: (state.lifeNumber || 1) === 1 && !(state.travel && state.travel.freeMoveUsed), tolls: (opts && opts.tolls) || null };
  }
  function passportMut(state, which, opts) {
    var s = needStage3(state), TV = needMod3('travel');
    var fm = !!s.travel.freeMoveUsed;
    var r = TV[which](s.travel, passportPerson(s, opts && opts.nowMs), towerYearOf(s));
    if (!r.ok) throw s3err(r.reason, r.message);
    s.travel = r.travel; s.travel.freeMoveUsed = fm;
    s.money = Math.round((s.money - r.fee) * 100) / 100;
    var to = r.payTo && r.payTo.id ? r.payTo.id : s.continent;
    ledgerAddMut(s, to, 'in', 'passport', r.fee); // 発行料・更新料は今いる大陸の金庫へ（★移3、⚠ 行き先は設計で未定）
    addLog(s, r.message);
    return { state: s, fee: r.fee, payTo: r.payTo, message: r.message };
  }
  function issuePassport(state, opts) { return passportMut(state, 'issue', opts); }
  function renewPassport(state, opts) { return passportMut(state, 'renew', opts); }
  /*
   * 大陸を移る（ログイン中に本人が選んだときだけ）。opts = { tower: 行き先の塔 { holderGuildId, ownerKind, toll }, tollMult（物価の通行料の倍率）, useFreeMove }
   *   ⚠ 解釈：大陸の中の居場所はまだないので、移るときは今の大陸の港・関所へ行ってから移る（at ＝今の大陸の最初の港）
   *   着いたら、相性（差別・歓迎の出来事）を着いた大陸で見直す（★仮決め 9章11番）
   */
  function travelTo(state, to, opts) {
    opts = opts || {};
    var s = needStage3(state), TV = needMod3('travel');
    if (!getContinent(to)) throw s3err('unknown_continent', 'その大陸はありません。');
    var port = TV.portsOf(s.continent)[0];
    var person = { alive: s.alive, online: true, sleeping: false, continent: s.continent, at: port ? port.id : null, money: s.money,
      lifeNumber: s.lifeNumber || 1, factions: factionIdsOf(s) };
    var r = TV.travel(person, s.travel, { freeMoveUsed: !!s.travel.freeMoveUsed }, { to: to, year: towerYearOf(s), tower: opts.tower || null, useFreeMove: opts.useFreeMove });
    if (!r.ok) throw s3err(r.reason, r.message);
    var pay = null;
    if (r.pay) {
      var amt = typeof opts.tollMult === 'number' && opts.tollMult > 0 ? Math.max(1, Math.round(r.pay.amount * opts.tollMult)) : r.pay.amount;
      if (s.money < amt) throw s3err('no_money', '通行料の銀貨が足りません（' + amt + '枚）。');
      s.money = Math.round((s.money - amt) * 100) / 100;
      if (r.pay.payTo && r.pay.payTo.kind === 'guild') guildLedgerAddMut(s, r.pay.payTo.id, 'toll', amt);
      else ledgerAddMut(s, (r.pay.payTo && r.pay.payTo.id) || to, 'in', 'toll', amt);
      pay = { amount: amt, baseAmount: r.pay.amount, payTo: r.pay.payTo };
    }
    var from = s.continent;
    s.continent = to;
    s.affinity = getAffinity(to, s.race);
    s.travel.freeMoveUsed = !!r.account.freeMoveUsed;
    addLog(s, getContinent(from).name + 'から' + getContinent(to).name + 'へ移った。' + (pay ? '通行料は銀貨' + pay.amount + '枚。' : ''));
    return { state: s, from: from, continent: to, way: r.way, pay: pay, message: r.message };
  }
  // 世界情勢への寄付（大陸の金庫へ。情勢の点はサーバーが world-state に入れる）
  function donateToWorld(state, amount) {
    var s = needStage3(state);
    var a = Math.floor(Number(amount));
    if (!(a > 0)) throw s3err('bad_amount', '寄付の額を決めてください。');
    if (s.money < a) throw s3err('no_money', '銀貨が足りません。');
    s.money = Math.round((s.money - a) * 100) / 100;
    ledgerAddMut(s, s.continent, 'in', 'donation', a);
    stage3PointsMut(s, 'donation', a);
    addLog(s, getContinent(s.continent).name + 'に銀貨' + a + '枚を寄付した。');
    return { state: s, amount: a };
  }
  /* ---- まとまり②（12-20）：職人（画面・サーバーから。写しを返す） ---- */
  // recipe：{ templateId, targetQuality?, element?, bossMaterialId?, use? }（crafting.js の planCraft と同じ）。opts：{ reputationPoints, playerId }
  function craftPlan(state, recipe, opts) {
    var CR = mod3('crafting');
    if (!CR) throw s3err('not_loaded', 'stage3 modules are not loaded');
    var s = needStage3(state), slot = crafterSlotOf(s);
    if (!slot) throw s3err('not_crafter', '物を作れるのは鍛冶師・防具師・細工師・錬金術師（本業か副業）です。');
    var r = CR.planCraft(crafterCtx(s, slot, opts), s.materials, recipe || {});
    if (!r.ok) throw s3err(r.reason, r.message);
    r.profession = s.prof[slot]; r.slot = slot;
    return r;
  }
  // 作る（ログイン中、行動力1つ ★）。できた品は持ち物へ、工房の代金は金庫へ（帳簿 'craft'）、評判は craftRep にためる（サーバーが家系の評判へ）
  function craftItem(state, recipe, nowMs, rng, opts) {
    var CR = mod3('crafting');
    if (!CR) throw s3err('not_loaded', 'stage3 modules are not loaded');
    var s = needStage3(state), slot = crafterSlotOf(s);
    if (!slot) throw s3err('not_crafter', '物を作れるのは鍛冶師・防具師・細工師・錬金術師（本業か副業）です。');
    var ap = actionPointsAt(s.actionPoints, nowMs);
    if (ap.points < 1) throw s3err('no_action_points', 'no action points (next at ' + ap.nextRecoveryMs + ')');
    var EQ = mod2('equipment');
    if (EQ.equipmentOf(s).bag.length >= HUNT.bagMax) throw s3err('bag_full', '持ち物がいっぱいです。');
    var r = CR.craftToState(s, crafterCtx(s, slot, opts), recipe || {}, rng);
    if (!r.ok) throw s3err(r.reason, r.message);
    var out = r.state;
    usePointMut(out, ap);
    if (r.success) { placeCraftedMut(out, r, opts); addLog(out, r.message + '（品質' + r.quality + '）'); }
    return { state: out, success: r.success, item: r.success ? EQ.describe(EQ.findItem(out, r.item.uid).item, out) : null, quality: r.quality || null,
      fee: r.fee || 0, completion: r.completion, cap: r.cap, used: r.used, reputationGain: r.reputationGain || 0, actionPoints: actionPointsAt(out.actionPoints, nowMs) };
  }
  // 素材の持ち物（crafting.js の形。画面用に名前つき）
  function materialList(state) {
    var CR = mod3('crafting');
    if (!CR) return null;
    var inv = CR.normalizeInv(state.materials);
    return Object.keys(inv.stacks).sort().map(function (k) { return { key: k, name: CR.materialName(k), count: inv.stacks[k], grade: CR.effectiveGrade(k) }; });
  }

  // 税の見込み（画面用）。rates は tax.js の ratesFor の形（なければNPCの率）
  function taxPreview(state, nowMs, rates, s3) {
    var TX = mod3('tax');
    if (!TX) return null;
    var person = { alive: state.alive, continent: state.continent, money: state.money, lifeNumber: state.lifeNumber || 1, starter: state.starter || null,
      factions: factionIdsOf(state), sleeping: false };
    var r = TX.playerTax(person, rates || TX.ratesFor(null, state.continent), TX.nextTaxMs(nowMs));
    r.nextAtMs = TX.nextTaxMs(nowMs);
    r.paidTotal = state.tax ? state.tax.paidTotal : 0;
    return r;
  }

  /* ---- 画面・サーバーから呼ぶもの（どれも写しを返す） ---- */
  function needSchools() { var SC = schoolsMod(); if (!SC) throw new Error('schools module is not loaded'); return SC; }
  function needEvolution() { var EV = evolutionMod(); if (!EV) throw new Error('evolution module is not loaded'); return EV; }
  // 流派に入る（乗り換えも）。入門料は道場＝NPC へ → 帳簿で大陸の金庫へ（魔の流派はその属性の大陸、武の流派は今いる大陸）
  //   opts.master：希少系統のときの師匠（schools.js の npcMaster / playerMaster の形）
  function joinSchool(state, schoolId, opts) {
    var SC = needSchools();
    if (!state.alive) throw new Error('character is dead');
    var r = SC.join(state, schoolId, { continent: state.continent, master: opts && opts.master });
    var s = r.state;
    if (r.feeTo && r.fee > 0) ledgerAddMut(s, r.feeTo.continent || s.continent, 'in', 'schoolFee', r.fee);
    addLog(s, SC.getSchool(schoolId).name + 'に入門した。' + (r.left ? '（' + SC.getSchool(r.left.id).name + 'から移った）' : ''));
    return { state: s, fee: r.fee, left: r.left };
  }
  function leaveSchool(state, kind) {
    var SC = needSchools();
    if (kind !== 'martial' && kind !== 'magic') throw new Error("kind must be 'martial' or 'magic'");
    var r = SC.leave(state, kind);
    if (!r.left) throw new Error('not in a ' + kind + ' school');
    addLog(r.state, SC.getSchool(r.left.id).name + 'を抜けた。');
    return { state: r.state, left: r.left };
  }
  function setTechniques(state, ids) { return { state: needSchools().chooseTechniques(state, ids) }; }
  // 弟子入り（師匠の形は schools.js の npcMaster / playerMaster）。ctx = { affection（NPC）, consent（プレイヤー）, selfRef }
  //   最初の1年分の謝礼を払う。NPC → 帳簿で大陸の金庫へ。プレイヤー → 戻り値の paidTo で知らせる（サーバーが師匠に渡す）
  function apprenticeTo(state, master, ctx) {
    var SC = needSchools();
    if (!state.alive) throw new Error('character is dead');
    var r = SC.apprentice(state, master, ctx || {});
    var s = r.state;
    if (r.fee > 0 && master.kind === 'npc') ledgerAddMut(s, master.continent || s.continent, 'in', 'masterFee', r.fee);
    addLog(s, (master.name || '師匠') + 'に弟子入りした。' + (r.taught ? '技「' + r.taught.name + '」を教わった。' : ''));
    syncAwakenedMut(s);
    return { state: s, fee: r.fee, taught: r.taught, paidTo: master.kind === 'player' ? master.ref : null };
  }
  function endApprenticeship(state, kind) {
    var SC = needSchools();
    var r = SC.endApprenticeship(state, kind);
    if (!r.ended) throw new Error('no master for ' + kind);
    addLog(r.state, '師匠のもとを離れた。');
    return { state: r.state, ended: r.ended };
  }
  // 流派の様子（画面用）
  function schoolStatus(state) {
    var SC = schoolsMod();
    if (!SC) return null;
    var sc = SC.schoolsOf(state);
    var rank = function (kind) { var r = SC.rankOf(state, kind); return r ? Object.assign({ name: SC.getSchool(r.id).name, ceiling: Math.round(SC.rankCeiling(state, r.id) * 10) / 10 }, { id: r.id, value: r.value, stage: r.stage, stageName: r.name }) : null; };
    var learned = SC.learnedTechniques(state);
    var joinable = SC.ALL.filter(function (x) { return !x.rare || sc.awakened === x.element; }).map(function (x) {
      var c = SC.canJoin(state, x.id, { continent: state.continent });
      return { id: x.id, kind: x.kind, name: x.name, rare: !!x.rare, related: x.related, continent: x.continent || null, ok: c.ok, reasons: c.reasons, fee: c.fee, free: c.free };
    });
    return {
      martial: rank('martial'), magic: rank('magic'), elementSkill: SC.elementStages(state), awakened: sc.awakened,
      techniques: learned.map(function (t) { return { id: t.id, name: t.name, schoolId: t.schoolId, stageName: t.stageName, style: t.style, mult: t.mult, uses: t.uses, text: t.text, from: t.from, chosen: sc.chosen.indexOf(t.id) >= 0 }; }),
      techSlots: SC.SCHOOL.techSlots, chosen: sc.chosen.slice(),
      masters: { martial: sc.masters.martial, magic: sc.masters.magic },
      disciples: { martial: (sc.disciples.martial || []).slice(), magic: (sc.disciples.magic || []).slice() },
      rebirthFree: Object.keys(sc.rebirthFree || {}), side: sc.side, joinable: joinable,
      trainingMults: SC.trainingMultipliers(state)
    };
  }
  // 希少種族の誘い（画面用）：state.rareOffer { rare, age } に名前・テーマ・力の説明を足す（12-20 v15。1段階目の力）
  function rareOfferStatus(EV, offer) {
    if (!offer) return null;
    var r = EV.getRare(offer.rare), out = Object.assign({}, offer);
    if (!r) return out;
    var p = r.power, v = p && p.values ? p.values[0] : null;
    var pt = p ? (typeof p.text === 'function' ? p.text(v) : String(p.text || '')) : '';
    out.name = r.name; out.theme = r.theme;
    out.powerName = p ? p.name : null; out.powerText = pt;
    out.curse = !!r.curse;
    out.description = r.theme + 'の力を宿す希少種族「' + r.name + '」。' + (p ? '力「' + p.name + '」：' + pt + '。' : '');
    return out;
  }
  // 進化の様子（画面用）
  function evolutionStatus(state) {
    var EV = evolutionMod();
    if (!EV) return null;
    var c = EV.candidates(state);
    return {
      form: EV.describe(state), powers: EV.allPowersOf(state).map(function (p) { return { name: p.name, text: p.text, base: !!p.base, kind: p.kind, value: p.value, hook: p.hook || null }; }),
      candidates: c.map(function (x) { return { to: x.to, kind: x.kind, perYear: Math.round(EV.perYear(x.p, state) * 10000) / 10000 }; }),
      choice: state.evolutionChoice || null, rareOffer: rareOfferStatus(EV, state.rareOffer), memory: state.evolutionMemory || null,
      paths: EV.pathsOf(state.race).map(function (p) { return { id: p.id, name: p.name, forms: p.forms, abilities: p.abilities, role: p.role }; }),
      history: state.evolution && state.evolution.history ? state.evolution.history.slice(-10) : []
    };
  }
  // 進化の道を選ぶ（両方の候補だった・種族の違う子に移ったときだけ。同じ段のまま道を替える）。pathId = null で「今のままでよい」
  function chooseEvolutionPath(state, pathId) {
    var EV = needEvolution(), ch = state.evolutionChoice;
    if (!ch) throw new Error('no path choice is open');
    var s = cloneState(state);
    if (pathId && pathId !== (s.evolution && s.evolution.path)) {
      if (ch.options.indexOf(pathId) < 0) throw new Error('path is not an option: ' + pathId);
      if (!s.evolution || s.evolution.rare || s.evolution.tier !== ch.tier) throw new Error('the evolution has changed since the choice opened');
      var hist = s.evolution.history.slice();
      EV.applyMut(s, { path: pathId, tier: ch.tier }, { reason: 'choose' });
      s.evolution.history = hist.concat(s.evolution.history.slice(-1));
    }
    s.evolutionChoice = null;
    return { state: s };
  }
  // 希少種族として目覚める・断る（⚠10：出たときに本人が選ぶ）
  function acceptRareRace(state) {
    var EV = needEvolution();
    if (!state.rareOffer) throw new Error('no rare race offer');
    if (!state.alive) throw new Error('character is dead');
    var s = cloneState(state), id = s.rareOffer.rare;
    s.rareOffer = null;
    if (!(s.evolution && s.evolution.rare)) EV.applyMut(s, { rare: id, rareStage: 1 }, { reason: 'birth' });
    s.evolutionChoice = null;
    syncAwakenedMut(s);
    return { state: s, rare: id };
  }
  function declineRareRace(state) {
    if (!state.rareOffer) throw new Error('no rare race offer');
    var s = cloneState(state), id = s.rareOffer.rare;
    s.rareOffer = null;
    addLog(s, '希少種族「' + (evolutionMod() ? evolutionMod().getRare(id).name : id) + '」の力を眠らせたままにした。');
    return { state: s, declined: id };
  }

  return {
    ENGINE_VERSION: ENGINE_VERSION,
    // 伸びの改善（12-24 本人「2で」）
    GROWTH: GROWTH, abilityTop: abilityTop, _moveAbility: moveAbility, LEGACY_MAP: LEGACY_MAP, legacyToNew: legacyToNew, newToLegacy: newToLegacy,
    DISPLAY_ABILITY_MAX: DISPLAY_ABILITY_MAX, DISPLAY_ABILITY_SCALE: DISPLAY_ABILITY_SCALE, DISPLAY_POWER_MAX: DISPLAY_POWER_MAX, displayAbility: displayAbility, displayPower: displayPower,
    // 乱数
    createRng: createRng,
    // データ表
    BASE_LIFESPAN: BASE_LIFESPAN, CONTINENTS: CONTINENTS, RACES: RACES, AFFINITY: AFFINITY, RACE_HIGH: RACE_HIGH, RACE_LOW: RACE_LOW,
    ABILITY_GROUPS: ABILITY_GROUPS, ABILITIES: ABILITIES, TALENT_LEVELS: TALENT_LEVELS, STATUSES: STATUSES,
    FAMILIES: FAMILIES, BIRTH_CIRCUMSTANCES: BIRTH_CIRCUMSTANCES, PATHS: PATHS, WORK_KINDS: WORK_KINDS, ACTIONS: ACTIONS,
    ACTION_POINTS: ACTION_POINTS, EVENTS: EVENTS, STORIES: STORIES, nameLife: nameLife, noteDealMut: noteDealMut, LIFE_TRAITS: LIFE_TRAITS, LIFE_CORE: LIFE_CORE, deedOf: deedOf, addTrustMut: addTrust, addRumorMut: addRumor, COMING_OF_AGE: COMING_OF_AGE, TUNING: TUNING,
    // 評価の定数
    BIRTH_WEIGHT: BIRTH_WEIGHT, ACHIEVEMENT_WEIGHT: ACHIEVEMENT_WEIGHT, BIRTH_MAX: BIRTH_MAX, ACHIEVEMENT_SCALE: ACHIEVEMENT_SCALE,
    ACHIEVEMENT_WEIGHTS: ACHIEVEMENT_WEIGHTS, RANKS: RANKS, RANK_TARGET_TOP: RANK_TARGET_TOP, RANK_THRESHOLDS: RANK_THRESHOLDS,
    // 関数
    getContinent: getContinent, getRace: getRace, getAffinity: getAffinity, raceCapMult: raceCapMult, raceGrowthMult: raceGrowthMult, eqAge: eqAge, timeScale: timeScale,
    createCharacter: createCharacter, autoChoice: autoChoice, advanceYear: advanceYear, resolveEvent: resolveEvent,
    autoResolve: autoResolve, evaluateRank: evaluateRank, rankFromScore: rankFromScore,
    computeBirthPoints: computeBirthPoints, computeAchievementPoints: computeAchievementPoints, runLife: runLife,
    // v2：寿命・種族のつまみ・時間・ログアウト中・戦闘の受け口・家族と継承
    LIFESPAN_VARIATION: LIFESPAN_VARIATION, RACE_GROWTH_SPEED: RACE_GROWTH_SPEED, RACE_INHERITANCE_BONUS: RACE_INHERITANCE_BONUS, RACE_POWERS: RACE_POWERS, racePower: racePower,
    REAL_MS_PER_GAME_YEAR: REAL_MS_PER_GAME_YEAR, OFFLINE_GROWTH_MULT: OFFLINE_GROWTH_MULT, BATTLE_DEFEAT: BATTLE_DEFEAT,
    FAMILY_MODEL: FAMILY_MODEL, NPC_SPOUSE: NPC_SPOUSE, ABILITY_IDS: ABILITY_IDS,
    lifespanOf: lifespanOf, raceBirthMax: raceBirthMax, raceGrowthSpeed: raceGrowthSpeed, raceInheritanceBonus: raceInheritanceBonus,
    gameYearIndex: gameYearIndex, gameYearsBetween: gameYearsBetween, gameYearProgress: gameYearProgress,
    advanceOffline: advanceOffline, applyBattleDefeat: applyBattleDefeat, generateNpcSpouse: generateNpcSpouse,
    getEligibleHeirs: getEligibleHeirs, continueAsDescendant: continueAsDescendant, rebirth: rebirth, nextLife: nextLife,
    setInheritanceModule: setInheritanceModule, getInheritanceModule: function () { return Inheritance; },
    _runLifeFromMut: runLifeFromMut,
    // v3（2026-12-18 決定）：方針・ログアウト中のまとめ計算と報告・ログイン中の保留と行動力
    OFFLINE_POLICIES: OFFLINE_POLICIES, PLAY_TUNING: PLAY_TUNING, ACTION_GROWTH_RATIO: PLAY_TUNING.actionGrowthRatio,
    DEFAULT_POLICY: DEFAULT_POLICY, DEFAULT_AFTER_DEATH: DEFAULT_AFTER_DEATH,
    RANK_QUESTS: RANK_QUESTS, QUEST_LINES: QUEST_LINES, ownQuestTier: ownQuestTier, questChance: questChance, questExpected: questExpected, bestQuests: bestQuests, questStatus: questStatus,
    getPolicy: getPolicy, policiesFor: policiesFor, validatePolicy: validatePolicy, setPolicy: setPolicy, effectivePolicy: effectivePolicy,
    validateAfterDeath: validateAfterDeath, setAfterDeath: setAfterDeath, autoNextLife: autoNextLife,
    initPlayState: initPlayState, actionPointsAt: actionPointsAt, spendAction: spendAction, getPlayStatus: getPlayStatus,
    resolvePending: resolvePending, autoResolveExpired: autoResolveExpired,
    advanceOfflineSpan: advanceOfflineSpan, advanceOnlineSpan: advanceOnlineSpan,
    _policyYearMut: policyYearMut, _applyActionsMut: applyActionsMut, _policyMix: policyMix,
    // シミュレーション用（state を直接書き換える）
    _advanceYearMut: advanceYearMut, _resolveEventMut: resolveEventMut, _autoOptionIndex: autoOptionIndex,
    // v4（2026-12-17 追加決定）：12歳の成人の儀・寿命の個人差・12歳以上の子・成長の秘薬・家族・転生・種族ごとの継承・世界の出来事の倍率
    COMING_OF_AGE_AGE: COMING_OF_AGE_AGE, towerYearText: towerYearText, LIFESPAN_SD: LIFESPAN_SD, CATCH_UP: CATCH_UP,
    RACE_INHERITANCE: RACE_INHERITANCE, INHERITANCE_CEILING: INHERITANCE_CEILING, REBIRTH_SILVER_SHARE: REBIRTH_SILVER_SHARE,
    ITEMS: ITEMS, GROWTH_ITEM_ID: GROWTH_ITEM_ID, RACE_POPULATION_WEIGHT: RACE_POPULATION_WEIGHT, NEUTRAL_WORLD: NEUTRAL_WORLD,
    isAdult: isAdult, lifespanFromDraw: lifespanFromDraw, drawLifespan: drawLifespan, startCharacter: startCharacter,
    getHeirCandidates: getHeirCandidates, maxChildrenFor: maxChildrenFor, itemCount: itemCount, itemPrice: itemPrice, buyItem: buyItem,
    inheritanceShare: inheritanceShare, inheritanceCeiling: inheritanceCeiling, inheritanceCeilingBase: inheritanceCeilingBase,
    inheritanceConfigFor: inheritanceConfigFor, continentRaceShares: continentRaceShares, worldModsOf: worldModsOf,
    _catchUpMut: catchUpMut, _addItemMut: addItemMut, _sumCaps: sumCaps,
    // 工程4：技能10段階・名前づくり（ネームドNPC・家族で使う）
    SKILL_STAGES: SKILL_STAGES, SKILL_STAGE_THRESHOLDS: SKILL_STAGE_THRESHOLDS, skillStageOf: skillStageOf, skillValues: skillValues,
    skillValueAtStage: skillValueAtStage, MILESTONE_VALUES: MILESTONE_VALUES,
    descendantSkillValue: descendantSkillValue, DESCENDANT_SKILL_STAGE_DROP: DESCENDANT_SKILL_STAGE_DROP,
    MILESTONE_TIER_NAMES: MILESTONE_TIER_NAMES,
    skillStages: skillStages, playerRank: playerRank, makeName: makeName, makeFamilyName: makeFamilyName, cloneState: cloneState,
    // シミュレーション用（転生の銀貨の割合を変える。ふだんは rebirth の opts.silverShare でもよい）
    setRebirthSilverShare: function (x) { REBIRTH_SILVER_SHARE = x; }, getRebirthSilverShare: function () { return REBIRTH_SILVER_SHARE; },
    // 12-18 決定：同性婚（相手の性別・同性の夫婦に子は生まれない）・子孫に移るときの銀貨（75%・25%は金庫へ）
    SPOUSE_SEX_CHOICES: SPOUSE_SEX_CHOICES, spouseSexFor: spouseSexFor, isSameSexCouple: isSameSexCouple,
    DESCENDANT_SILVER_SHARE: DESCENDANT_SILVER_SHARE,
    // 12-18 本人決定：⚠9 寿命の7割までは戦い以外で死なない
    EARLY_DEATH_GUARD: EARLY_DEATH_GUARD,
    // 工程6（12-18 本人決定「案2」）：塔の迷宮（仮の魔物の表・能力だけの簡単な戦い・自己最高の階）
    ELEMENTS: ELEMENTS, CONTINENT_ELEMENT: CONTINENT_ELEMENT, MAZE_MONSTER_SYSTEMS: MAZE_MONSTER_SYSTEMS, MAZE_MONSTERS: MAZE_MONSTERS,
    MAZE_ELEMENT_HOME_SHARE: MAZE_ELEMENT_HOME_SHARE, TOWER: TOWER, TOWER_POWER_WEIGHTS: TOWER_POWER_WEIGHTS,
    towerPower: towerPower, towerPowerParts: towerPowerParts, floorStrength: floorStrength, floorDanger: floorDanger,
    fightWinChance: fightWinChance, drawMazeMonster: drawMazeMonster, canClimbTower: canClimbTower, towerBlockReason: towerBlockReason,
    _descendantTowerRecord: descendantTowerRecord,
    towerStatus: towerStatus, towerTitleName: towerTitleName, towerFirstTitleName: towerFirstTitleName, towerTitlesOf: towerTitlesOf,
    _climbRunMut: climbRunMut, _towerYearMut: towerYearMut,
    // 段階② バッチ1（12-20）：戦闘・魔物・装備・金庫のつなぎ込み
    DEFAULT_STRATEGY: DEFAULT_STRATEGY, HUNT: HUNT, TOWER_ESTIMATE_FIGHTS: TOWER_ESTIMATE_FIGHTS,
    setStage2Enabled: setStage2Enabled, setStage2Module: setStage2Module, combatReady: combatReady,
    HEAL: HEAL, healCost: healCost, healStatus: healStatus, healNearDeath: healNearDeath,
    strategyOf: strategyOf, validateStrategy: validateStrategy, setStrategy: setStrategy, playerCombatant: playerCombatant, changePath: changePath, PATH_CHANGE_MS: PATH_CHANGE_MS,
    towerWinEstimate: towerWinEstimate, canHunt: canHunt, huntBlockReason: huntBlockReason, huntAreas: huntAreas, autoHuntArea: autoHuntArea,
    challengeBoss: challengeBoss, sparKnight: sparKnight, equipItem: equipItem, unequipItem: unequipItem,
    buyEquipment: buyEquipment, sellEquipment: sellEquipment, gearStatus: gearStatus, materialKey: materialKey,
    _huntOnceMut: huntOnceMut, _huntYearMut: huntYearMut, _applyFightMut: applyFightMut, _ledgerAddMut: ledgerAddMut,
    // 段階② バッチ2（12-20）：流派と師匠・進化と希少種族のつなぎ込み
    joinSchool: joinSchool, leaveSchool: leaveSchool, setTechniques: setTechniques, apprenticeTo: apprenticeTo, endApprenticeship: endApprenticeship,
    schoolStatus: schoolStatus, evolutionStatus: evolutionStatus, chooseEvolutionPath: chooseEvolutionPath,
    acceptRareRace: acceptRareRace, declineRareRace: declineRareRace, evolutionPower: evolutionPower, evolutionBattleBonus: evolutionBattleBonus,
    newbornLifespanMultOf: newbornLifespanMultOf, RARE_AWAKENING: RARE_AWAKENING,
    _stage2GrowthMults: stage2GrowthMults, _sideRng: sideRng, _rollRareOfferMut: rollRareOfferMut,
    // 段階② バッチ3（12-20）：決闘
    DUEL_ITEM_STAKES: DUEL_ITEM_STAKES, duelStateOf: duelStateOf, duelStrategyOf: duelStrategyOf, validateDuelSettings: validateDuelSettings,
    setDuelSettings: setDuelSettings, duelStatus: duelStatus, duelCombatant: duelCombatant, duelWinEstimate: duelWinEstimate, fightDuel: fightDuel,
    _carryPlayState: carryPlayState,
    // 12-20 銀貨の総量10倍・価値10%（決A・決B・決C）
    SILVER_SCALE: SILVER_SCALE, migrateSilver: migrateSilver, migrateSilverWorldState: migrateSilverWorldState, silverMarkOf: silverMarkOf,
    EARN_SCALE: EARN_SCALE, TREASURY_START: TREASURY_START, TREASURY_START_BEFORE_BOOST: TREASURY_START_BEFORE_BOOST, TREASURY_BOOST_MARK: TREASURY_BOOST_MARK,
    migrateTreasuryBoost: migrateTreasuryBoost,
    // 段階③ まとまり①（12-20 工程11）：一般職業・大陸の移動・税・世界情勢の点・ギルドへの納め
    STAGE3_MARK: STAGE3_MARK, STAGE3_TUNING: STAGE3_TUNING, setStage3Enabled: setStage3Enabled, setStage3Module: setStage3Module,
    stage3Ready: stage3Ready, stage3On: stage3On, migrateStage3: migrateStage3, professionStatus: professionStatus,
    takeProfession: takeProfession, leaveProfession: leaveProfession, swapProfessions: swapProfessions, profQuestPendingUid: profQuestPendingUid,
    travelStatus: travelStatus, issuePassport: issuePassport, renewPassport: renewPassport, travelTo: travelTo, donateToWorld: donateToWorld,
    taxPreview: taxPreview, craftPlan: craftPlan, craftItem: craftItem, materialList: materialList, CRAFT_POLICY: CRAFT_POLICY,
    _stage3TowerPointsMut: stage3TowerPointsMut, _stage3CraftYearMut: stage3CraftYearMut, _stage3MaterialsMut: stage3MaterialsMut, _stage3WorkValue: stage3WorkValue, _stage3YearMut: stage3YearMut, _migrateStage3Mut: migrateStage3Mut,
    _encounterOpts: encounterOpts, _mod3: mod3,
    // 段階③ まとまり③（12-20）：勢力・懸賞金・NPCに追われる・盗賊の死・魔王軍の転生の罰
    emptyRaidLog: emptyRaidLog, factionIdsOf: factionIdsOf, isFactionMember: isFactionMember, wantedLevelOf: wantedLevelOf, spendOnePointFor: spendOnePointFor, takeWorldShareMut: takeWorldShareMut,
    _stage3ChaseMut: stage3ChaseMut, _stage3ThiefTaken: stage3ThiefTaken, _stage3FactionsInitMut: stage3FactionsInitMut,
    // 段階③ まとまり④（12-20）：闘技大会の設定・戦いの札
    normalizeTournamentSettings: normalizeTournamentSettings, setTournamentSettings: setTournamentSettings, tournamentEntered: tournamentEntered,
    demonPvpMult: demonPvpMult, combatCard: combatCard, scaleCardCombatant: scaleCardCombatant
  };
});
