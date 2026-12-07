/************************************************************
 *  顧客管理システム  Code.gs
 *  Phase 1：ログイン / 新規登録 / 顧客一覧
 *
 *  対象スプレッドシート：🟡CW運用管理（本物。2026-10-27 にテスト用コピーから切り替え）
 *  ※ このファイルは「完全版」です。Apps Script の Code.gs を
 *     まるごとこの内容に貼り替えてください。
 *
 *  === 実行順（初回） ===
 *   1) rebuildMasters   … 管理シートをまっさらに作り直し（初回のみ推奨）
 *   2) setup            … 見出し整備・サンプル投入・M列入力規則
 *   3) diagnose         … うまくいったか確認（ログを見る）
 ************************************************************/

/* ========== 基本設定 ========== */
// 本物の「🟡CW運用管理」（2026-10-27〜）。テスト用コピーは COPY_SPREADSHEET_ID（切り替え時の移し元としてだけ使う）
const SPREADSHEET_ID      = '1Oy5HRPaFuKfaV8iq8eW8KaYsZ9TzYZ5Qe3SfOpGsj9c';
const COPY_SPREADSHEET_ID = '1HFrJ-7Ju1zDzm2pNO9Dw-DOjioB68gXXTnyXSfEmjCI';
const CUSTOMER_SHEET      = '顧客リスト';
const CUSTOMER_START_ROW  = 3;          // 1〜2行目は見出し。データは3行目から
const TOKEN_DAYS          = 30;         // 自動ログインの有効日数

// 新規登録の書き込み位置（2026-10-27〜本物のスプシ用）：最後に名前かIDが入っている行の下にある、
// NOだけ先に振ってある行（本物ではNOを先に振った空行が下に用意されている）へ順に書き込み、そのNOを使う。

/* ========== 顧客リストの列番号（A列 = 1） ========== */
const COL = {
  NO: 1, 外部申請: 2, Line誘導: 3, 名前: 4, ID: 5,
  年齢: 8, 地域: 9, 応募金額: 10, 応募日: 11, 案件名: 12,
  担当者: 13, 運用アカウント: 14, 媒体: 15, LINE追加: 16,
  ステータス: 19, 備考: 21, 重複: 22, 重複元NO: 23, 次工程: 24,
  // 本物のスプシ（2026-11-04 ユーザー確認）：Q列＝LINE登録日、R列＝面談日（どちらも「10/12」のような年なしの日付）
  LINE追加日: 17,
  面談予定日: 18
};
const COL_LAST = 24;  // X列まで読み書きする

/* ========== 選択肢（スプシの入力規則と完全一致・2026-09-06 実確認済み） ========== */
// 案件名（L列）：＋ は全角プラス（U+FF0B）。半角 + はスプシでエラーになる
const OPT_PROJECT = ['投稿作成＋SNS運用', 'アカウント作成＋SNS運用'];
// 媒体（O列）
const OPT_MEDIA   = ['CW', 'ランサーズ', 'シュフティ'];
// ステータス（S列）：スラッシュは半角 / 、「ﾌﾞﾛｯｸ」は半角カナ
const OPT_STATUS  = ['垢バン/否認', '公式ライン追加', '面談予約', '面談済み', '辞退/ﾌﾞﾛｯｸ', '対応不可'];
// 「未対応リスト」で対応完了とみなして非表示にするステータス（2026-09-13 追加：対応不可／垢バン・否認も完了扱い）
const MINE_DONE_STATUS = ['面談済み', '辞退/ﾌﾞﾛｯｸ', '対応不可', '垢バン/否認'];

/* ========== 地域・年代の表記ゆれ統一（2026-10-06 追加） ========== */
// 地域は「東京」のように都道府県の末尾（都/道/府/県）を外した形にそろえる（北海道のみ例外でそのまま）
const REGIONS_FULL = [
  '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県',
  '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県',
  '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県',
  '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'
];
function regionShort_(full) { return full === '北海道' ? full : full.replace(/[都道府県]$/, ''); }
const REGION_SHORT_SET = {};
REGIONS_FULL.forEach(function (f) { REGION_SHORT_SET[regionShort_(f)] = true; });

/** 地域を「東京」のような短い形にそろえる。空欄はOK。47都道府県のどれとも一致しなければエラー */
function normalizeRegion_(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '北海道') return '北海道';
  const stripped = s.replace(/[都道府県]$/, '');
  if (REGION_SHORT_SET[stripped]) return stripped;
  throw new Error('地域が都道府県名と一致しません：「' + s + '」（例：東京、大阪、福岡）');
}

/** 年代は数字だけにそろえる（「20代」「20歳」は自動で「20」に）。空欄はOK */
function normalizeAge_(raw) {
  const s = String(raw || '').trim().replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  if (!s) return '';
  const stripped = s.replace(/(代|歳|才)$/, '');
  if (!/^\d{1,3}$/.test(stripped)) throw new Error('年代は数字で入力してください（例：20）：「' + s + '」');
  return stripped;
}

/* ========== 数字管理（KPI）関連（2026-09-15 追加） ==========
 * YES数・採用数はステータスに追加せず、面談カレンダーで日別に入力した数を
 * システム実績シートに「種別=YES／採用」で記録する。
 * 目標値は採用者ごとに用意してもらう「別スプシ」内の「KPI目標」タブ
 * （列：対象月／指標／月次目標）から読み込む。そのスプシIDはメンバーマスタの
 * 「目標スプシID」列に保存する（未設定なら目標なしで実績のみ表示）。
 * ※このKPI目標タブは各採用者の“別スプシ”側に作ってもらうものなので、
 *   このシステム本体のスプシ（MGMT_SHEETS）には同名のシートは作らない。
 * 集計は「応募日が属する月」を基準にしたコホート方式（旧スプシと同じ考え方）。
 */
const KPI_RECRUITER_METRICS = ['応募数', 'LINE追加数', 'アポ日程切数', 'アポ予定数（予約）', 'アポ済数（面談完了）', 'YES数', '採用数'];
const KPI_ONE_METRICS       = ['1ON1予約数', '1ON1済み数'];   // 2026-11-06 追加（面談者が追う。採用のあと）
// 2026-11-10：アポ日程切数はアポ予定数（予約）と同じなので画面・目標から外す（KPI実績タブの列の並びは変えないため KPI_RECRUITER_METRICS は残す）
const KPI_SHOW_METRICS      = KPI_RECRUITER_METRICS.filter(function (m) { return m !== 'アポ日程切数'; });
const KPI_ALL_METRICS       = KPI_SHOW_METRICS.concat(KPI_ONE_METRICS);
const KPI_TARGET_SHEET_NAME = 'KPI目標';
// 2026-11-10：目標は全員分を1つのスプシ（「目標数字設定」）にまとめる。KPI目標・KPI実績タブに「担当」の列で人を分ける
const KPI_TARGET_SPREADSHEET_ID = '1srdlCuYzhr5-bqfu3Ujj6_Jxjv6JKl2z9tdtBCvp-Mo';

/* ========== 管理シートの見出し定義 ========== */
const MGMT_SHEETS = {
  'メンバーマスタ':          ['userId', 'passwordHash', '氏名', '表示担当者名', '役割', 'チーム', '権限', '有効', '目標スプシID', '固定面談担当'],
  'ユーザーアカウントマスタ': ['userId', 'アカウント名', '有効'],
  'ログイントークン':        ['tokenHash', 'userId', '最終アクセス日時', '有効期限', 'userAgent', '有効'],
  'システム実績':            ['日付', '顧客NO', '担当者', 'チーム', '種別', '数値', 'メモ', '更新者', '更新日時'],
  '操作履歴':                ['日時', 'userId', '内容', 'データ'],
  '面談担当割当':            ['顧客NO', 'ID', '面談担当', '更新者', '更新日時'],
  '1ON1管理':                ['顧客NO', 'ID', '名前', '担当者', '面談担当', '1ON1日', '1ON1済み日', '更新者', '更新日時', '辞退日', 'キャンセル日'],   // 辞退日：YESのあと辞退した日（2026-11-10）／キャンセル日：1ON1のキャンセル（2026-12-02）
  'LINE名':                  ['顧客NO', 'ID', 'LINE名', '更新者', '更新日時']   // 2026-11-10：名前とは別にLINEでの名前を覚える
};

/* ========== サンプルデータ（パスワードは全員 1234） ========== */
const SAMPLE_MEMBERS = [
  ['ajima',  '1234', '安嶋',   '安嶋',   '採用者', '安嶋G',   'admin'],
  ['sasaki', '1234', '佐々木', '佐々木', '採用者', '佐々木G', 'admin'],
  ['wakagi', '1234', '若木',   '若木',   '採用者', '若木G',   'member'],
  ['yamane', '1234', '山根',   '山根',   '運用者', '安嶋G',   'member'],
  ['tanaka', '1234', '田中',   '田中',   '運用者', '佐々木G', 'member'],
  ['suzuki', '1234', '鈴木',   '鈴木',   '運用者', '若木G',   'member']
];
const SAMPLE_ACCOUNTS = [
  ['ajima', 'gdcc'], ['ajima', 'ajima_sns'],
  ['sasaki', 'sasaki_cw'], ['wakagi', 'wakagi01'],
  ['yamane', 'yamane_a'], ['yamane', 'yamane_b'],
  ['tanaka', 'tanaka_cw'], ['suzuki', 'suzuki_cw']
];

/* ---- 速さ対策（2026-11-05）：1回の処理（サーバー呼び出し1回）の中では、スプシを開くのも
 *      同じシートを読むのも1度だけにして、書き込んだシートだけ読み直す ---- */
let SS_MEMO_ = null;
const SHEET_MEMO_ = {};
let GRID_MEMO_ = null;
const USER_MEMO_ = {};
function ss_() { return SS_MEMO_ || (SS_MEMO_ = SpreadsheetApp.openById(SPREADSHEET_ID)); }
/** シートに書き込んだあと呼ぶ：次に読むときは読み直す */
function invalidateSheet_(name) { delete SHEET_MEMO_[name]; }
/** 顧客リストのNO・ID・担当者などを書き換えたあと呼ぶ */
function invalidateCustomerGrid_() { GRID_MEMO_ = null; }

/* ---- 速さ対策B（2026-11-05）：顧客リストの中身（A〜X列）を、Googleのキャッシュに数分だけ覚えておく ----
 *  ・顧客一覧・未対応リスト・重複リスト・数字管理・面談カレンダーは、まずキャッシュから読む（約1万行を毎回読まない）
 *  ・システムで顧客を保存・登録・元に戻したときは、すぐにキャッシュを消す（次に読むときにスプシから読み直す）
 *  ・スプシに直接入力された分は、最大 CUST_CACHE_SEC 秒遅れて出る。画面の「再読込」は必ずスプシから読む
 *  ・キャッシュは1件100KBまでなので、gzipで縮めてから分けて入れる。日付は 'yyyy-MM-dd' の文字にして入れる */
const CUST_CACHE_KEY = 'cust_v1';
const CUST_CACHE_SEC = 180;
const CUST_CACHE_CHUNK = 90000;
let CUST_VALUES_MEMO_ = null;

function customerValues_(fresh) {
  if (CUST_VALUES_MEMO_ && !fresh) return CUST_VALUES_MEMO_;
  let cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  if (cache && !fresh) {
    try {
      const n = Number(cache.get(CUST_CACHE_KEY + ':n'));
      if (n > 0) {
        const keys = [];
        for (let i = 0; i < n; i++) keys.push(CUST_CACHE_KEY + ':' + i);
        const got = cache.getAll(keys);
        if (keys.every(function (k) { return got[k] != null; })) {
          const b64 = keys.map(function (k) { return got[k]; }).join('');
          const json = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip')).getDataAsString();
          CUST_VALUES_MEMO_ = JSON.parse(json);
          return CUST_VALUES_MEMO_;
        }
      }
    } catch (e) {}   // キャッシュが壊れていたらスプシから読む
  }
  const sh = ss_().getSheetByName(CUSTOMER_SHEET);
  const last = sh.getLastRow();
  const tz = Session.getScriptTimeZone();
  const raw = last >= CUSTOMER_START_ROW ? sh.getRange(CUSTOMER_START_ROW, 1, last - CUSTOMER_START_ROW + 1, COL_LAST).getValues() : [];
  const vals = raw.map(function (r) {
    return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v; });
  });
  CUST_VALUES_MEMO_ = vals;
  if (cache) try {
    const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(vals), 'application/json')).getBytes());
    const items = {};
    let n = 0;
    for (let i = 0; i < b64.length; i += CUST_CACHE_CHUNK) items[CUST_CACHE_KEY + ':' + (n++)] = b64.slice(i, i + CUST_CACHE_CHUNK);
    cache.putAll(items, CUST_CACHE_SEC);
    cache.put(CUST_CACHE_KEY + ':n', String(n), CUST_CACHE_SEC);   // 件数は最後に入れる（途中で読まれても壊れた値を使わない）
  } catch (e) {}   // キャッシュに入らなくても動くようにする
  return vals;
}

/* ---- ID索引（2026-11-26）：重複確認を速くするため「ID → そのIDのNO一覧」をGoogleのキャッシュに覚える ----
 *  正確さの守り方：①システムで登録したら索引に足す ②IDを直したら・元に戻したら作り直す
 *  ③スプシに直接書かれたら見張り役（onCustomerSheetEdit）が作り直す ④キャッシュが消えていたらスプシから作り直す
 *  さらに「登録する」を押したときは、今までどおりスプシを直接見て最終確認する（二重の安全）。 */
const IDX_CACHE_KEY = 'ididx_v1';
const IDX_CACHE_SEC = 21600;   // 6時間（上の①〜③で常に最新に保つ）
const IDX_CACHE_CHUNK = 90000;
function idIndexBuild_() {
  const sh = ss_().getSheetByName(CUSTOMER_SHEET);
  const last = sh.getLastRow();
  const idx = {};
  if (last >= CUSTOMER_START_ROW) {
    const n = last - CUSTOMER_START_ROW + 1;
    const ids = sh.getRange(CUSTOMER_START_ROW, COL.ID, n, 1).getValues();
    const nos = sh.getRange(CUSTOMER_START_ROW, COL.NO, n, 1).getValues();
    for (let i = 0; i < n; i++) {
      const id = String(ids[i][0] || '').trim();
      if (id) (idx[id] = idx[id] || []).push(nos[i][0]);
    }
  }
  idIndexPut_(idx);
  return idx;
}
function idIndexPut_(idx) {
  try {
    const cache = CacheService.getScriptCache();
    const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(idx), 'application/json')).getBytes());
    const items = {};
    let n = 0;
    for (let i = 0; i < b64.length; i += IDX_CACHE_CHUNK) items[IDX_CACHE_KEY + ':' + (n++)] = b64.slice(i, i + IDX_CACHE_CHUNK);
    cache.putAll(items, IDX_CACHE_SEC);
    cache.put(IDX_CACHE_KEY + ':n', String(n), IDX_CACHE_SEC);
  } catch (e) {}
}
function idIndexGet_() {
  try {
    const cache = CacheService.getScriptCache();
    const n = Number(cache.get(IDX_CACHE_KEY + ':n'));
    if (!(n > 0)) return null;
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(IDX_CACHE_KEY + ':' + i);
    const got = cache.getAll(keys);
    if (!keys.every(function (k) { return got[k] != null; })) return null;
    const b64 = keys.map(function (k) { return got[k]; }).join('');
    return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip')).getDataAsString());
  } catch (e) { return null; }
}
/** 索引を作り直してもらう（次に使うときにスプシから作る） */
function invalidateIdIndex_() {
  try { CacheService.getScriptCache().remove(IDX_CACHE_KEY + ':n'); } catch (e) {}
}
/** 登録したIDを索引に足す（索引が無ければ何もしない＝次に使うときに作り直す） */
function idIndexAdd_(pairs) {
  if (!pairs || !pairs.length) return;
  const idx = idIndexGet_();
  if (!idx) return;
  pairs.forEach(function (p) { (idx[p.id] = idx[p.id] || []).push(p.no); });
  idIndexPut_(idx);
}

/* ---- 見張り役（2026-11-26）：スプシに直接書かれたときに動く（setupWatcher で1回だけ取り付ける） ----
 *  ・顧客リストのA〜E列（NO・名前・ID）が書きかえられたら、ID索引を作り直す（重複確認がいつも最新になる）
 *  ・名前かIDが入ったのにA列（NO）が空の行には、A列の一番大きい番号の次を自動で入れる */
function onCustomerSheetEdit(e) {
  try {
    if (!e || !e.range) return;
    const sh = e.range.getSheet();
    if (sh.getName() !== CUSTOMER_SHEET) return;
    const r1 = e.range.getRow(), r2 = e.range.getLastRow();
    const c1 = e.range.getColumn(), c2 = e.range.getLastColumn();
    if (r2 < CUSTOMER_START_ROW) return;
    if (c1 > COL.ID || c2 < COL.NO) return;   // A〜E列にかからない書きかえは関係ない
    invalidateIdIndex_();
    const from = Math.max(r1, CUSTOMER_START_ROW);
    autoNumberRows_(sh, from, r2);
    // 2026-12-01：直接入力でも、同じIDの行すべてに重複の印を付ける（前のIDから変えたときは、前のIDの印も付け直す）
    const to = Math.min(r2, from + 300);
    const ids = sh.getRange(from, COL.ID, to - from + 1, 1).getValues().map(function (v) { return String(v[0] || '').trim(); }).filter(Boolean);
    if (r1 === r2 && c1 === c2 && c1 === COL.ID && e.oldValue != null) ids.push(String(e.oldValue).trim());
    if (ids.length) { recomputeDuplicatesForIds_(sh, ids); SpreadsheetApp.flush(); invalidateCustomerCache_(); }
    // 2026-12-02：一番下近くまで入力したら、行を足して続きのNOを入れておく
    if (sh.getMaxRows() - r2 < SPARE_MIN_ROWS) {
      const lk = LockService.getScriptLock();
      if (lk.tryLock(20000)) { try { ensureSpareRows_(sh, r2); SpreadsheetApp.flush(); } finally { lk.releaseLock(); } }
    }
  } catch (err) {
    console.error('onCustomerSheetEdit: ' + (err && err.message));
  }
}
/**
 * 2026-12-02：顧客リストの一番下の空き行が SPARE_MIN_ROWS 行を切ったら、一番下に SPARE_ADD_ROWS 行足す。
 * あわせて、最後のNOより下のNOが空の行に、続きのNO（今ある一番大きいNO＋1から）を入れる（手でNOを入れなくてよいように）。
 * lastDataRow＝名前かIDが入っている一番下の行（分からなければ、それ以下の行番号でよい）。戻り値：足した行数
 */
const SPARE_MIN_ROWS = 300, SPARE_ADD_ROWS = 1000;
function ensureSpareRows_(sh, lastDataRow) {
  let maxRows = sh.getMaxRows();
  let added = 0;
  if (maxRows - lastDataRow < SPARE_MIN_ROWS) {
    sh.insertRowsAfter(maxRows, SPARE_ADD_ROWS);
    added = SPARE_ADD_ROWS;
    maxRows = sh.getMaxRows();
  }
  const n = maxRows - CUSTOMER_START_ROW + 1;
  if (n <= 0) return added;
  const colA = sh.getRange(CUSTOMER_START_ROW, COL.NO, n, 1).getValues();
  let lastA = -1, max = 0;
  colA.forEach(function (v, i) {
    if (v[0] === '' || v[0] == null) return;
    lastA = i;
    const x = Number(v[0]);
    if (isFinite(x) && x > max) max = x;
  });
  const startIdx = Math.max(lastA + 1, lastDataRow - CUSTOMER_START_ROW + 1);
  if (startIdx < n) {
    const vals = [];
    for (let i = startIdx; i < n; i++) vals.push([++max]);
    sh.getRange(CUSTOMER_START_ROW + startIdx, COL.NO, vals.length, 1).setValues(vals);
    invalidateCustomerGrid_();
    invalidateCustomerCache_();
  }
  return added;
}

/** r1〜r2行のうち、名前かIDがあってA列（NO）が空の行に、次のNOを入れる */
function autoNumberRows_(sh, r1, r2) {
  if (r2 - r1 > 300) r2 = r1 + 300;
  const vals = sh.getRange(r1, 1, r2 - r1 + 1, COL.ID).getValues();
  const need = [];
  vals.forEach(function (v, i) {
    const has = String(v[COL.名前 - 1] || '').trim() || String(v[COL.ID - 1] || '').trim();
    if (has && (v[COL.NO - 1] === '' || v[COL.NO - 1] == null)) need.push(i);
  });
  if (!need.length) return 0;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 0;
  try {
    const last = sh.getLastRow();
    const colA = sh.getRange(CUSTOMER_START_ROW, COL.NO, last - CUSTOMER_START_ROW + 1, 1).getValues();
    let max = 0;
    colA.forEach(function (r) { const n = Number(r[0]); if (r[0] !== '' && isFinite(n) && n > max) max = n; });
    need.forEach(function (i) { max++; sh.getRange(r1 + i, COL.NO).setValue(max); });
    SpreadsheetApp.flush();
    invalidateCustomerGrid_();
    invalidateCustomerCache_();
    invalidateIdIndex_();
    return need.length;
  } finally {
    lock.releaseLock();
  }
}
/** 見張り役を取り付ける（エディタで1回だけ実行。最初にGoogleの「許可」が出る） */
function setupWatcher() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'onCustomerSheetEdit') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onCustomerSheetEdit').forSpreadsheet(SPREADSHEET_ID).onEdit().create();
  invalidateIdIndex_();
  const msg = '見張り役を取り付けました（顧客リストを直接書きかえると、重複確認の索引とNOが自動で整います）';
  Logger.log(msg);
  return msg;
}

/** システムで顧客リストに書き込んだあと呼ぶ（キャッシュを消す） */
/** 予約（アポ日程切）の記録のメモに入れる面談日（2026-12-01：面談予約数は予約した面談の日で数える） */
function bookMemo_(md) { return DATE_RE.test(String(md || '')) ? '面談日:' + md : ''; }
function bookDayFromMemo_(memo) {
  const m = String(memo || '').match(/面談日:(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function invalidateCustomerCache_() {
  CUST_VALUES_MEMO_ = null;
  try { CacheService.getScriptCache().remove(CUST_CACHE_KEY + ':n'); } catch (e) {}
}

/**
 * 新規登録の書き込み先を count 件ぶん返す（[{row, no}]）。
 * 最後に名前かIDが入っている行の下の行を上から順に使う。その行にNOが先に振ってあり、
 * まだ使われていない番号ならそのNOを使い、無ければ maxNo の続きの番号を振る。
 * 下に空き行が足りないときはエラー（行の挿入は他シートを巻き込むエラーの原因になったので行わない）。
 */
function findAppendSlots_(sh, count, maxNo, usedNos) {
  const maxRows = sh.getMaxRows();
  if (maxRows < CUSTOMER_START_ROW) throw new Error('顧客リストに書き込める行がありません。');
  const vals = sh.getRange(CUSTOMER_START_ROW, 1, maxRows - CUSTOMER_START_ROW + 1, COL.ID).getValues();
  let lastData = -1;
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][COL.名前 - 1] || '').trim() || String(vals[i][COL.ID - 1] || '').trim()) { lastData = i; break; }
  }
  const used = Object.assign({}, usedNos || {});
  let next = maxNo || 0;
  const slots = [];
  for (let i = lastData + 1; i < vals.length && slots.length < count; i++) {
    const raw = vals[i][COL.NO - 1];
    const pre = Number(raw);
    let no;
    if (raw !== '' && raw != null && isFinite(pre) && pre > 0 && !used[pre]) no = pre;
    else no = next + 1;
    used[no] = true;
    if (no > next) next = no;
    slots.push({ row: CUSTOMER_START_ROW + i, no: no });
  }
  if (slots.length < count) {
    throw new Error('顧客リストの下に空いている行が足りません（あと' + (count - slots.length) + '行必要）。スプシの一番下に行を追加してから、もう一度登録してください。');
  }
  return slots;
}


/* ============================================================
 *  Web アプリの入口
 * ============================================================ */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('顧客管理システム')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}


/* ============================================================
 *  rebuildMasters()  ―― 管理シートをまっさらに作り直す（初回のみ推奨）
 *   既存の「メンバーマスタ」等に別データが入っていても強制的に整え直します。
 *   ※ システム実績は消しません（見出しだけ用意）
 * ============================================================ */
function rebuildMasters() {
  const ss = ss_();
  const log = [];
  const wipe = ['メンバーマスタ', 'ユーザーアカウントマスタ', 'ログイントークン'];

  wipe.forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); log.push('新規作成: ' + name); }
    unprotect_(sh);
    sh.clear();
    sh.clearFormats();
    const headers = MGMT_SHEETS[name];
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    log.push('初期化: ' + name);
  });

  // メンバー投入
  const mSh = ss.getSheetByName('メンバーマスタ');
  const mRows = SAMPLE_MEMBERS.map(function (r) {
    return [r[0], hash_(r[1]), r[2], r[3], r[4], r[5], r[6], true];
  });
  mSh.getRange(2, 1, mRows.length, 8).setValues(mRows);
  log.push('メンバー ' + mRows.length + '件 投入');

  // アカウント投入
  const aSh = ss.getSheetByName('ユーザーアカウントマスタ');
  const aRows = SAMPLE_ACCOUNTS.map(function (r) { return [r[0], r[1], true]; });
  aSh.getRange(2, 1, aRows.length, 3).setValues(aRows);
  log.push('アカウント名 ' + aRows.length + '件 投入');

  // システム実績の見出しだけ用意
  ['システム実績'].forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    unprotect_(sh);
    const headers = MGMT_SHEETS[name];
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    log.push('見出し整備: ' + name);
  });

  const msg = 'rebuildMasters 完了\n----------------\n' + log.join('\n');
  Logger.log(msg);
  return msg;
}


/* ============================================================
 *  setup()  ―― 見出し整備 / サンプル投入（不足分のみ） / M列入力規則
 * ============================================================ */
function setup() {
  const ss = ss_();
  const log = [];

  // 1) 管理シートを作成／見出しを整備
  Object.keys(MGMT_SHEETS).forEach(function (name) {
    try {
      let sh = ss.getSheetByName(name);
      const created = !sh;
      if (!sh) sh = ss.insertSheet(name);
      unprotect_(sh);
      const headers = MGMT_SHEETS[name];
      sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sh.setFrozenRows(1);
      log.push((created ? '作成: ' : '確認: ') + name);
    } catch (e) {
      log.push('⚠ ' + name + ' でエラー: ' + e.message + ' → シートの保護を手動で外して再実行してください');
    }
  });

  // 2) サンプルメンバー（'ajima' が居なければ投入）
  try {
    const mSh = ss.getSheetByName('メンバーマスタ');
    const have = getMembers_().some(function (m) { return String(m.userId || '').trim(); });
    if (!have) {
      const rows = SAMPLE_MEMBERS.map(function (r) {
        return [r[0], hash_(r[1]), r[2], r[3], r[4], r[5], r[6], true];
      });
      mSh.getRange(mSh.getLastRow() + 1, 1, rows.length, 8).setValues(rows);
      log.push('サンプルメンバー ' + rows.length + '件を投入');
    } else {
      log.push('メンバーマスタに既存データあり → サンプル投入はスキップ');
    }
  } catch (e) { log.push('⚠ メンバー投入でエラー: ' + e.message); }

  // 3) サンプルの運用アカウント名
  try {
    const aSh = ss.getSheetByName('ユーザーアカウントマスタ');
    const have = getAccounts_().some(function (a) { return String(a.userId || '').trim(); });
    if (!have) {
      const rows = SAMPLE_ACCOUNTS.map(function (r) { return [r[0], r[1], true]; });
      aSh.getRange(aSh.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
      log.push('サンプルアカウント名 ' + rows.length + '件を投入');
    } else {
      log.push('ユーザーアカウントマスタに既存データあり → サンプル投入はスキップ');
    }
  } catch (e) { log.push('⚠ アカウント投入でエラー: ' + e.message); }

  // 4) 顧客リスト M列（担当者）の入力規則を「表示担当者名」リストで整備
  try {
    refreshOwnerValidation_();
    log.push('顧客リスト M列の入力規則を更新');
  } catch (e) { log.push('⚠ M列入力規則の更新でエラー: ' + e.message); }

  const msg = 'setup 完了\n----------------\n' + log.join('\n');
  Logger.log(msg);
  return msg;
}


/* ============================================================
 *  diagnose()  ―― 状態を確認（ログに出力）
 * ============================================================ */
function diagnose() {
  const ss = ss_();
  const out = [];
  Object.keys(MGMT_SHEETS).forEach(function (name) {
    const sh = ss.getSheetByName(name);
    if (!sh) { out.push('✗ ' + name + '：シートが存在しません'); return; }
    const lastRow = sh.getLastRow();
    const lastCol = sh.getLastColumn();
    const head = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].join(' | ') : '(空)';
    const prot = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length;
    out.push('● ' + name + '：' + lastRow + '行  見出し=[' + head + ']' + (prot ? '  ★保護あり' : ''));
  });
  out.push('----------------');
  const members = getMembers_();
  out.push('メンバー件数: ' + members.length);
  members.forEach(function (m) {
    out.push('  userId=' + m.userId + ' / 有効=' + m.有効 + '(' + truthy_(m.有効) + ')'
      + ' / passwordHashが1234のハッシュと一致=' + (String(m.passwordHash) === hash_('1234')));
  });
  out.push('hash_("1234") = ' + hash_('1234'));
  const r = login('ajima', '1234');
  out.push('login("ajima","1234") → ' + JSON.stringify(r));

  const msg = 'diagnose\n----------------\n' + out.join('\n');
  Logger.log(msg);
  return msg;
}


/* ============================================================
 *  補助：シート保護を外す（自分が編集者/オーナーのとき）
 * ============================================================ */
function unprotect_(sh) {
  try {
    sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) {
      try { if (p.canEdit()) p.remove(); } catch (e) {}
    });
    sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) {
      try { if (p.canEdit()) p.remove(); } catch (e) {}
    });
  } catch (e) {}
}

/** メンバーの表示担当者名リストを、顧客リスト M列の入力規則に設定する */
function refreshOwnerValidation_() {
  const ss = ss_();
  const cust = ss.getSheetByName(CUSTOMER_SHEET);
  if (!cust) throw new Error('「' + CUSTOMER_SHEET + '」シートが見つかりません');
  const names = getMembers_().filter(function (m) { return String(m.役割 || '').trim() !== '統括'; })   // 統括は顧客の担当にならない
                             .map(function (m) { return String(m.表示担当者名 || '').trim(); })
                             .filter(function (v) { return v; });
  mergeListValidation_(cust, COL.担当者, names);
}

/**
 * 顧客リストの列のプルダウン候補に、names のうちまだ無いものだけを足す（今ある候補は消さない）。
 * 本物のスプシには全員ぶんの候補が入っているので、置き換えずに足すだけにしている。
 */
function mergeListValidation_(cust, col, names) {
  names = (names || []).filter(function (v) { return v; });
  if (!names.length) return;
  const range = cust.getRange(CUSTOMER_START_ROW, col, cust.getMaxRows() - CUSTOMER_START_ROW + 1, 1);
  const cur = cust.getRange(CUSTOMER_START_ROW, col).getDataValidation();
  const isList = cur && cur.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST;
  const existing = isList ? (cur.getCriteriaValues()[0] || []).map(String) : [];
  const merged = existing.slice();
  names.forEach(function (n) { if (merged.indexOf(n) < 0) merged.push(n); });
  if (isList && merged.length === existing.length) return;   // 足すものが無い
  const builder = isList ? cur.copy() : SpreadsheetApp.newDataValidation().setAllowInvalid(true);
  range.setDataValidation(builder.requireValueInList(merged, true).build());
}

/** 管理者用：メンバーを増減したあとに手動実行すると M列の候補を更新できる */
function updateOwnerValidation() { return refreshOwnerValidation_(); }

/** 全ユーザーの運用アカウント名を、顧客リスト N列の入力規則に設定する */
function refreshAccountValidation_() {
  const ss = ss_();
  const cust = ss.getSheetByName(CUSTOMER_SHEET);
  if (!cust) throw new Error('「' + CUSTOMER_SHEET + '」シートが見つかりません');
  const names = getAccounts_()
    .filter(function (a) { return truthy_(a.有効); })
    .map(function (a) { return String(a.アカウント名 || '').trim(); })
    .filter(function (v, i, arr) { return v && arr.indexOf(v) === i; });
  mergeListValidation_(cust, COL.運用アカウント, names);
}

/** 管理者用：アカウントを増減したあとに手動実行すると N列の候補を更新できる */
function updateAccountValidation() { return refreshAccountValidation_(); }

/* ============================================================
 *  運用アカウントの追加（「新規登録」タブの「＋追加」から）
 *   自分（ログインユーザー）名義のアカウントとして追加し、
 *   顧客リスト N列のプルダウン候補も同時に更新する。
 * ============================================================ */
function addAccount(token, name) {
  const user = requireUser_(token);
  const accountName = String(name || '').trim();
  if (!accountName) throw new Error('アカウント名を入力してください。');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    const aSh = ss_().getSheetByName('ユーザーアカウントマスタ');
    const already = getAccounts_().some(function (a) {
      return String(a.userId).trim() === user.userId && String(a.アカウント名).trim() === accountName && truthy_(a.有効);
    });
    if (!already) {
      aSh.appendRow([user.userId, accountName, true]);
      invalidateSheet_('ユーザーアカウントマスタ');
    }
    refreshAccountValidation_();
  } finally {
    lock.releaseLock();
  }

  const myAccounts = getAccounts_()
    .filter(function (a) { return String(a.userId).trim() === user.userId && truthy_(a.有効); })
    .map(function (a) { return a.アカウント名; });
  return { ok: true, myAccounts: myAccounts };
}


/* ============================================================
 *  ハッシュ（SHA-256 → 16進文字列）
 * ============================================================ */
function hash_(str) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, String(str), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}


/* ============================================================
 *  シート読み取りユーティリティ
 * ============================================================ */
function sheetObjects_(name) {
  if (SHEET_MEMO_[name]) return SHEET_MEMO_[name];
  const sh = ss_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const values = sh.getDataRange().getValues();
  const headers = values.shift();
  const out = values.map(function (row, i) {
    const o = { _row: i + 2 };
    headers.forEach(function (h, c) { o[h] = row[c]; });
    return o;
  });
  SHEET_MEMO_[name] = out;
  return out;
}
function getMembers_()  { return sheetObjects_('メンバーマスタ'); }
function getAccounts_() { return sheetObjects_('ユーザーアカウントマスタ'); }

/** 「有効」列の値をゆるく真偽判定（チェックボックス / TRUE / ○ / 1 などを許容） */
function truthy_(v) {
  if (v === true || v === 1) return true;
  var s = String(v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === '有効' || s === '○' || s === 'yes' || s === 'y';
}


/* ============================================================
 *  認証
 * ============================================================ */
function login(userId, password) {
  userId = String(userId || '').trim();
  const m = getMembers_().find(function (x) {
    return String(x.userId).trim() === userId && truthy_(x.有効);
  });
  if (!m || !String(m.passwordHash || '').trim() || String(m.passwordHash) !== hash_(password)) {
    return { ok: false, message: 'ユーザーIDまたはパスワードが違います。' };
  }
  const token = Utilities.getUuid() + Utilities.getUuid();
  saveToken_(token, userId);
  return { ok: true, token: token, user: publicUser_(m) };
}

function autoLogin(token) {
  if (!token) return { ok: false };
  const tSh = ss_().getSheetByName('ログイントークン');
  if (!tSh) return { ok: false };
  const rows = sheetObjects_('ログイントークン');
  const th = hash_(token);
  const rec = rows.find(function (r) { return r.tokenHash === th && truthy_(r.有効); });
  if (!rec) return { ok: false };

  if (new Date(rec.有効期限).getTime() < Date.now()) {
    tSh.getRange(rec._row, 6).setValue(false);   // 期限切れ → 無効化
    invalidateSheet_('ログイントークン');
    return { ok: false };
  }
  const m = getMembers_().find(function (x) {
    return String(x.userId).trim() === String(rec.userId).trim() && truthy_(x.有効);
  });
  if (!m) return { ok: false };

  // 最終アクセスから6時間以上なら、期限を今日から30日先へ延長
  const lastAccess = new Date(rec.最終アクセス日時).getTime();
  if (isNaN(lastAccess) || Date.now() - lastAccess > 6 * 3600 * 1000) {
    const exp = new Date(); exp.setDate(exp.getDate() + TOKEN_DAYS);
    tSh.getRange(rec._row, 3, 1, 2).setValues([[new Date(), exp]]);
    invalidateSheet_('ログイントークン');
  }
  return { ok: true, user: publicUser_(m) };
}

function logout(token) {
  if (!token) return;
  try { CacheService.getScriptCache().remove(userCacheKey_(token)); } catch (e) {}   // 覚えていたログインも消す
  const tSh = ss_().getSheetByName('ログイントークン');
  const th = hash_(token);
  sheetObjects_('ログイントークン')
    .filter(function (r) { return r.tokenHash === th; })
    .forEach(function (r) { tSh.getRange(r._row, 6).setValue(false); });
  invalidateSheet_('ログイントークン');
}

function saveToken_(token, userId) {
  const tSh = ss_().getSheetByName('ログイントークン');
  const exp = new Date(); exp.setDate(exp.getDate() + TOKEN_DAYS);
  tSh.appendRow([hash_(token), userId, new Date(), exp, '', true]);
  invalidateSheet_('ログイントークン');
  compactTokens_(tSh);
}

/** ログイントークンのうち、無効・期限切れの行を片づける（ログインのたびに増えて、毎回の読み込みが遅くなるため） */
function compactTokens_(tSh) {
  const last = tSh.getLastRow();
  if (last < 3) return;
  const width = MGMT_SHEETS['ログイントークン'].length;
  const vals = tSh.getRange(2, 1, last - 1, width).getValues();
  const now = Date.now();
  const keep = vals.filter(function (r) {
    const exp = new Date(r[3]).getTime();
    return truthy_(r[5]) && !isNaN(exp) && exp >= now;
  });
  if (keep.length === vals.length) return;
  tSh.getRange(2, 1, last - 1, width).clearContent();
  if (keep.length) tSh.getRange(2, 1, keep.length, width).setValues(keep);
  invalidateSheet_('ログイントークン');
}

function publicUser_(m) {
  return {
    userId: m.userId, 氏名: m.氏名, 表示担当者名: m.表示担当者名,
    役割: m.役割, チーム: m.チーム, 権限: m.権限,
    // 2026-12-02：未対応リストで「自分の分／ほかのグループの分」を切り替えられる人（安嶋）と、ほかのグループ名
    seesAll: ALL_GROUP_VIEWERS.indexOf(String(m.表示担当者名 || '').trim()) >= 0,
    otherGroups: ALL_GROUP_VIEWERS.indexOf(String(m.表示担当者名 || '').trim()) >= 0
      ? kpiGroups_().map(function (g) { return g.key; }).filter(function (k) { return k !== String(m.表示担当者名 || '').trim(); }) : []
  };
}

/** すべてのサーバー関数の先頭で呼ぶ。トークンを検証してユーザーを返す
 *  2026-11-26：速さのため、確認できたログインは USER_CACHE_SEC 秒だけGoogleのキャッシュに覚える（毎回スプシを見ない） */
const USER_CACHE_SEC = 300;
function userCacheKey_(token) { return 'u2_' + hash_(token); }   // 2026-12-02 u2：seesAll を足したので古い覚えを使わない
function requireUser_(token) {
  if (token && USER_MEMO_[token]) return USER_MEMO_[token];
  let cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  if (cache && token) {
    try {
      const v = cache.get(userCacheKey_(token));
      if (v) { const u = JSON.parse(v); USER_MEMO_[token] = u; return u; }
    } catch (e) {}
  }
  const r = autoLogin(token);
  if (!r.ok) throw new Error('セッションが切れました。ページを再読み込みしてログインし直してください。');
  if (token) {
    USER_MEMO_[token] = r.user;
    if (cache) { try { cache.put(userCacheKey_(token), JSON.stringify(r.user), USER_CACHE_SEC); } catch (e) {} }
  }
  return r.user;
}


/* ============================================================
 *  ログイン後の初期データ
 * ============================================================ */
function getBootstrap(token) {
  const user = requireUser_(token);
  const myAccounts = getAccounts_()
    .filter(function (a) { return String(a.userId).trim() === user.userId && truthy_(a.有効); })
    .map(function (a) { return a.アカウント名; });
  const owners = interviewerNames_();
  // 2026-11-09：顧客リストの担当者（M列）のプルダウンに、メンバー全員（運用者も）の名前を足す（今ある候補は消さない）
  try { refreshOwnerValidation_(); } catch (e) {}
  let targetSheetId = '';
  if (user.役割 === '採用者') {
    const rec = getMembers_().find(function (m) { return String(m.userId).trim() === user.userId; });
    targetSheetId = rec ? String(rec.目標スプシID || '').trim() : '';
  }
  return {
    user: user,
    myAccounts: myAccounts,
    extraAccounts: extraAccountsFor_(user),   // 2026-12-02：安嶋だけ、早藤さんのアカウントも選べる
    owners: owners,
    options: { media: OPT_MEDIA, project: OPT_PROJECT, status: OPT_STATUS },
    targetSheetId: targetSheetId,
    ownerNames: ownerNames_()   // 顧客一覧の「担当者」で絞り込む候補（運用者も入れる）
  };
}

/** 顧客一覧の「担当者」の絞り込み候補：顧客リスト担当者列のプルダウンの名前＋メンバー全員（面談担当・運用者）の表示担当者名 */
function ownerNames_() {
  const out = [];
  const add = function (v) { v = String(v || '').trim(); if (v && out.indexOf(v) < 0) out.push(v); };
  try {
    const cust = ss_().getSheetByName(CUSTOMER_SHEET);
    const dv = cust.getRange(CUSTOMER_START_ROW, COL.担当者).getDataValidation();
    if (dv && dv.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
      (dv.getCriteriaValues()[0] || []).forEach(add);
    }
  } catch (e) {}
  getMembers_().forEach(function (m) { if (truthy_(m.有効) && String(m.役割 || '').trim() !== '統括') add(m.表示担当者名); });
  return out;
}


/* ============================================================
 *  顧客一覧（全チーム表示）／未対応リスト（自分の担当のみ）
 *
 *  顧客リストは過去データが複数の場所に分かれて入っている（行の位置が
 *  新しい／古いを意味しない）ため、並び順は行の位置ではなく応募日・NO列で判定する。
 *   - mode='recent'（既定）：NOが大きい順（新しい順）に limit 件だけ返す
 *   - mode='search'         ：全行を走査し、条件（月・媒体・案件名・担当者・
 *                             ステータス・重複ありのみ等）に合うものを、
 *                             応募日が古い順（同日はNO昇順）で最大 limit 件返す
 *   - mode='mine'           ：ログインユーザーが担当した顧客のうち、重複と
 *                             完了ステータス（面談済み／辞退・ブロック）を
 *                             除いたものを、応募日が古い順で返す（未対応リスト用）
 *
 *  戻り値： { rows:[...], total, scanned, truncated, mode }
 * ============================================================ */
function getCustomers(token, opts) {
  const user = requireUser_(token);
  opts = opts || {};
  const q = opts.query || {};
  // 2026-11-25：「重複ありのみ」で探すとき（顧客一覧・重複リスト）は全部出す（上限 20000）。ふだんは 2000 まで
  const cap = q.dupOnly ? 20000 : 2000;
  const limit = Math.min(Math.max(Number(opts.limit) || 500, 1), cap);
  const mode = (opts.mode === 'search') ? 'search' : (opts.mode === 'mine') ? 'mine' : 'recent';

  const tz = Session.getScriptTimeZone();
  const values = customerValues_(!!opts.fresh);   // 「再読込」のときだけスプシから読み直す
  if (!values.length) return { rows: [], total: 0, scanned: 0, truncated: false, mode: mode };

  const word = String(q.word || '').trim().toLowerCase();
  // まとめて検索（2026-11-13）：アカウント名（ID）か名前を複数まとめて探す（大文字小文字・空白は無視して完全一致）
  const multi = (Array.isArray(q.multi) ? q.multi : []).map(multiKey_).filter(Boolean);
  const multiSet = {};
  multi.forEach(function (k) { multiSet[k] = true; });
  const seenAll = {}, seenScope = {};   // 顧客リストのどこかにいた／この一覧の対象として出した
  const me = String(user.表示担当者名 || '').trim();
  const isAdmin = String(user.権限 || '').trim() === 'admin';
  const idx = assignIndex_();
  const ivSetC = interviewerSet_();
  // 1ON1済みの方（顧客NO|ID）。面談済みで1ON1済みの方は顧客一覧でオレンジ色にする（2026-11-09）
  const oneDoneSet = {};
  oneOnOneRows_().forEach(function (o) { if (DATE_RE.test(o.doneDay)) oneDoneSet[assignKey_(o.no, o.id)] = true; });
  const matched = [];
  values.forEach(function (r) {
    const name = String(r[COL.名前 - 1] || '').trim();
    const id = String(r[COL.ID - 1] || '').trim();
    if (!name && !id) return;   // 空行はスキップ
    let hits = null;
    if (multi.length) {
      const kId = multiKey_(id), kNm = multiKey_(name);
      hits = [];
      if (kId && multiSet[kId]) hits.push(kId);
      if (kNm && multiSet[kNm] && kNm !== kId) hits.push(kNm);
      if (!hits.length) return;
      hits.forEach(function (k) { seenAll[k] = true; });
    }
    const o = mapCustomerRow_(r, tz);
    const iv = interviewerOf_(idx, o.no, o.ID, o.運用アカウント, o.担当者);
    const isOwner = String(o.担当者 || '').trim() === me;
    o.面談担当 = iv ? iv.name : '';
    o.面談担当個別 = iv ? iv.manual : '';
    // 未対応リストに出す（担当者か面談担当が自分。統括は全員分。安嶋は面談担当のグループ（安嶋・佐々木・若木）に入る顧客だけ＝他チームは出さない 2026-12-02）
    const inGroups = !!iv || !!ivSetC[String(o.担当者 || '').trim()];
    const mineRow = isOwner || !!(iv && iv.name === me) || isBoss_(user) || (seesAllGroups_(user) && inGroups);
    o.編集可 = mineRow || isAdmin;                          // 管理者は全員の顧客を直せる
    o.出る理由 = isOwner ? '担当者' : (iv && iv.name === me ? iv.why : '');
    o.mine = isOwner || !!(iv && iv.name === me);          // 自分の分か（安嶋の未対応リストの切り替え用。2026-12-02）
    o.oneDone = o.ステータス === '面談済み' && !!oneDoneSet[assignKey_(o.no, o.ID)];

    if (mode === 'search') {
      if (word) {
        const hay = ((o.名前 || '') + ' ' + (o.ID || '') + ' ' + (o.運用アカウント || '')).toLowerCase();
        if (hay.indexOf(word) < 0) return;
      }
      if (q.media && o.媒体 !== q.media) return;
      if (q.project && o.案件名 !== q.project) return;
      if (q.owner && o.担当者 !== q.owner) return;
      if (q.status && o.ステータス !== q.status) return;
      if (q.dupOnly && String(o.重複 || '').indexOf('重複') < 0) return;
      if (q.month && String(o.応募日 || '').indexOf(q.month) !== 0) return;
    } else if (mode === 'mine') {
      // 「未対応リスト」：担当者か面談担当が自分の顧客のうち、重複と完了ステータス（面談済み／辞退・ブロック／対応不可／垢バン・否認）を除いたもの
      if (!mineRow) return;
      if (String(o.重複 || '').indexOf('重複') >= 0) return;
      if (MINE_DONE_STATUS.indexOf(o.ステータス) >= 0) return;
      if (word) {
        const hay = ((o.名前 || '') + ' ' + (o.ID || '')).toLowerCase();
        if (hay.indexOf(word) < 0) return;
      }
    }
    if (hits) hits.forEach(function (k) { seenScope[k] = true; });
    matched.push(o);
  });

  if (mode === 'recent') {
    matched.sort(function (a, b) { return (Number(b.no) || 0) - (Number(a.no) || 0); });   // NOが大きい＝新しい順
  } else {
    // 検索結果／未対応リストは、応募日が古い順（同日はNOが小さい順）
    matched.sort(function (a, b) {
      const da = a.応募日 || '', db = b.応募日 || '';
      if (da !== db) return da < db ? -1 : 1;
      return (Number(a.no) || 0) - (Number(b.no) || 0);
    });
  }

  // 2026-12-02：安嶋の未対応リストは「自分の分」と「ほかのグループの分」でそれぞれ上限まで出す
  //   （まとめて上限で切ると、ほかのグループの古い方で埋まって自分の分が0件になるため）
  let rowsOut = matched.slice(0, limit), sideTotals = null;
  if (mode === 'mine' && seesAllGroups_(user) && !isBoss_(user)) {
    const meRows = matched.filter(function (o) { return o.mine; }), otRows = matched.filter(function (o) { return !o.mine; });
    rowsOut = meRows.slice(0, limit).concat(otRows.slice(0, limit));
    sideTotals = { me: meRows.length, others: otRows.length, limit: limit };
  }
  return {
    rows: rowsOut,
    total: matched.length,
    scanned: values.length,
    truncated: rowsOut.length < matched.length,
    sideTotals: sideTotals,
    mode: mode,
    // まとめて検索の結果：notFound＝顧客リストにいない、outside＝いるがこの一覧の対象外（未対応リストなら面談済み・辞退・重複・自分の担当でない など）
    multi: multi.length ? {
      notFound: multi.filter(function (k) { return !seenAll[k]; }),
      outside: multi.filter(function (k) { return seenAll[k] && !seenScope[k]; })
    } : null
  };
}

/** まとめて検索の照合用：小文字にして空白（全角も）を取る */
function multiKey_(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[\s\u3000]+/g, '');
}

/* ============================================================
 *  顧客一覧の「対象月」プルダウン用：応募日(K列)に存在する年月の一覧を返す
 * ============================================================ */
function getMonthOptions(token) {
  requireUser_(token);
  const tz = Session.getScriptTimeZone();
  const set = {};
  customerValues_().forEach(function (r) {
    const v = r[COL.応募日 - 1];
    if (!v) return;
    const ym = (v instanceof Date) ? Utilities.formatDate(v, tz, 'yyyy-MM') : String(v).slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) set[ym] = true;
  });
  return Object.keys(set).sort();   // 昇順（古い月→新しい月）
}

/* ============================================================
 *  面談担当（2026-11-04 追加）
 *   顧客ごとの面談担当は、次の順で決まる。
 *    1) 「面談担当割当」シートで個別に決めた人（イレギュラーのとき顧客一覧の編集で変える）
 *    2) その顧客の担当者（M列）が運用者なら、その運用者の「固定面談担当」（メンバー管理で決める）
 *       ※本物のスプシでは、担当者列に顧客を登録した運用者の名前が入っている
 *    3) その顧客の運用アカウントを使っている運用者の「固定面談担当」
 *   未対応リスト・面談カレンダー・編集できる顧客は「担当者（M列）が自分」か「面談担当が自分」の顧客。
 * ============================================================ */
function assignKey_(no, id) { return String(no) + '|' + String(id || '').trim(); }

/** 面談担当を決めるための索引：{ nameTo: {運用者名: {operator, interviewer}}, acctTo: {アカウント名: 同}, overrides: {NO|ID: {name, row}} } */
function assignIndex_() {
  const byUserId = {};
  const nameTo = {};
  getMembers_().forEach(function (m) {
    if (!truthy_(m.有効)) return;
    const uid = String(m.userId || '').trim();
    if (uid) byUserId[uid] = m;
    const nm = String(m.表示担当者名 || '').trim();
    const fixed = String(m.固定面談担当 || '').trim();
    if (nm && fixed && String(m.役割 || '').trim() === '運用者') nameTo[nm] = { operator: nm, interviewer: fixed };
  });
  const acctTo = {};
  getAccounts_().forEach(function (a) {
    if (!truthy_(a.有効)) return;
    const m = byUserId[String(a.userId || '').trim()];
    if (!m || String(m.役割 || '').trim() !== '運用者') return;
    acctTo[String(a.アカウント名 || '').trim()] = {
      operator: String(m.表示担当者名 || m.氏名 || '').trim(),
      interviewer: String(m.固定面談担当 || '').trim()
    };
  });
  const overrides = {};
  sheetObjects_('面談担当割当').forEach(function (r) {
    const name = String(r.面談担当 || '').trim();
    if (name) overrides[assignKey_(r.顧客NO, r.ID)] = { name: name, row: r._row };
  });
  return { nameTo: nameTo, acctTo: acctTo, overrides: overrides };
}

/** その顧客の面談担当（{name, why}、決まっていなければ null）。why は未対応リストに出す印 */
function interviewerOf_(idx, no, id, account, owner) {
  const o = idx.overrides[assignKey_(no, id)];
  if (o) return { name: o.name, why: '追加', manual: o.name };
  const n = (idx.nameTo || {})[String(owner || '').trim()];
  if (n) return { name: n.interviewer, why: '運用者：' + n.operator, manual: '' };
  const a = idx.acctTo[String(account || '').trim()];
  if (a && a.interviewer) return { name: a.interviewer, why: '運用者：' + a.operator, manual: '' };
  return null;
}

/** 面談担当の候補：顧客リスト「担当者」列のプルダウンの名前＋メンバーマスタの面談担当（採用者）。運用者として登録した人は除く */
function interviewerNames_() {
  const out = [];
  const ops = getMembers_().filter(function (m) { return truthy_(m.有効) && ['運用者', '統括'].indexOf(String(m.役割 || '').trim()) >= 0; })
    .map(function (m) { return String(m.表示担当者名 || '').trim(); });
  const add = function (v) { v = String(v || '').trim(); if (v && out.indexOf(v) < 0 && ops.indexOf(v) < 0) out.push(v); };
  try {
    const cust = ss_().getSheetByName(CUSTOMER_SHEET);
    const dv = cust.getRange(CUSTOMER_START_ROW, COL.担当者).getDataValidation();
    if (dv && dv.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
      (dv.getCriteriaValues()[0] || []).forEach(add);
    }
  } catch (e) {}
  getMembers_().forEach(function (m) {
    if (truthy_(m.有効) && String(m.役割 || '').trim() === '採用者') add(m.表示担当者名);
  });
  return out;
}

/** 管理シートが無ければ見出しつきで作って返す */
function mgmtSheet_(name) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name, ss.getNumSheets());
    const h = MGMT_SHEETS[name];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/**
 * 顧客の面談担当を個別に決める（イレギュラーのとき。顧客一覧の編集から）。name='' で個別の指定を消す
 * （運用者の固定面談担当に戻る）。ログインしていれば誰でも変えられる（他のグループから来た顧客を引き取るため）。
 */
function setInterviewer(token, no, id, name) {
  const user = requireUser_(token);
  name = String(name || '').trim();
  id = String(id || '').trim();
  if (name && interviewerNames_().indexOf(name) < 0) throw new Error('面談担当が候補にありません：「' + name + '」');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    const before = writeInterviewer_(no, id, name, user);
    if (before !== name) {
      recordUndo_(user, 'NO:' + no + ' 面談担当を' + (name ? '「' + name + '」に' : '個別指定なしに') + '変更',
        { kind: 'interviewer', no: Number(no), id: id, before: before, after: name });
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================
 *  LINE名（2026-11-10）：顧客リストの名前は変えずに、LINEでの名前を「LINE名」シートに覚える
 *   （顧客NO＋IDで1人1行）。面談カレンダー・今日の面談から入れる。空にすると行を消す。
 * ============================================================ */
/** 'NO|ID' → LINE名 */
function lineNameMap_() {
  const out = {};
  sheetObjects_('LINE名').forEach(function (r) {
    const v = String(r.LINE名 == null ? '' : r.LINE名).trim();
    if (v) out[assignKey_(r.顧客NO, r.ID)] = v;
  });
  return out;
}
/** LINE名を入れる・直す・消す（自分の顧客だけ。管理者・統括は全員分） */
function setLineName(token, no, id, name) {
  const user = requireUser_(token);
  name = String(name == null ? '' : name).trim();
  if (name.length > 100) throw new Error('LINE名が長すぎます（100文字まで）。');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    const sh = ss_().getSheetByName(CUSTOMER_SHEET);
    const row = findOwnRow_(sh, no, user, 'LINE名を更新', id);
    const cid = String(sh.getRange(row, COL.ID).getValue() || '').trim();
    const ls = mgmtSheet_('LINE名');
    const key = assignKey_(no, cid);
    sheetObjects_('LINE名')
      .filter(function (r) { return assignKey_(r.顧客NO, r.ID) === key; })
      .map(function (r) { return r._row; })
      .sort(function (a, b) { return b - a; })
      .forEach(function (r) { ls.deleteRow(r); });
    if (name) {
      const r = ls.getLastRow() + 1;
      ls.getRange(r, 2, 1, 2).setNumberFormat('@');   // IDとLINE名は文字のまま残す（数字だけの名前が数に変わらないように）
      ls.getRange(r, 1, 1, 5).setValues([[Number(no), cid, name, user.表示担当者名, new Date()]]);
    }
    invalidateSheet_('LINE名');
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** 面談担当割当シートに書く（''なら行を消す）。変更前の名前を返す */
function writeInterviewer_(no, id, name, user) {
  const sh = mgmtSheet_('面談担当割当');
  const key = assignKey_(no, id);
  const rows = sheetObjects_('面談担当割当').filter(function (r) { return assignKey_(r.顧客NO, r.ID) === key; });
  const before = rows.length ? String(rows[0].面談担当 || '').trim() : '';
  rows.map(function (r) { return r._row; }).sort(function (a, b) { return b - a; }).forEach(function (row) { sh.deleteRow(row); });
  if (name) sh.appendRow([Number(no), id, name, user.表示担当者名, new Date()]);
  invalidateSheet_('面談担当割当');
  return before;
}

/**
 * 顧客リストからNOで行を探し、自分が担当した顧客であることを確認して行番号を返す。
 * 権限がない／見つからない場合は例外を投げる（更新系の関数で共通して使う）。
 * matchId を渡すと、IDも合う行だけを対象にする（同じNOの別人を取り違えないため）。
 * 管理者（権限 admin）は、自分の担当でない顧客も対象にできる。
 */
function findOwnRow_(sh, no, user, errLabel, matchId) {
  const last = sh.getLastRow();
  if (last < CUSTOMER_START_ROW) throw new Error('対象の顧客が見つかりません。');
  // 本物のスプシには同じNOが複数行あることがあるため、NOと担当者の両方が合う行を探す
  // 担当者（M列）が自分の行が無ければ、面談担当が自分の行も対象にする（未対応リストに出る顧客は直せる）
  const key = (sh.getSheetId ? sh.getSheetId() : sh) ;
  if (!GRID_MEMO_ || GRID_MEMO_.key !== key || GRID_MEMO_.last !== last) {
    GRID_MEMO_ = { key: key, last: last, vals: sh.getRange(CUSTOMER_START_ROW, 1, last - CUSTOMER_START_ROW + 1, COL.運用アカウント).getValues() };
  }
  const vals = GRID_MEMO_.vals;
  const me = String(user.表示担当者名 || '').trim();
  let found = false;
  let hits = [];
  const cand = [];
  for (let i = 0; i < vals.length; i++) {
    if (vals[i][COL.NO - 1] === '' || Number(vals[i][COL.NO - 1]) !== Number(no)) continue;
    if (!String(vals[i][COL.名前 - 1] || '').trim() && !String(vals[i][COL.ID - 1] || '').trim()) continue;   // NOだけ振ってある空行
    if (matchId != null && matchId !== '' && String(vals[i][COL.ID - 1] || '').trim() !== String(matchId).trim()) continue;
    found = true;
    if (String(vals[i][COL.担当者 - 1] || '').trim() === me) hits.push(CUSTOMER_START_ROW + i);
    else cand.push(i);
  }
  if (!found) throw new Error('NO:' + no + ' の顧客が見つかりません。');
  if (!hits.length && cand.length) {
    const idx = assignIndex_();
    hits = cand.filter(function (i) {
      const iv = interviewerOf_(idx, vals[i][COL.NO - 1], vals[i][COL.ID - 1], vals[i][COL.運用アカウント - 1], vals[i][COL.担当者 - 1]);
      return iv && iv.name === me;
    }).map(function (i) { return CUSTOMER_START_ROW + i; });
  }
  if (!hits.length && cand.length && (String(user.権限 || '').trim() === 'admin' || isBoss_(user))) {
    hits = cand.map(function (i) { return CUSTOMER_START_ROW + i; });   // 管理者・統括は全員の顧客を直せる（統括は2026-11-11〜）
  }
  if (!hits.length) throw new Error('自分が担当者か面談担当の顧客のみ' + (errLabel || '更新') + 'できます。');
  if (hits.length > 1) throw new Error('NO:' + no + ' の顧客がスプシに' + hits.length + '行あります。スプシでNOを直してから操作してください。');
  return hits[0];
}

/** システム実績に、その顧客NOでまだ記録されていない種別だけ追記する（二重記録を防ぐ）。
 *  dateStr を指定すると、その日付で記録する（省略時は今日）。 */
function logJissekiOnce_(no, user, type, dateStr) {
  const already = sheetObjects_('システム実績').some(function (r) {
    return Number(r.顧客NO) === Number(no) && r.種別 === type;
  });
  if (already) return false;
  addJisseki_(no, user, type, 1, dateStr);
  return true;
}

/* ============================================================
 *  元に戻す（操作履歴）（2026-09-22 追加）
 *   顧客の更新（LINE追加／ステータス／面談予定日／面談実施チェック）と、
 *   カレンダーのYES数・採用数の保存を、操作の直前の状態に戻せる。
 *   - 戻せるのは自分の操作だけ。直近 UNDO_KEEP 件・UNDO_DAYS 日以内。
 *   - 操作したあとに別の変更（他の人を含む）が入っていたら、戻さずにエラーにする。
 *   - 履歴は「操作履歴」シートに、操作ごとに1行（内容＋JSON）で残す。
 * ============================================================ */
const UNDO_SHEET = '操作履歴';
const UNDO_KEEP = 10;
const UNDO_DAYS = 7;
const CUSTOMER_JIS_TYPES = ['LINE追加', 'アポ日程切', '面談完了', '面談キャンセル'];   // 面談キャンセル：2026-12-03
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function undoSheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(UNDO_SHEET);
  if (!sh) {
    sh = ss.insertSheet(UNDO_SHEET);
    const h = MGMT_SHEETS[UNDO_SHEET];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 'yyyy-mm-dd' → 'm/d'（年を出さない表示用） */
function mdShort_(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  return m ? Number(m[2]) + '/' + Number(m[3]) : String(ymd || '');
}

function recordUndo_(user, label, payload) {
  const sh = undoSheet_();
  sh.appendRow([new Date(), user.userId, label, JSON.stringify(payload)]);
  invalidateSheet_(UNDO_SHEET);
  pruneUndo_(sh, user.userId);
}

/** 古い履歴（UNDO_DAYS日より前）と、そのユーザーの UNDO_KEEP 件を超えた分を消す */
function pruneUndo_(sh, userId) {
  const last = sh.getLastRow();
  if (last < 2) return;
  const vals = sh.getRange(2, 1, last - 1, 2).getValues();
  const limit = new Date().getTime() - UNDO_DAYS * 24 * 60 * 60 * 1000;
  const del = [], mine = [];
  vals.forEach(function (r, i) {
    const row = i + 2;
    const t = (r[0] instanceof Date) ? r[0].getTime() : 0;
    if (t < limit) { del.push(row); return; }
    if (String(r[1]).trim() === userId) mine.push(row);
  });
  if (mine.length > UNDO_KEEP) {
    mine.slice(0, mine.length - UNDO_KEEP).forEach(function (row) { del.push(row); });
  }
  del.sort(function (a, b) { return b - a; }).forEach(function (row) { sh.deleteRow(row); });
  if (del.length) invalidateSheet_(UNDO_SHEET);
}

/** そのユーザーの有効な履歴（古い→新しい順） */
function userUndoEntries_(user) {
  const limit = new Date().getTime() - UNDO_DAYS * 24 * 60 * 60 * 1000;
  return sheetObjects_(UNDO_SHEET).filter(function (r) {
    const t = (r.日時 instanceof Date) ? r.日時.getTime() : 0;
    return String(r.userId).trim() === user.userId && t >= limit;
  });
}

/** 「元に戻す」ボタン用：戻せる件数と、直前の操作の内容 */
function getUndoInfo(token) {
  const user = requireUser_(token);
  const es = userUndoEntries_(user);
  return { count: es.length, label: es.length ? String(es[es.length - 1].内容) : '' };
}

/** 顧客1行の状態（登録項目一式、withJis=trueなら数字の記録も）を取る */
function customerSnapshot_(sh, row, no, withJis) {
  const tz = Session.getScriptTimeZone();
  const v = sh.getRange(row, 1, 1, COL_LAST).getValues()[0];
  const snap = {
    name: String(v[COL.名前 - 1] || ''),
    id: String(v[COL.ID - 1] || ''),
    line: v[COL.LINE追加 - 1] === true,
    lineDate: meetingDate_(v[COL.LINE追加日 - 1], v[COL.応募日 - 1], tz),
    status: String(v[COL.ステータス - 1] || '').trim(),
    md: meetingDate_(v[COL.面談予定日 - 1], v[COL.応募日 - 1], tz),
    age: String(v[COL.年齢 - 1] || ''),
    region: String(v[COL.地域 - 1] || ''),
    amount: (v[COL.応募金額 - 1] === '' || v[COL.応募金額 - 1] == null) ? '' : String(v[COL.応募金額 - 1]),
    note: String(v[COL.備考 - 1] || ''),
    project: String(v[COL.案件名 - 1] || ''),
    account: String(v[COL.運用アカウント - 1] || ''),
    media: String(v[COL.媒体 - 1] || ''),
    applied: fmtDate_(v[COL.応募日 - 1], tz),   // 応募日（K列）。2026-12-02 から顧客一覧の編集で直せる
    owner: String(v[COL.担当者 - 1] || '').trim()   // 担当者（M列）。2026-12-02 アカウントを早藤さんのにすると変わる
  };
  if (withJis) {
    snap.jis = sheetObjects_('システム実績').filter(function (r) {
      return Number(r.顧客NO) === Number(no) && CUSTOMER_JIS_TYPES.indexOf(r.種別) >= 0;
    }).map(function (r) {
      return [fmtDate_(r.日付, tz), r.種別, (r.数値 === '' || r.数値 == null) ? 1 : Number(r.数値)];
    });
  }
  return snap;
}

function jisKey_(arr) {
  return (arr || []).map(function (j) { return JSON.stringify(j); }).sort().join('|');
}

/** 2つのスナップショットの登録項目（jis除く）が完全に同じか。
 *  media・lineDate は後から追加した項目なので、どちらかに無い（undo履歴がこの変更より前に記録された）場合は比較をスキップする。 */
function snapsEqual_(a, b) {
  const mediaOk = (a.media === undefined || b.media === undefined) ? true : a.media === b.media;
  const lineDateOk = (a.lineDate === undefined || b.lineDate === undefined) ? true : a.lineDate === b.lineDate;
  const appliedOk = (a.applied === undefined || b.applied === undefined) ? true : a.applied === b.applied;
  const ownerOk = (a.owner === undefined || b.owner === undefined) ? true : a.owner === b.owner;
  return a.name === b.name && a.id === b.id && a.line === b.line && a.status === b.status && a.md === b.md
    && a.age === b.age && a.region === b.region && a.amount === b.amount && a.note === b.note
    && a.project === b.project && a.account === b.account && mediaOk && lineDateOk && appliedOk && ownerOk;
}

/** 日付の列（Q列＝LINE登録日／R列＝面談日）に 'yyyy-mm-dd' を書く（空なら消す）。
 *  本物のスプシは「10/12」の見た目なので、日付として入れて表示形式を M/d にそろえる。入力規則があっても書けるようにする */
function setDateCell_(sh, row, col, ymd) {
  const cell = sh.getRange(row, col);
  if (!ymd) { cell.clearContent(); return; }
  if (!DATE_RE.test(ymd)) { cell.setValue(ymd); return; }
  const p = ymd.split('-');
  cell.clearDataValidations();
  cell.setNumberFormat('M/d');
  cell.setValue(new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
}

/** 面談日セル（R列）に書く */
function setMeetingCell_(sh, row, md) {
  setDateCell_(sh, row, COL.面談予定日, md);
}

/** 今日の日付（'yyyy-mm-dd'） */
function todayYmd_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function writeCustomerCells_(sh, row, snap) {
  sh.getRange(row, COL.名前).setValue(snap.name);
  sh.getRange(row, COL.ID).setValue(snap.id);
  invalidateCustomerGrid_();
  invalidateIdIndex_();   // IDが戻ることがあるので、重複確認の索引も作り直す（2026-11-26）
  sh.getRange(row, COL.LINE追加).setValue(snap.line === true);
  if (snap.lineDate !== undefined) setDateCell_(sh, row, COL.LINE追加日, snap.lineDate);
  const sc = sh.getRange(row, COL.ステータス);
  if (snap.status) sc.setValue(snap.status); else sc.clearContent();
  setMeetingCell_(sh, row, snap.md);
  const ac = sh.getRange(row, COL.年齢); if (snap.age) ac.setValue(snap.age); else ac.clearContent();
  const rc = sh.getRange(row, COL.地域); if (snap.region) rc.setValue(snap.region); else rc.clearContent();
  const amc = sh.getRange(row, COL.応募金額); if (snap.amount !== '') amc.setValue(Number(snap.amount)); else amc.clearContent();
  const nc = sh.getRange(row, COL.備考); if (snap.note) nc.setValue(snap.note); else nc.clearContent();
  sh.getRange(row, COL.案件名).setValue(snap.project);
  sh.getRange(row, COL.運用アカウント).setValue(snap.account);
  if (snap.media != null) sh.getRange(row, COL.媒体).setValue(snap.media);
  if (snap.applied !== undefined && DATE_RE.test(snap.applied)) setAppliedCell_(sh, row, snap.applied);
  if (snap.owner !== undefined && snap.owner) sh.getRange(row, COL.担当者).setValue(snap.owner);
}

/** 応募日（K列）に日付を書く（表示形式は変えない。新規登録と同じく日付として入れる） */
function setAppliedCell_(sh, row, ymd) {
  const p = String(ymd).split('-');
  sh.getRange(row, COL.応募日).setValue(new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
}

function describeChange_(before, after) {
  const parts = [];
  if (before.name !== after.name) parts.push('名前「' + before.name + '」→「' + after.name + '」');
  if (before.id !== after.id) parts.push('ID「' + before.id + '」→「' + after.id + '」');
  if (before.line !== after.line) parts.push('LINE追加を' + (after.line ? 'オン' : 'オフ'));
  if (before.lineDate !== after.lineDate && before.line === after.line) parts.push('LINE登録日 ' + (mdShort_(before.lineDate) || 'なし') + '→' + (mdShort_(after.lineDate) || 'なし'));
  if (before.status !== after.status) parts.push('ステータス「' + (before.status || '未設定') + '」→「' + (after.status || '未設定') + '」');
  if (before.md !== after.md) parts.push('面談日 ' + (mdShort_(before.md) || 'なし') + '→' + (mdShort_(after.md) || 'なし'));
  if (before.age !== after.age) parts.push('年代「' + (before.age || '未入力') + '」→「' + (after.age || '未入力') + '」');
  if (before.region !== after.region) parts.push('地域「' + (before.region || '未入力') + '」→「' + (after.region || '未入力') + '」');
  if (before.amount !== after.amount) parts.push('応募金額「' + (before.amount || '未入力') + '」→「' + (after.amount || '未入力') + '」');
  if (before.note !== after.note) parts.push('備考を変更');
  if (before.project !== after.project) parts.push('案件名「' + before.project + '」→「' + after.project + '」');
  if (before.account !== after.account) parts.push('運用アカウント「' + before.account + '」→「' + after.account + '」');
  if (before.media !== after.media) parts.push('媒体「' + (before.media || '未入力') + '」→「' + (after.media || '未入力') + '」');
  if (before.owner !== undefined && after.owner !== undefined && before.owner !== after.owner) parts.push('担当者「' + (before.owner || 'なし') + '」→「' + (after.owner || 'なし') + '」');
  if (before.applied !== undefined && after.applied !== undefined && before.applied !== after.applied) parts.push('応募日 ' + (mdShort_(before.applied) || 'なし') + '→' + (mdShort_(after.applied) || 'なし'));
  return parts.join('、');
}

/**
 * 顧客1件への変更を実行し、前後の状態を比べて変わっていれば履歴に残す。
 * mutate(before) の中で、顧客リストとシステム実績への書き込みを行う。
 * describe(before, after) は履歴に出す説明文を返す。
 */
function applyCustomerChange_(user, sh, row, no, describe, mutate) {
  const before = customerSnapshot_(sh, row, no, true);
  mutate(before);
  SpreadsheetApp.flush();
  invalidateCustomerCache_();
  const afterFull = customerSnapshot_(sh, row, no, true);
  const changed = !snapsEqual_(before, afterFull) || jisKey_(before.jis) !== jisKey_(afterFull.jis);
  if (!changed) return;
  const desc = (describe ? describe(before, afterFull) : '') || describeChange_(before, afterFull) || '数字の記録を更新';
  recordUndo_(user, 'NO:' + no + ' ' + before.name + '：' + desc, {
    kind: 'customer', no: Number(no), before: before,
    after: {
      name: afterFull.name, id: afterFull.id, line: afterFull.line, lineDate: afterFull.lineDate, status: afterFull.status, md: afterFull.md,
      age: afterFull.age, region: afterFull.region, amount: afterFull.amount, note: afterFull.note,
      project: afterFull.project, account: afterFull.account, media: afterFull.media
    }
  });
}

/** 登録したときに、同じIDの行すべてに「重複あり」（V列。手書きメモは残す）と重複元NO（W列・文字）を付ける（2026-11-26） */
function markDupRows_(sh, members) {
  if (!members || members.length < 2) return;
  members.forEach(function (m) {
    const others = members.filter(function (x) { return x.row !== m.row; }).map(function (x) { return x.no; }).join(',');
    const v = String(sh.getRange(m.row, COL.重複).getValue() || '').trim();
    sh.getRange(m.row, COL.重複元NO).setNumberFormat('@');
    sh.getRange(m.row, COL.重複, 1, 2).setValues([[(!v || v === '重複あり') ? '重複あり' : v, others]]);
  });
}

/** 登録の書き込み先（findAppendSlots_ と同じ決め方）を、読んだ表から決める（読み直さない。2026-11-26） */
function appendSlotsFromGrid_(grid, maxRows, count, maxNo, usedNos) {
  let lastData = -1;
  for (let i = grid.length - 1; i >= 0; i--) {
    if (String(grid[i][COL.名前 - 1] || '').trim() || String(grid[i][COL.ID - 1] || '').trim()) { lastData = i; break; }
  }
  const used = Object.assign({}, usedNos || {});
  let next = maxNo || 0;
  const slots = [];
  const total = Math.max(maxRows - CUSTOMER_START_ROW + 1, grid.length);
  for (let i = lastData + 1; i < total && slots.length < count; i++) {
    const raw = i < grid.length ? grid[i][COL.NO - 1] : '';
    const pre = Number(raw);
    let no;
    if (raw !== '' && raw != null && isFinite(pre) && pre > 0 && !used[pre]) no = pre;
    else no = next + 1;
    used[no] = true;
    if (no > next) next = no;
    slots.push({ row: CUSTOMER_START_ROW + i, no: no });
  }
  if (slots.length < count) {
    throw new Error('顧客リストの下に空いている行が足りません（あと' + (count - slots.length) + '行必要）。スプシの一番下に行を追加してから、もう一度登録してください。');
  }
  return slots;
}

/**
 * 重複判定をID単位で再計算する（IDを編集で変えたときに使う）。
 * 指定したID（変更前・変更後の両方）について、顧客リスト全体から同じIDの行をすべて集め、
 * 2件以上あれば「重複あり」としてV/W/X列と行の色を付け直し、1件以下なら解除する。
 */
function recomputeDuplicatesForIds_(sh, ids) {
  const uniqueIds = [];
  (ids || []).forEach(function (x) {
    const v = String(x || '').trim();
    if (v && uniqueIds.indexOf(v) < 0) uniqueIds.push(v);
  });
  if (!uniqueIds.length) return;
  const last = sh.getLastRow();
  if (last < CUSTOMER_START_ROW) return;
  const n = last - CUSTOMER_START_ROW + 1;
  const idVals = sh.getRange(CUSTOMER_START_ROW, COL.ID, n, 1).getValues();
  const noVals = sh.getRange(CUSTOMER_START_ROW, COL.NO, n, 1).getValues();
  const vVals = sh.getRange(CUSTOMER_START_ROW, COL.重複, n, 1).getValues();
  const xVals = sh.getRange(CUSTOMER_START_ROW, COL.次工程, n, 1).getValues();
  const groups = {};
  uniqueIds.forEach(function (id) { groups[id] = []; });
  for (let i = 0; i < n; i++) {
    const id = String(idVals[i][0] || '').trim();
    if (!id || !Object.prototype.hasOwnProperty.call(groups, id)) continue;
    groups[id].push({ row: CUSTOMER_START_ROW + i, no: noVals[i][0], v: String(vVals[i][0] || '').trim(), x: String(xVals[i][0] || '').trim() });
  }
  Object.keys(groups).forEach(function (id) {
    const members = groups[id];
    if (members.length <= 1) {
      members.forEach(function (m) {
        // 2026-11-25：V列・X列は、システムが付けた印（重複あり／不可）のときだけ消す（手書きのメモは残す）
        if (m.v === '重複あり') sh.getRange(m.row, COL.重複).clearContent();
        sh.getRange(m.row, COL.重複元NO).clearContent();
        if (m.x === '不可') sh.getRange(m.row, COL.次工程).clearContent();
      });
      return;
    }
    members.forEach(function (m) {
      const others = members.filter(function (x) { return x.row !== m.row; }).map(function (x) { return x.no; });
      if (!m.v || m.v === '重複あり') sh.getRange(m.row, COL.重複).setValue('重複あり');
      // W列は文字として書く（「10907,11227」が数字の「1,090,711,227」にならないように。2026-11-25）
      sh.getRange(m.row, COL.重複元NO).setNumberFormat('@').setValue(others.join(','));
      // X列（次工程）には書かない（人の名前だけの入力規則があるため。2026-11-25）
    });
  });
}

/**
 * 顧客の登録項目をまとめて更新する共通処理（自分の担当顧客のみ）。指定した項目だけ変える。
 * patch: { line, lineDate(LINE追加した日。省略時は今日), status, md, name, id, age(年代), region(地域), amount(応募金額),
 *          note(備考), project(案件名), account(運用アカウント), media(媒体) }
 * 数字（システム実績）は次のルールで合わせる。
 *  - LINE追加オン ：種別「LINE追加」を1回だけ記録／オフ：その記録を消す
 *  - ステータスが「面談予約」「面談済み」 ：種別「アポ日程切」を1回だけ記録
 *  - ステータスが「面談済み」     ：種別「面談完了」（アポ済み）を今日の日付で1回だけ記録（カレンダーのチェックと連動）
 *  - ステータスを上記以外へ変更   ：「アポ日程切」の記録を消す
 *  - ステータスを「面談済み」以外へ変更 ：「面談完了」（アポ済み）の記録も消す
 *  - 「面談予約」にするときは面談予定日が必須
 *  - 年代・地域は空欄OK。非空で正しく読み取れない場合はエラー（normalizeAge_/normalizeRegion_）
 *  - IDを変えたときは、変更前・変更後それぞれのIDで重複判定をやり直す
 */
function editCustomer_(token, no, patch, errLabel) {
  const user = requireUser_(token);
  patch = patch || {};
  let st = null, md = null, name = null, id = null, age = null, region = null,
    amount = null, note = null, project = null, account = null, media = null, applied = null;

  if (patch.status !== undefined && patch.status !== null) {
    st = String(patch.status).trim();
    if (st && OPT_STATUS.indexOf(st) < 0) throw new Error('ステータスが選択肢と一致しません：「' + st + '」');
  }
  if (patch.md !== undefined && patch.md !== null) {
    md = String(patch.md).trim();
    if (md && !DATE_RE.test(md)) throw new Error('面談予定日が正しくありません。');
  }
  if (patch.name !== undefined && patch.name !== null) {
    name = String(patch.name).trim();
    if (!name) throw new Error('名前を入力してください。');
  }
  if (patch.id !== undefined && patch.id !== null) {
    id = String(patch.id).trim();
    if (!id) throw new Error('IDを入力してください。');
  }
  if (patch.age !== undefined && patch.age !== null) age = normalizeAge_(patch.age);
  if (patch.region !== undefined && patch.region !== null) region = normalizeRegion_(patch.region);
  if (patch.amount !== undefined && patch.amount !== null) {
    amount = String(patch.amount).trim();
    if (amount && isNaN(Number(amount))) throw new Error('応募金額は数字で入力してください。');
  }
  if (patch.note !== undefined && patch.note !== null) note = String(patch.note);
  if (patch.project !== undefined && patch.project !== null) {
    project = String(patch.project).trim();
    if (project && OPT_PROJECT.indexOf(project) < 0) throw new Error('案件名が選択肢と一致しません：「' + project + '」');
  }
  if (patch.account !== undefined && patch.account !== null) {
    account = String(patch.account).trim();
    if (!account) throw new Error('運用アカウントを入力してください。');
  }
  if (patch.media !== undefined && patch.media !== null) {
    media = String(patch.media).trim();
    if (media && OPT_MEDIA.indexOf(media) < 0) throw new Error('媒体が選択肢と一致しません：「' + media + '」');
  }
  // 2026-12-02：応募日（K列）を直す（先月の分を今日登録したときなど。応募数はこの日の月で数える）
  if (patch.applied !== undefined && patch.applied !== null) {
    applied = String(patch.applied).trim();
    if (!DATE_RE.test(applied)) throw new Error('応募日が正しくありません。');
    if (applied > todayYmd_()) throw new Error('応募日に未来の日は入れられません。');
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    const sh = ss_().getSheetByName(CUSTOMER_SHEET);
    const row = findOwnRow_(sh, no, user, errLabel || '更新', patch.matchId);
    let idChanged = null;
    applyCustomerChange_(user, sh, row, no, null, function (before) {
      const newStatus = (st === null) ? before.status : st;
      const newMd = (md === null) ? before.md : md;
      if (newStatus === '面談予約' && !DATE_RE.test(newMd)) {
        throw new Error('「面談予約」にするときは、面談予定日を入力してください。');
      }

      if (patch.line !== undefined && patch.line !== null) {
        const on = (patch.line === true || patch.line === 'true');
        sh.getRange(row, COL.LINE追加).setValue(on);
        if (on) {
          const lineDate = (patch.lineDate && DATE_RE.test(patch.lineDate)) ? patch.lineDate : undefined;
          logJissekiOnce_(no, user, 'LINE追加', lineDate);
          // Q列（LINE登録日）：日付を指定したらその日、空ならその日（今日）を入れる
          if (lineDate || !before.lineDate) setDateCell_(sh, row, COL.LINE追加日, lineDate || todayYmd_());
        } else {
          deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && r.種別 === 'LINE追加'; });
          if (before.lineDate) setDateCell_(sh, row, COL.LINE追加日, '');
        }
      }

      if (st !== null) {
        const sc = sh.getRange(row, COL.ステータス);
        if (st) sc.setValue(st); else sc.clearContent();
        if (st === '面談予約' || st === '面談済み') {
          // 予約（アポ予定数）：面談予約／面談済み以外から変えたときに1件記録（前からの方を別の項目で保存しても数えない。2026-11-10）
          // 2026-11-11：予約は「入れるたびに＋1」で、キャンセルしても減らさない（1人に何件でも記録する）。
          //   ただしキャンセル（辞退/ﾌﾞﾛｯｸ）を同じ面談日のまま面談予約に戻したときは、押し間違いの取り消しとして数えない。
          const restoring = before.status === '辞退/ﾌﾞﾛｯｸ' && st === '面談予約' && newMd === before.md;
          if (before.status !== '面談予約' && before.status !== '面談済み' && !restoring) addJisseki_(no, user, 'アポ日程切', 1, '', bookMemo_(newMd));
          // 未対応リストなどで「面談済み」にしたら、面談カレンダーの「面談済み」にも自動でチェック
          // （アポ済み＝面談完了を、面談済みにした日＝今日で記録。すでに記録があればそのまま）
          // ※ステータスが前から「面談済み」の顧客（システム導入前の分など）を別の項目の編集で保存したときは数えない
          if (st === '面談済み' && before.status !== '面談済み') logJissekiOnce_(no, user, '面談完了');
        }
        // 2026-12-03：未対応リスト（今日の面談）・面談カレンダーの「キャンセル」（patch.meetingCancel）で面談予約から辞退にしたときだけ「面談キャンセル」を記録
        if (patch.meetingCancel === true && st === '辞退/ﾌﾞﾛｯｸ' && before.status === '面談予約') {
          addJisseki_(no, user, '面談キャンセル', 1, '', bookMemo_(before.md));
        }
        // 日程変更などで面談予約（または面談済み）に戻したら、キャンセルの記録は消す（日程変更した方はキャンセルに入れない）
        if ((st === '面談予約' || st === '面談済み') && before.status === '辞退/ﾌﾞﾛｯｸ') {
          deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && r.種別 === '面談キャンセル'; });
        }
        // 2026-11-11：キャンセルなどで面談予約から外しても、予約の記録（アポ日程切）は消さない（予約数は減らさない）
        if (st !== before.status && st !== '面談済み') {
          deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && r.種別 === '面談完了'; });
        }
        // ステータスを「公式ライン追加」にしたときは、LINE追加チェックを別途操作しなくても
        // LINE追加列・実績を今までどおり記録する（patch.line が明示されたときはそちらを優先）
        if (st === '公式ライン追加' && patch.line === undefined) {
          sh.getRange(row, COL.LINE追加).setValue(true);
          // LINE追加日（Q列）：未対応リストで日付を入れたらその日、入れていなければ（まだ空なら）今日
          const ld = (patch.lineDate && DATE_RE.test(patch.lineDate)) ? patch.lineDate : '';
          if (ld) {
            if (ld !== before.lineDate) setDateCell_(sh, row, COL.LINE追加日, ld);
            deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && r.種別 === 'LINE追加'; });
            addJisseki_(no, user, 'LINE追加', 1, ld);
          } else {
            logJissekiOnce_(no, user, 'LINE追加');
            if (!before.lineDate) setDateCell_(sh, row, COL.LINE追加日, todayYmd_());
          }
        }
      }

      // 日時変更（面談予約のまま面談日が変わった＝取り直し）も予約1件として数える（2026-11-11）
      if (md !== null && DATE_RE.test(md) && md !== before.md && before.status === '面談予約' && newStatus === '面談予約' && DATE_RE.test(before.md)) {
        addJisseki_(no, user, 'アポ日程切', 1, '', bookMemo_(md));
      }
      if (md !== null && md !== before.md) setMeetingCell_(sh, row, md);
      if (name !== null && name !== before.name) sh.getRange(row, COL.名前).setValue(name);
      if (id !== null && id !== before.id) {
        sh.getRange(row, COL.ID).setValue(id);
        invalidateCustomerGrid_();
        idChanged = { oldId: before.id, newId: id };
      }
      if (age !== null && age !== before.age) {
        const c = sh.getRange(row, COL.年齢); if (age) c.setValue(age); else c.clearContent();
      }
      if (region !== null && region !== before.region) {
        const c = sh.getRange(row, COL.地域); if (region) c.setValue(region); else c.clearContent();
      }
      if (amount !== null && amount !== before.amount) {
        const c = sh.getRange(row, COL.応募金額); if (amount) c.setValue(Number(amount)); else c.clearContent();
      }
      if (note !== null && note !== before.note) {
        const c = sh.getRange(row, COL.備考); if (note) c.setValue(note); else c.clearContent();
      }
      if (project !== null && project !== before.project) sh.getRange(row, COL.案件名).setValue(project);
      if (account !== null && account !== before.account) {
        sh.getRange(row, COL.運用アカウント).setValue(account);
        invalidateCustomerGrid_();   // 運用アカウントで面談担当が変わることがあるため
        // 2026-12-02：安嶋が早藤さんのアカウントに変えたら担当者も早藤さんに。早藤さんの客を自分のアカウントに戻したら担当者も安嶋に
        const exMap = extraOwnerMap_(user);
        const meName = String(user.表示担当者名 || '').trim();
        const exOwners = {}; Object.keys(exMap).forEach(function (k) { exOwners[exMap[k]] = true; });
        if (exMap[account]) sh.getRange(row, COL.担当者).setValue(exMap[account]);
        else if (exOwners[before.owner] && getAccounts_().some(function (a) { return String(a.userId).trim() === user.userId && truthy_(a.有効) && String(a.アカウント名 || '').trim() === account; })) {
          sh.getRange(row, COL.担当者).setValue(meName);
        }
      }
      if (media !== null && media !== before.media) sh.getRange(row, COL.媒体).setValue(media);
      if (applied !== null && applied !== before.applied) setAppliedCell_(sh, row, applied);
    });
    if (idChanged) { recomputeDuplicatesForIds_(sh, [idChanged.oldId, idChanged.newId]); invalidateIdIndex_(); }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================
 *  ステータス更新（「未対応リスト」から入力）
 *   自分が担当した顧客だけ更新できる。「面談予約」にするときは面談予定日
 *   （meetingDate: 'yyyy-mm-dd'）が必須。数字の合わせ方は editCustomer_ を参照。
 *   ※アポ済数（面談完了）は、ここで「面談済み」にした日、または面談カレンダーで
 *     「面談済み」にチェックした日（setMeetingDone）を数える。どちらで入れても両方に反映される。
 * ============================================================ */
function updateCustomerStatus(token, no, status, meetingDate) {
  const st = String(status || '').trim();
  if (OPT_STATUS.indexOf(st) < 0) throw new Error('ステータスが選択肢と一致しません：「' + st + '」');
  const patch = { status: st };
  if (st === '面談予約') patch.md = String(meetingDate || '').trim();
  return editCustomer_(token, no, patch, 'ステータスを更新');
}

/** LINE追加にする（「未対応リスト」のボタン）。自分が担当した顧客のみ */
function markLineAdded(token, no) {
  return editCustomer_(token, no, { line: true }, 'LINE追加に');
}

/** 顧客一覧の編集（自分の担当顧客のみ）：patch = { line, status, md } の指定した項目だけ更新 */
function updateCustomerFields(token, no, patch) {
  return editCustomer_(token, no, patch, '更新');
}

/**
 * 複数件をまとめて更新する（「まとめて保存」用）。
 * items: [{ no, patch }, ...]。1件ずつ editCustomer_ を呼ぶ（それぞれ別の元に戻す履歴になる）。
 * 1件失敗しても他の行の処理は続ける。戻り値： { results: [{index, no, ok, message}] }
 */
function updateCustomerFieldsBulk(token, items) {
  requireUser_(token);
  if (!Array.isArray(items) || !items.length) throw new Error('保存する内容がありません。');
  if (items.length > 200) throw new Error('一度に保存できるのは200件までです。');
  const results = [];
  items.forEach(function (item, i) {
    try {
      editCustomer_(token, item.no, item.patch || {}, '更新');
      results.push({ index: i, no: item.no, ok: true });
    } catch (e) {
      results.push({ index: i, no: item.no, ok: false, message: e.message });
    }
  });
  return { results: results };
}

/* ============================================================
 *  面談実施のチェック（数字管理タブの「面談カレンダー」から）
 *   done=true ：ステータスを「面談済み」に変え、チェックした日（今日）の
 *               アポ済み（種別=面談完了）としてシステム実績に記録する（dateStr は使わない）。
 *   done=false：アポ済みの記録を消し、ステータスが「面談済み」なら「面談予約」に戻す。
 *   自分が担当した顧客だけ操作できる。
 * ============================================================ */
function setMeetingDone(token, no, done, dateStr) {
  const user = requireUser_(token);
  // アポ済数は「面談済みにした日」で数える（2026-11-06 変更）。カレンダーで選んでいる日（dateStr）ではなく今日で記録する
  const day = todayYmd_();

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    const sh = ss_().getSheetByName(CUSTOMER_SHEET);
    const targetRow = findOwnRow_(sh, no, user, '面談を更新');
    const describe = function () {
      return done ? '面談実施にチェック（' + mdShort_(day) + '）' : '面談実施のチェックを外した';
    };
    applyCustomerChange_(user, sh, targetRow, no, describe, function (before) {
      const statusCell = sh.getRange(targetRow, COL.ステータス);
      // 同じ顧客の既存のアポ済み記録は一度消して、チェックした日で入れ直す
      deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && r.種別 === '面談完了'; });
      if (done) {
        statusCell.setValue('面談済み');
        // 予約を通らずに面談済みにした方だけ予約1件として記録（面談予約→面談済みは同じ予約なので数えない）
        if (before.status !== '面談予約' && before.status !== '面談済み') addJisseki_(no, user, 'アポ日程切', 1, '', bookMemo_(before.md || day));
        addJisseki_(no, user, '面談完了', 1, day);
      } else if (before.status === '面談済み') {
        statusCell.setValue('面談予約');
      }
    });
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** その日に顧客に紐づけず入力されたYES数・採用数の合計（担当者ごと） */
function manualDayValues_(user, day) {
  const out = { yes: 0, hire: 0 };
  sheetObjects_('システム実績').forEach(function (r) {
    if (!(r.顧客NO === '' || r.顧客NO == null)) return;
    if (String(r.担当者 || '').trim() !== user.表示担当者名 || fmtDate_(r.日付) !== day) return;
    const n = (r.数値 === '' || r.数値 == null) ? 1 : (Number(r.数値) || 0);
    if (r.種別 === 'YES') out.yes += n;
    else if (r.種別 === '採用') out.hire += n;
  });
  return out;
}

/** その日のYES・採用の入力行を消して入れ直す。nums = { 'YES': 数|'' , '採用': 数|'' }（''・0は記録なし） */
function writeDayCounts_(user, day, nums) {
  Object.keys(nums).forEach(function (type) {
    deleteJissekiRows_(function (r) {
      return (r.顧客NO === '' || r.顧客NO == null) && r.種別 === type
        && String(r.担当者 || '').trim() === user.表示担当者名 && fmtDate_(r.日付) === day;
    });
    if (nums[type] !== '' && nums[type] > 0) addJisseki_('', user, type, nums[type], day);
  });
}

/* ============================================================
 *  元に戻す（直前の自分の操作を1つ取り消す）
 * ============================================================ */
function undoLast(token) {
  const user = requireUser_(token);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    const es = userUndoEntries_(user);
    if (!es.length) throw new Error('元に戻せる操作がありません。');
    const e = es[es.length - 1];
    const hist = undoSheet_();
    let data;
    try { data = JSON.parse(e.データ); } catch (x) {
      hist.deleteRow(e._row);
      throw new Error('この操作は元に戻せません。');
    }
    const conflict = function () {
      hist.deleteRow(e._row);
      throw new Error('その後に別の変更があったため、「' + e.内容 + '」は元に戻せません。');
    };

    if (data.kind === 'customer') {
      const cs = ss_().getSheetByName(CUSTOMER_SHEET);
      const row = findOwnRow_(cs, data.no, user, '元に戻', data.after && data.after.id);
      const cur = customerSnapshot_(cs, row, data.no, false);
      if (!snapsEqual_(cur, data.after)) conflict();
      writeCustomerCells_(cs, row, data.before);
      deleteJissekiRows_(function (r) {
        return Number(r.顧客NO) === Number(data.no) && CUSTOMER_JIS_TYPES.indexOf(r.種別) >= 0;
      });
      (data.before.jis || []).forEach(function (j) { addJisseki_(data.no, user, j[1], j[2], j[0]); });
      if (data.before.id !== data.after.id) recomputeDuplicatesForIds_(cs, [data.before.id, data.after.id]);
    } else if (data.kind === 'day') {
      const cur = manualDayValues_(user, data.day);
      if (cur.yes !== data.after.yes || cur.hire !== data.after.hire) conflict();
      writeDayCounts_(user, data.day, { 'YES': data.before.yes || '', '採用': data.before.hire || '' });
    } else if (data.kind === 'named') {
      const cur = personMarkDay_(data.no, data.type);
      if (cur !== data.after) conflict();
      deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(data.no) && r.種別 === data.type; });
      if (data.before) addJisseki_(data.no, user, data.type, 1, data.before);
    } else if (data.kind === 'interviewer') {
      const idx = assignIndex_();
      const curOv = idx.overrides[assignKey_(data.no, data.id)];
      if ((curOv ? curOv.name : '') !== (data.after || '')) conflict();
      writeInterviewer_(data.no, data.id, data.before || '', user);
    } else if (data.kind === 'oneOnOne') {
      undoOneOnOne_(user, data, conflict);
    } else if (data.kind === 'result' || data.kind === 'hireResult') {
      const group = data.group || 'hire';
      const types = RESULT_GROUPS[group].types;
      if (JSON.stringify(resultOf_(data.no, group)) !== JSON.stringify(data.after)) conflict();
      if (data.hireBefore && resultOf_(data.no, 'hire')) conflict();   // 外した採用結果の後に別の採用結果が入っていたら戻さない
      deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(data.no) && types.indexOf(r.種別) >= 0; });
      if (data.before) addJisseki_(data.no, user, data.before.type, 1, data.before.day);
      if (data.hireBefore) addJisseki_(data.no, user, data.hireBefore.type, 1, data.hireBefore.day);
    } else {
      hist.deleteRow(e._row);
      throw new Error('この操作は元に戻せません。');
    }
    SpreadsheetApp.flush();
    invalidateCustomerCache_();
    hist.deleteRow(e._row);
    return { ok: true, label: String(e.内容) };
  } finally {
    lock.releaseLock();
  }
}

/** システム実績から、条件に合う行をすべて削除する（下の行から消す） */
function deleteJissekiRows_(predicate) {
  const sh = ss_().getSheetByName('システム実績');
  if (!sh) return;
  sheetObjects_('システム実績')
    .filter(predicate)
    .map(function (r) { return r._row; })
    .sort(function (a, b) { return b - a; })
    .forEach(function (row) { sh.deleteRow(row); });
  invalidateSheet_('システム実績');
}

function mapCustomerRow_(r, tz) {
  return {
    no: r[COL.NO - 1],
    外部申請: r[COL.外部申請 - 1] === true,
    Line誘導: r[COL.Line誘導 - 1] === true,
    名前: r[COL.名前 - 1],
    ID: r[COL.ID - 1],
    年齢: r[COL.年齢 - 1],
    地域: r[COL.地域 - 1],
    応募金額: r[COL.応募金額 - 1],
    応募日: fmtDate_(r[COL.応募日 - 1], tz),
    案件名: r[COL.案件名 - 1],
    担当者: r[COL.担当者 - 1],
    運用アカウント: r[COL.運用アカウント - 1],
    媒体: r[COL.媒体 - 1],
    // 本物のスプシではLINE追加をQ列（LINE登録日）の日付で記録しているので、チェックかQ列の日付のどちらかでLINE追加済みとみなす
    LINE追加: r[COL.LINE追加 - 1] === true || !!meetingDate_(r[COL.LINE追加日 - 1], r[COL.応募日 - 1], tz),
    LINE追加日: meetingDate_(r[COL.LINE追加日 - 1], r[COL.応募日 - 1], tz),
    ステータス: r[COL.ステータス - 1],
    備考: r[COL.備考 - 1],
    重複: r[COL.重複 - 1],
    重複元NO: r[COL.重複元NO - 1],
    次工程: r[COL.次工程 - 1],
    面談予定日: meetingDate_(r[COL.面談予定日 - 1], r[COL.応募日 - 1], tz)
  };
}

function fmtDate_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz || Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v === 0 || v ? String(v) : '';
}

/**
 * 面談日（Q列）を 'yyyy-mm-dd' にそろえる。本物のスプシでは「10/12」のように年なしの文字で入っているため、
 * 年は応募日（K列）の年から決める（応募日より前の月なら翌年＝年またぎ）。読めないときは元の文字のまま返す。
 */
function meetingDate_(v, applied, tz) {
  if (v instanceof Date) return fmtDate_(v, tz);
  const s = String(v == null ? '' : v).trim().replace(/[０-９／]/g, function (c) { return c === '／' ? '/' : String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  if (!s) return '';
  let m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (m) return m[1] + '-' + pad2_(m[2]) + '-' + pad2_(m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!m) return s;
  const mon = Number(m[1]), day = Number(m[2]);
  if (mon < 1 || mon > 12 || day < 1 || day > 31) return s;
  const ref = fmtDate_(applied, tz).match(/^(\d{4})-(\d{2})/);
  let year = ref ? Number(ref[1]) : Number(Utilities.formatDate(new Date(), tz || Session.getScriptTimeZone(), 'yyyy'));
  if (ref && mon < Number(ref[2])) year += 1;
  return year + '-' + pad2_(mon) + '-' + pad2_(day);
}

/* ライブ重複チェック（複数ID版）：{ id: [該当NO...] } を返す */
function checkDuplicates(token, ids) {
  requireUser_(token);
  const want = {};
  (ids || []).forEach(function (x) {
    const v = String(x || '').trim();
    if (v) want[v] = [];
  });
  if (!Object.keys(want).length) return want;
  // 2026-11-26：ID索引（いつも最新に保っているもの）で調べる。無ければスプシから作り直す
  const idx = idIndexGet_() || idIndexBuild_();
  Object.keys(want).forEach(function (id) { want[id] = (idx[id] || []).slice(); });
  return want;
}

/* 1件版（後方互換） */
function checkDuplicate(token, id) {
  const map = checkDuplicates(token, [id]);
  const nos = map[String(id || '').trim()] || [];
  return { dup: nos.length > 0, nos: nos };
}


/* ============================================================
 *  新規登録（まとめ登録）
 *   - LockService で同時登録を1件ずつ順番に処理
 *   - 顧客リストを1回だけ読み直して ID重複チェック／採番
 *   - 書き込み位置：最後に名前かIDが入っている行の下の行へ順に書き込む（findAppendSlots_）。
 *     その行に先に振ってあるNOをそのまま使う（無ければ既存の最大NOの続き）。
 *     （行挿入は他シートも巻き込むセル数上限エラーの原因になったため使わない）
 *   - 重複IDでも登録する（応募数カウントのため）。重複時は
 *     V=重複あり／W=重複元NO／X=不可 を記録する（行の色は変えない）。
 *   - 担当者(M列) ＝ ログインユーザーの表示担当者名で固定
 *   - 応募日(K列) ＝ 登録日（今日）で固定
 *
 *   rows: [{名前, ID, 年齢, 地域, 応募金額, 案件名, 媒体, 運用アカウント, LINE追加, 備考}, ...]
 *   戻り値: { results:[{index, ok, no, dup, dupNos, message}] }
 * ============================================================ */
function registerBatch(token, rows) {
  const user = requireUser_(token);
  if (!Array.isArray(rows) || !rows.length) throw new Error('登録データがありません。');
  if (rows.length > 100) throw new Error('一度に登録できるのは100件までです。');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) {
    throw new Error('現在ほかの登録処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    const sh = ss_().getSheetByName(CUSTOMER_SHEET);
    const lastRaw = sh.getLastRow();   // 重複チェック・採番はシート全体を対象にする

    let grid = [];
    if (lastRaw >= CUSTOMER_START_ROW) {
      grid = sh.getRange(CUSTOMER_START_ROW, 1, lastRaw - CUSTOMER_START_ROW + 1, COL.ID).getValues();
    }

    // 既存ID索引・既存の最大NO（先に振ってあるだけの空行のNOも含む）・使用中のNO（名前かIDがある行）
    const idIndex = {};
    const usedNos = {};
    let maxNo = 0;
    grid.forEach(function (r) {
      const n = Number(r[COL.NO - 1]);
      if (!isNaN(n) && isFinite(n) && n > maxNo) maxNo = n;
      const rid = String(r[COL.ID - 1] || '').trim();
      if (rid) (idIndex[rid] = idIndex[rid] || []).push(r[COL.NO - 1]);
      if (rid || String(r[COL.名前 - 1] || '').trim()) usedNos[n] = true;
    });

    // 書き込み先の行とNO（入力エラーの行は飛ばすので、登録できた件数ぶんだけ順に使う）
    // 2026-11-26：さっき読んだ表をそのまま使う（同じところを読み直さない）
    let slots;
    try {
      slots = appendSlotsFromGrid_(grid, sh.getMaxRows(), rows.length, maxNo, usedNos);
    } catch (eSlot) {
      // 2026-12-02：一番下の行が足りなければ止めずに行を足す（NOは登録するときに入れる）
      sh.insertRowsAfter(sh.getMaxRows(), Math.max(SPARE_ADD_ROWS, rows.length + SPARE_MIN_ROWS));
      slots = appendSlotsFromGrid_(grid, sh.getMaxRows(), rows.length, maxNo, usedNos);
    }
    const rowOfNo = {};   // 同じIDの行に重複の印を付けるため：NO → 行
    grid.forEach(function (r, i) {
      const rid = String(r[COL.ID - 1] || '').trim();
      if (rid) (rowOfNo[rid] = rowOfNo[rid] || []).push({ row: CUSTOMER_START_ROW + i, no: r[COL.NO - 1] });
    });
    const added = [];
    let slotIdx = 0;

    const today = new Date();
    const results = [];
    const dupIdsToMark = {};
    const extraOwner = extraOwnerMap_(user);   // 早藤さんのアカウントで登録したら担当者は早藤さん（2026-12-02）   // 2026-11-25：重複になったID（前からいる行にも印を付ける）

    rows.forEach(function (payload, k) {
      try {
        const name    = String(payload.名前 || '').trim();
        const id      = String(payload.ID || '').trim();
        const project = String(payload.案件名 || '');
        const media   = String(payload.媒体 || '');
        const account = String(payload.運用アカウント || '');
        if (!name || !id || !project || !media || !account) {
          throw new Error('必須項目（名前・ID・案件名・媒体・運用アカウント）が未入力です。');
        }
        if (OPT_PROJECT.indexOf(project) < 0) throw new Error('案件名が選択肢と一致しません：「' + project + '」');
        if (OPT_MEDIA.indexOf(media) < 0)     throw new Error('媒体が選択肢と一致しません：「' + media + '」');
        const age    = normalizeAge_(payload.年齢);
        const region = normalizeRegion_(payload.地域);

        // 重複していても登録する（応募数として数え、重複あり／不可 として記録）
        const dupNos = (idIndex[id] || []).slice();   // 既存＋このバッチで先に確定したID
        const isDup = dupNos.length > 0;

        const slot = slots[slotIdx++];
        const newNo = slot.no;
        const targetRow = slot.row;

        writeCustomerRow_(sh, targetRow, {
          no: newNo, 名前: name, ID: id,
          年齢: age, 地域: region, 応募金額: payload.応募金額,
          応募日: today, 案件名: project, 担当者: extraOwner[account] || user.表示担当者名,
          運用アカウント: account, 媒体: media,
          LINE追加: payload.LINE追加 === true, 備考: payload.備考,
          dup: isDup, dupNos: dupNos
        });

        if (payload.LINE追加 === true) addJisseki_(newNo, user, 'LINE追加', 1);

        (idIndex[id] = idIndex[id] || []).push(newNo);   // 後続行の重複判定用
        (rowOfNo[id] = rowOfNo[id] || []).push({ row: targetRow, no: newNo });
        added.push({ id: id, no: newNo });
        if (isDup) dupIdsToMark[id] = true;
        results.push({ index: k, ok: true, no: newNo, dup: isDup, dupNos: dupNos });
      } catch (e) {
        results.push({ index: k, ok: false, message: e.message });
      }
    });

    // 2026-11-25：前からいる同じIDの行にも「重複あり」と重複元NOを付ける（重複リストに両方出るように）
    // 2026-11-26：さっき読んだ表から行を知っているので、スプシ全体は読み直さない
    Object.keys(dupIdsToMark).forEach(function (id) {
      try { markDupRows_(sh, rowOfNo[id] || []); } catch (e) {}
    });
    SpreadsheetApp.flush();
    invalidateCustomerGrid_();
    invalidateCustomerCache_();
    idIndexAdd_(added);   // 重複確認の索引に足す
    // 2026-12-02：一番下の空き行が少なくなっていたら、行を足して続きのNOを入れておく
    try {
      const usedRows = slots.slice(0, slotIdx).map(function (x) { return x.row; });
      const lastDataRow = Math.max(CUSTOMER_START_ROW - 1 + (function () {
        for (let i = grid.length - 1; i >= 0; i--) if (String(grid[i][COL.名前 - 1] || '').trim() || String(grid[i][COL.ID - 1] || '').trim()) return i + 1;
        return 0;
      })(), usedRows.length ? Math.max.apply(null, usedRows) : 0);
      if (sh.getMaxRows() - lastDataRow < SPARE_MIN_ROWS) ensureSpareRows_(sh, lastDataRow);
    } catch (eSpare) { console.error('ensureSpareRows_: ' + (eSpare && eSpare.message)); }
    return { results: results };
  } finally {
    lock.releaseLock();
  }
}

/* 顧客リストの1行に書き込む
 *  2026-11-26：速さのため、続いている列はまとめて書く（A〜E列・H〜P列）。それ以外の列には触らない */
function writeCustomerRow_(sh, targetRow, d) {
  const put = function (col, val) { sh.getRange(targetRow, col).setValue(val); };
  // A〜E列：NO・外部申請・Line誘導・名前・ID
  sh.getRange(targetRow, COL.NO, 1, 5).setValues([[d.no, false, false, d.名前, d.ID]]);
  // H〜P列：年代・地域・応募金額・応募日・案件名・担当者（ログインユーザー固定）・運用アカウント・媒体・LINE追加
  const amount = (d.応募金額 !== '' && d.応募金額 != null && !isNaN(Number(d.応募金額))) ? Number(d.応募金額) : '';
  sh.getRange(targetRow, COL.年齢, 1, COL.LINE追加 - COL.年齢 + 1).setValues([[
    d.年齢 || '', d.地域 || '', amount, d.応募日, d.案件名, d.担当者, d.運用アカウント, d.媒体, d.LINE追加 === true
  ]]);
  if (d.LINE追加 === true) setDateCell_(sh, targetRow, COL.LINE追加日, todayYmd_());
  if (d.備考) put(COL.備考, String(d.備考));
  if (d.dup) {
    put(COL.重複, '重複あり');
    sh.getRange(targetRow, COL.重複元NO).setNumberFormat('@').setValue(d.dupNos.join(','));   // 文字として（2026-11-25）
    // 2026-11-25：X列（次工程）は人の名前だけの入力規則があり「不可」を書くと登録全体が失敗するので、書かない
    // 本物のスプシは行の色を別の意味で使っているので、重複でも行の色は変えない
  }
}

/**
 * 重複の洗い出し（2026-11-25・管理者だけ）：顧客リスト全体で、同じIDが2回以上ある行すべてに
 * V列「重複あり」・W列「同じIDのほかのNO」（文字）を付ける。重複でなくなった行の「重複あり」は外す。
 * V列に手書きのメモ（重複あり以外）がある行はV列を変えない。X列（次工程）は変えない。
 * apply=false：数えるだけ。apply=true：書く前のV・W列を新しいシート「重複洗い出し前の控え_日時」に残してから書く。
 */
function adminScanDuplicates(token, apply) {
  const user = requireUser_(token);
  if (String(user.権限 || '').trim() !== 'admin') throw new Error('重複の洗い出しは管理者だけが使えます。');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    const ss = ss_();
    const sh = ss.getSheetByName(CUSTOMER_SHEET);
    const last = sh.getLastRow();
    if (last < CUSTOMER_START_ROW) return { dupIds: 0, dupRows: 0, newly: 0, cleared: 0, kept: 0, changed: 0 };
    const n = last - CUSTOMER_START_ROW + 1;
    const base = sh.getRange(CUSTOMER_START_ROW, 1, n, COL.ID).getValues();      // A〜E列（NO・名前・ID）
    const vw = sh.getRange(CUSTOMER_START_ROW, COL.重複, n, 2).getValues();      // V・W列
    const byId = {};
    for (let i = 0; i < n; i++) {
      const name = String(base[i][COL.名前 - 1] || '').trim();
      const id = String(base[i][COL.ID - 1] || '').trim();
      if (!name && !id) continue;
      if (id) (byId[id] = byId[id] || []).push(i);
    }
    const next = vw.map(function (r) { return [r[0], r[1]]; });
    const inDup = {};
    let dupIds = 0, dupRows = 0, newly = 0, cleared = 0, kept = 0;
    Object.keys(byId).forEach(function (id) {
      const idx = byId[id];
      if (idx.length < 2) return;
      dupIds++;
      idx.forEach(function (i) {
        dupRows++;
        inDup[i] = true;
        const curV = String(vw[i][0] || '').trim();
        const others = idx.filter(function (j) { return j !== i; }).map(function (j) { return base[j][COL.NO - 1]; }).join(',');
        if (curV && curV !== '重複あり') { kept++; next[i] = [vw[i][0], others]; }
        else { if (curV !== '重複あり') newly++; next[i] = ['重複あり', others]; }
      });
    });
    for (let i = 0; i < n; i++) {
      if (inDup[i]) continue;
      if (String(vw[i][0] || '').trim() === '重複あり') { next[i] = ['', '']; cleared++; }
    }
    const changedIdx = [];
    for (let i = 0; i < n; i++) {
      if (String(next[i][0]) !== String(vw[i][0]) || String(next[i][1]) !== String(vw[i][1])) changedIdx.push(i);
    }
    const res = { dupIds: dupIds, dupRows: dupRows, newly: newly, cleared: cleared, kept: kept, changed: changedIdx.length };
    if (!apply || !changedIdx.length) return res;

    // 書く前の控え（変わる行だけ）
    const tz = Session.getScriptTimeZone();
    const bkName = '重複洗い出し前の控え_' + Utilities.formatDate(new Date(), tz, 'yyyyMMdd_HHmm');
    const bk = ss.insertSheet(bkName, ss.getNumSheets());
    const bkRows = changedIdx.map(function (i) {
      return [CUSTOMER_START_ROW + i, base[i][COL.NO - 1], String(base[i][COL.ID - 1] || ''), String(vw[i][0] == null ? '' : vw[i][0]), String(vw[i][1] == null ? '' : vw[i][1])];
    });
    bk.getRange(1, 1, 1, 5).setValues([['行', 'NO', 'ID', '重複（前）', '重複元NO（前）']]).setFontWeight('bold');
    bk.getRange(2, 1, bkRows.length, 5).setNumberFormat('@').setValues(bkRows);

    // V・W列をまとめて書く（W列は文字として）
    sh.getRange(CUSTOMER_START_ROW, COL.重複元NO, n, 1).setNumberFormat('@');
    sh.getRange(CUSTOMER_START_ROW, COL.重複, n, 2).setValues(next.map(function (r) {
      return [r[0] == null ? '' : r[0], r[1] == null || r[1] === '' ? '' : String(r[1])];
    }));
    SpreadsheetApp.flush();
    invalidateCustomerGrid_();
    invalidateCustomerCache_();
    res.backup = bkName;
    res.applied = true;
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* 1件版（後方互換） */
function registerCustomer(token, payload) {
  const r = registerBatch(token, [payload]);
  const res = r.results[0];
  if (!res.ok) throw new Error(res.message);
  return { ok: true, no: res.no, dup: res.dup, dupNos: res.dupNos };
}

/** システム実績に1行追記する。dateStr（'yyyy-mm-dd'）を省略すると今日の日付で記録する */
function addJisseki_(no, user, type, value, dateStr, memo) {
  const sh = ss_().getSheetByName('システム実績');
  if (!sh) return;
  const day = dateStr || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  sh.appendRow([day, no, user.表示担当者名, user.チーム, type, value, memo || '', user.表示担当者名, new Date()]);
  invalidateSheet_('システム実績');
}


/* ============================================================
 *  数字管理（KPI）（2026-09-15 日付ベースに再設計）
 *
 *  ※2026-11-06 更新：集計は computeKpiCounts_（グループ＝面談者＋運用者／個別＝担当者ごと）に一本化。
 *    アポ済数は面談日（R列。2026-11-17〜）、1ON1予約数＝1ON1日、1ON1済み数＝1ON1日（1ON1済みのもの。2026-11-19〜）。
 *    下の説明のうち「運用者はスナップショット集計」の部分は古い（今は運用者も同じ日付ベース）。
 *  考え方：
 *   - 応募数だけは「応募日が属する月」のコホートで数える（応募日＝その人が発生した日そのもの）。
 *   - アポ日程切数は、ステータスを初めて「面談予約」（または「面談済み」）にした日を数える。
 *   - LINE追加数は「LINE追加にする」を押した日、アポ済数（面談完了）は面談カレンダーで
 *     「面談実施」にチェックした日（面談予定日）、YES数・採用数は面談カレンダーで日別に
 *     入力した数を、システム実績へ日付つきで記録し、対象月の分を担当者別に足し合わせる。
 *     「今の状態」のスナップショットではなく実際に起きた日で正確に月集計できる。
 *   - アポ予定数（予約）は、ステータスの現在値ではなく「面談予定日」（Q列の面談日）が
 *     対象月に入っている件数で数える。数字管理タブの「面談カレンダー」では、この面談予定日
 *     ごとに名前を確認し、面談実施のチェック・YES数／採用数の入力ができる。
 *   - 採用者：応募数／LINE追加数／アポ日程切数／アポ予定数（予約）／アポ済数（面談完了）／
 *     YES数／採用数　を自分の担当ぶんで集計。あわせて同じチームの運用者の数字も見える。
 *   - 達成率は転換率（ひとつ前の段階に対する割合）：LINE追加÷応募、アポ日程切÷LINE追加、
 *     アポ予定÷アポ日程切、アポ済÷アポ予定、YES÷アポ済、採用÷YES。応募数だけは 応募数÷月目標。
 *     ギャップ＝月目標−現状。「今日までの目標」＝月次目標×（経過日数÷その月の日数）で、
 *     現状がそれに届いていなければ画面で赤字にする（判定は画面側）。
 *   - 運用者：応募数／LINE追加数／アポ日程切数　を自分の運用アカウントぶんで集計（目標なし）。
 *     ※運用者側は現時点では「今の状態」のスナップショット集計のまま（要望があれば同様に
 *       日付ベースへ拡張できる）。
 *   - 目標値は採用者ごとに用意してもらう別スプシの「KPI目標」タブ（対象月／指標／月次目標）
 *     から読み込む。未設定なら「目標なし」として実績のみ表示する。
 * ============================================================ */
function pad2_(n) { return ('0' + n).slice(-2); }

function kpiBlankCounts_() {
  return { 応募数: 0, LINE追加数: 0, アポ日程切数: 0, 'アポ予定数（予約）': 0, 'アポ済数（面談完了）': 0, YES数: 0, 採用数: 0, '1ON1予約数': 0, '1ON1済み数': 0, '面談日が今月の数': 0, 'かぶり数': 0, '面談キャンセル数': 0, '1ON1キャンセル数': 0, '面談予約数（今日まで）': 0, '1ON1予約数（今日まで）': 0, '面談日程変更数': 0, '1ON1日程変更数': 0 };
}

/** opts: {mode:'month', year, month} または {mode:'quarter', year, quarter(1-4)} → 対象月(YYYY-MM)の配列 */
function monthsForRequest_(opts) {
  opts = opts || {};
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const year = Number(opts.year) || Number(Utilities.formatDate(now, tz, 'yyyy'));
  if (opts.mode === 'quarter') {
    const q = Math.min(Math.max(Number(opts.quarter) || 1, 1), 4);
    const startMonth = (q - 1) * 3 + 1;
    const out = [];
    for (let i = 0; i < 3; i++) out.push(year + '-' + pad2_(startMonth + i));
    return out;
  }
  const month = Math.min(Math.max(Number(opts.month) || Number(Utilities.formatDate(now, tz, 'M')), 1), 12);
  return [year + '-' + pad2_(month)];
}

/**
 * 数字管理の集計（2026-11-06 グループ／個別に再設計）。顧客リスト・システム実績・1ON1管理を1回ずつ読み、
 * 「人（その顧客の担当者＝M列）ごと」「グループ（面談者）ごと」「グループの中の人ごと」に数える。
 *  - グループ：その顧客の面談担当（面談担当割当 → 担当者の固定面談担当 → 運用アカウントの固定面談担当）。
 *              面談担当が決まらない顧客は、担当者が面談者本人ならそのグループ。
 *  - 応募数＝応募日／LINE追加数＝Q列（LINE登録日）が対象月に入る件数。
 *    2026-11-10：Q列が空でもステータスが「公式ライン追加」「面談予約」「面談済み」の方は、応募日の月でLINE追加数に数える。
 *  - アポ予定数（予約）＝2026-11-10から「予約を入れた日」（システム実績のアポ日程切＝ステータスを面談予約にした日）で数える
 *    （前月に入れた予約は数えず、来月の面談でも今月入れた予約は数える＝10日先の面談を追う数字）。
 *    R列（面談日）が対象月の件数は「面談日が今月の数」として参考に出す。
 *  - アポ日程切・アポ済（面談完了）・YES・採用＝システム実績の日付が対象月に入る件数。
 *    顧客NOつきの記録はその顧客の担当者・グループに、顧客NOなし（日別の数だけの入力）は入力した人とその人のグループに数える。
 *  - 1ON1予約数＝1ON1日が対象月に入る件数／1ON1済み数＝1ON1済み日が対象月に入る件数（1ON1管理シート）。
 * 戻り値：{ byPerson: {人: counts}, byGroup: {面談者: counts}, byGroupPerson: {面談者: {人: counts}} }
 */
function computeKpiCounts_(months, opts) {
  opts = opts || {};
  const doneNames = {};   // opts.collectDone のとき：グループ → 人 → 面談済みのクライアント名
  const monthSet = {};
  (months || []).forEach(function (m) { monthSet[m] = true; });
  const inMonths = function (ymd) { return !!ymd && !!monthSet[String(ymd).slice(0, 7)]; };
  const tz = Session.getScriptTimeZone();
  // 2026-12-03：キャンセル率は「今日までに面談日（1ON1日）が来た予約」で割る。キャンセル数も今日までに面談日が来た分だけ数える
  const todayK = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const upToToday = function (ymd) { return DATE_RE.test(String(ymd || '')) && String(ymd) <= todayK; };
  const idx = assignIndex_();
  const ivSet = interviewerSet_();
  const byPerson = {}, byGroup = {}, byGroupPerson = {};
  // 2026-11-18：opts.collectDoneList のとき、人 → 面談済みの方の一覧 [{no, name, id, md, group, lineName}]（アポ済数と同じ人を集める）
  const doneList = {};
  const lineOfDone = opts.collectDoneList ? lineNameMap_() : {};
  function pushDone(person, c, day) {
    if (!opts.collectDoneList) return;
    const p = person || '（担当者なし）';
    (doneList[p] = doneList[p] || []).push({ no: c.no, name: c.name, id: c.id, md: day || '', group: c.group || '',
      lineName: lineOfDone[assignKey_(c.no, c.id)] || '' });
  }
  // 2026-11-19：1ON1済みの方の一覧（1ON1済み数と同じ人）：人 → [{no, name, id, date(1ON1日), doneDay, owner, group, lineName}]
  const oneList = {};
  function pushOne(person, group, c, o) {
    if (!opts.collectDoneList) return;
    const p = person || '（担当者なし）';
    (oneList[p] = oneList[p] || []).push({ no: Number(o.no), name: c ? c.name : '', id: o.id || (c ? c.id : ''),
      date: o.date || '', doneDay: o.doneDay || '', owner: c ? c.owner : (o.owner || ''), group: group || '',
      lineName: lineOfDone[assignKey_(o.no, o.id)] || '' });
  }

  function add(person, group, metric, n) {
    if (!n) return;
    const p = person || '（担当者なし）';
    byPerson[p] = byPerson[p] || kpiBlankCounts_();
    byPerson[p][metric] += n;
    if (!group) return;
    byGroup[group] = byGroup[group] || kpiBlankCounts_();
    byGroup[group][metric] += n;
    const gp = byGroupPerson[group] = byGroupPerson[group] || {};
    gp[p] = gp[p] || kpiBlankCounts_();
    gp[p][metric] += n;
  }
  const groupOfPerson = function (name) { return groupOfPerson_(idx, ivSet, name); };
  // 人の数だけに足す（グループの合計には足さない）
  function addPersonOnly(person, group, metric, n) {
    if (!n) return;
    byPerson[person] = byPerson[person] || kpiBlankCounts_();
    byPerson[person][metric] += n;
    const gp = byGroupPerson[group] = byGroupPerson[group] || {};
    gp[person] = gp[person] || kpiBlankCounts_();
    gp[person][metric] += n;
  }

  // 2026-11-11：システムのボタンを使っていない顧客（ほかのチームなど）もステータスで数える。
  //   システム実績に記録がある顧客はそちらを使い、無い顧客だけステータスで補う（二重に数えない）。
  const hasRec = { 'アポ日程切': {}, '面談完了': {} };
  sheetObjects_('システム実績').forEach(function (r) {
    if (hasRec[r.種別] && !(r.顧客NO === '' || r.顧客NO == null)) hasRec[r.種別][Number(r.顧客NO)] = true;
  });

  // 2026-12-02：かぶり数は「2回目以降の応募」だけ（ユーザー決定）。同じIDの中で一番早い応募（応募日→NO→行の順）を初回とし、それ以外をかぶりとする
  const custVals = customerValues_();
  const kabKey = function (r, i) {
    const d = fmtDate_(r[COL.応募日 - 1], tz) || '9999-99-99';
    return d + '|' + ('0000000000' + (Number(r[COL.NO - 1]) || 0)).slice(-10) + '|' + ('0000000' + i).slice(-7);
  };
  const firstKeyOf = {};
  custVals.forEach(function (r, i) {
    const id = String(r[COL.ID - 1] || '').trim();
    if (!id) return;
    const k = kabKey(r, i);
    if (firstKeyOf[id] === undefined || k < firstKeyOf[id]) firstKeyOf[id] = k;
  });

  // 顧客リスト：NOごとの担当者・グループ（同じNOが複数行あることがあるので配列）
  const custByNo = {};
  custVals.forEach(function (r, rowIdx) {
    const name = String(r[COL.名前 - 1] || '').trim();
    const id = String(r[COL.ID - 1] || '').trim();
    if (!name && !id) return;
    const owner = String(r[COL.担当者 - 1] || '').trim();
    const no = r[COL.NO - 1];
    const iv = interviewerOf_(idx, no, id, r[COL.運用アカウント - 1], owner);
    const group = iv ? iv.name : (ivSet[owner] ? owner : '');
    const c = { no: Number(no), owner: owner, group: group, id: id, name: name,
      md: meetingDate_(r[COL.面談予定日 - 1], r[COL.応募日 - 1], tz) };   // 面談日（R列）：アポ済数を面談日で数えるため（2026-11-17）
    (custByNo[Number(no)] = custByNo[Number(no)] || []).push(c);

    if (inMonths(fmtDate_(r[COL.応募日 - 1], tz))) {
      add(owner, group, '応募数', 1);
      // 2026-12-02：かぶり数＝その月の応募のうち、前にも同じIDの応募がある方（2回目以降）。かぶり率＝かぶり数÷応募数
      if (id && firstKeyOf[id] !== kabKey(r, rowIdx)) add(owner, group, 'かぶり数', 1);
    }
    const lineDay = meetingDate_(r[COL.LINE追加日 - 1], r[COL.応募日 - 1], tz);
    const st = String(r[COL.ステータス - 1] || '').trim();
    if (lineDay ? inMonths(lineDay) : (KPI_LINE_DONE_STATUSES.indexOf(st) >= 0 && inMonths(fmtDate_(r[COL.応募日 - 1], tz)))) add(owner, group, 'LINE追加数', 1);
    const mdDay = meetingDate_(r[COL.面談予定日 - 1], r[COL.応募日 - 1], tz);
    if (inMonths(mdDay)) add(owner, group, '面談日が今月の数', 1);
    const nNo = Number(no);
    // 2026-12-01：予約は「予約した面談の日」（R列）の月で数える（面談日が空なら応募日の月）
    if ((st === '面談予約' || st === '面談済み') && !hasRec['アポ日程切'][nNo] && inMonths(DATE_RE.test(mdDay) ? mdDay : fmtDate_(r[COL.応募日 - 1], tz))) {
      add(owner, group, 'アポ予定数（予約）', 1);
      if (upToToday(DATE_RE.test(mdDay) ? mdDay : fmtDate_(r[COL.応募日 - 1], tz))) add(owner, group, '面談予約数（今日まで）', 1);
    }
    // 面談実施（アポ済）：記録が無く、ステータスが面談済みの方は面談日（R列）の月で数える
    if (st === '面談済み' && !hasRec['面談完了'][nNo] && inMonths(mdDay)) {
      add(owner, group, 'アポ済数（面談完了）', 1);
      if (group && owner !== group) addPersonOnly(group, group, 'アポ済数（面談完了）', 1);
      pushDone(owner, c, mdDay);
      if (group && owner !== group) pushDone(group, c, mdDay);
      if (opts.collectDone && group) {
        const gp = doneNames[group] = doneNames[group] || {};
        (gp[owner || '（担当者なし）'] = gp[owner || '（担当者なし）'] || []).push(name || id);
        if (owner !== group) (gp[group] = gp[group] || []).push(name || id);
      }
    }
  });
  const pickCust = function (no, id, who) {
    const list = custByNo[Number(no)] || [];
    if (id) { const hit = list.filter(function (c) { return c.id === id; })[0]; if (hit) return hit; }
    if (who) { const hit2 = list.filter(function (c) { return c.owner === who || c.group === who; })[0]; if (hit2) return hit2; }
    return list[0] || null;
  };

  // 1ON1管理
  oneOnOneRows_().forEach(function (o) {
    const c = pickCust(o.no, o.id, '');
    const owner = c ? c.owner : o.owner, group = c ? c.group : groupOfPerson(o.owner);
    // 1ON1は面談担当者の数字（2026-11-09）：グループの面談担当者の分として数える（面談担当が決まらなければ担当者）
    const who = group || owner;
    if (inMonths(o.date)) add(who, group, '1ON1予約数', 1);
    if (inMonths(o.date) && upToToday(o.date)) add(who, group, '1ON1予約数（今日まで）', 1);   // 1ON1キャンセル率の割る数（2026-12-03）
    // 2026-11-19：1ON1済み数は「1ON1済みにした日」ではなく実際の1ON1日（1ON1管理の1ON1日）で数える。1ON1日が無いときだけ済みにした日
    const oneDay = DATE_RE.test(o.doneDay) ? (DATE_RE.test(o.date) ? o.date : o.doneDay) : '';
    if (oneDay && inMonths(oneDay)) { add(who, group, '1ON1済み数', 1); pushOne(who, group, c, o); }
    // 2026-12-02：1ON1キャンセル数＝1ON1日がその月で、1ON1管理で「キャンセル」にした方。キャンセル率＝÷1ON1予約数
    if (DATE_RE.test(o.canceled) && DATE_RE.test(o.date) && inMonths(o.date) && upToToday(o.date)) add(who, group, '1ON1キャンセル数', 1);
  });

  // システム実績
  const EV = { 'アポ日程切': 'アポ日程切数', '面談完了': 'アポ済数（面談完了）', 'YES': 'YES数', '採用': '採用数' };
  // 2026-12-03：日程変更数＝同じ顧客の2回目以降の予約（アポ日程切）。一番最初の予約の記録（シートの上の行）を覚えておく
  const jisRows = sheetObjects_('システム実績');
  const firstBookRow = {};
  jisRows.forEach(function (r) {
    if (r.種別 !== 'アポ日程切' || r.顧客NO === '' || r.顧客NO == null) return;
    const kNo = Number(r.顧客NO);
    if (firstBookRow[kNo] === undefined) firstBookRow[kNo] = r._row;
  });
  jisRows.forEach(function (r) {
    // 2026-12-03：1ON1の日程変更（1ON1日を別の日に変えた回数）。新しい1ON1日の月で、今日までに1ON1日が来た分。面談担当者の数字
    if (r.種別 === '1ON1日程変更') {
      const m1 = String(r.メモ || '').match(/1ON1日:(\d{4}-\d{2}-\d{2})/);
      const od = m1 ? m1[1] : fmtDate_(r.日付, tz);
      if (!inMonths(od) || !upToToday(od)) return;
      const c1 = (r.顧客NO === '' || r.顧客NO == null) ? null : pickCust(r.顧客NO, '', '');
      const g1 = c1 ? c1.group : groupOfPerson(String(r.担当者 || '').trim());
      const w1 = g1 || (c1 ? c1.owner : String(r.担当者 || '').trim());
      add(w1, g1, '1ON1日程変更数', 1);
      return;
    }
    // 2026-12-03：面談キャンセル数＝未対応リスト（今日の面談）・面談カレンダーの「キャンセル」で記録した方（ステータスを辞退にしただけの方は入らない）。
    //   キャンセルした面談の日（記録のメモ）の月で数える。日程変更して面談予約に戻すと記録は消える。キャンセル率＝÷面談予約数
    if (r.種別 === '面談キャンセル') {
      let cd0 = bookDayFromMemo_(r.メモ);
      const cc = (r.顧客NO === '' || r.顧客NO == null) ? null : pickCust(r.顧客NO, '', String(r.担当者 || '').trim());
      if (!cd0) cd0 = (cc && DATE_RE.test(cc.md)) ? cc.md : fmtDate_(r.日付, tz);
      if (!inMonths(cd0) || !upToToday(cd0)) return;   // 面談日がまだ先のキャンセルは、その日が来てから数える
      const nC = (r.数値 === '' || r.数値 == null) ? 1 : (Number(r.数値) || 0);
      if (cc) add(cc.owner, cc.group, '面談キャンセル数', nC);
      else { const w0 = String(r.担当者 || '').trim(); add(w0, groupOfPerson(w0), '面談キャンセル数', nC); }
      return;
    }
    const metric = EV[r.種別];
    if (!metric) return;
    let dDay = '', bookDay = '';
    if (r.種別 === '面談完了') {
      // 2026-11-17：アポ済数（面談実施数）は「面談済みにした日」ではなく実際の面談日（R列）で数える。
      //   R列が空の方だけ、面談済みにした日（記録の日付）で数える。
      const cd = (r.顧客NO === '' || r.顧客NO == null) ? null : pickCust(r.顧客NO, '', String(r.担当者 || '').trim());
      dDay = (cd && DATE_RE.test(cd.md)) ? cd.md : fmtDate_(r.日付, tz);
      if (!inMonths(dDay)) return;
    } else if (r.種別 === 'アポ日程切') {
      // 2026-12-01：面談予約数は「予約した面談の日」の月で数える（予約のたびに＋1・日時変更も＋1・キャンセルしても減らさないのは同じ）。
      //   記録のメモの面談日 → 無い古い記録はその顧客のR列の面談日 → それも無ければ記録の日付
      let bd = bookDayFromMemo_(r.メモ);
      if (!bd) {
        const cb = (r.顧客NO === '' || r.顧客NO == null) ? null : pickCust(r.顧客NO, '', String(r.担当者 || '').trim());
        bd = (cb && DATE_RE.test(cb.md)) ? cb.md : fmtDate_(r.日付, tz);
      }
      if (!inMonths(bd)) return;
      bookDay = bd;
    } else if (!inMonths(fmtDate_(r.日付, tz))) return;
    if (r.種別 === 'アポ日程切') {   // アポ予定数（予約）にも同じ数を入れる（2026-12-01〜 予約した面談の日の月）
      const n0 = (r.数値 === '' || r.数値 == null) ? 1 : (Number(r.数値) || 0);
      const who0 = String(r.担当者 || '').trim();
      const c0 = (r.顧客NO === '' || r.顧客NO == null) ? null : pickCust(r.顧客NO, '', who0);
      if (c0) add(c0.owner, c0.group, 'アポ予定数（予約）', n0); else add(who0, groupOfPerson(who0), 'アポ予定数（予約）', n0);
      if (upToToday(bookDay)) {   // キャンセル率の割る数（今日までに面談日が来た予約）
        if (c0) add(c0.owner, c0.group, '面談予約数（今日まで）', n0); else add(who0, groupOfPerson(who0), '面談予約数（今日まで）', n0);
        // 2026-12-03：2回目以降の予約＝日程変更（日時変更・キャンセル後の日程変更）。新しい面談日の月で、今日までに面談日が来た分
        const kNo0 = (r.顧客NO === '' || r.顧客NO == null) ? null : Number(r.顧客NO);
        if (kNo0 != null && firstBookRow[kNo0] !== undefined && firstBookRow[kNo0] !== r._row) {
          if (c0) add(c0.owner, c0.group, '面談日程変更数', n0); else add(who0, groupOfPerson(who0), '面談日程変更数', n0);
        }
      }
    }
    const n = (r.数値 === '' || r.数値 == null) ? 1 : (Number(r.数値) || 0);
    const who = String(r.担当者 || '').trim();
    const c = (r.顧客NO === '' || r.顧客NO == null) ? null : pickCust(r.顧客NO, '', who);
    if (c) {
      add(c.owner, c.group, metric, n);
      // アポ済（面談完了）は面談担当者の数字でもある（2026-11-10）：運用者の顧客の分も面談担当者の人の数に足す
      // （グループの合計には二重に入れない）。運用者は自分の顧客が面談済みになった数（報酬のため）。
      if (r.種別 === '面談完了' && c.group && c.owner !== c.group) addPersonOnly(c.group, c.group, metric, n);
      if (r.種別 === '面談完了') {
        pushDone(c.owner, c, dDay);
        if (c.group && c.owner !== c.group) pushDone(c.group, c, dDay);
      }
      if (opts.collectDone && r.種別 === '面談完了' && c.group) {
        const gp = doneNames[c.group] = doneNames[c.group] || {};
        (gp[c.owner || '（担当者なし）'] = gp[c.owner || '（担当者なし）'] || []).push(c.name || c.id);
        if (c.owner !== c.group) (gp[c.group] = gp[c.group] || []).push(c.name || c.id);   // 面談担当者の「面談済の方」にも出す
      }
    }
    else add(who, groupOfPerson(who), metric, n);
  });

  // 面談済みの方の一覧は面談日の新しい順
  Object.keys(doneList).forEach(function (p) {
    doneList[p].sort(function (a, b) { return a.md < b.md ? 1 : a.md > b.md ? -1 : b.no - a.no; });
  });
  Object.keys(oneList).forEach(function (p) {
    oneList[p].sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.no - a.no; });
  });
  return { byPerson: byPerson, byGroup: byGroup, byGroupPerson: byGroupPerson, doneNames: doneNames, doneList: doneList, oneList: oneList };
}

/** LINE登録日（Q列）が空でも、このステータスの方はLINE追加済みとして数える（2026-11-10） */
const KPI_LINE_DONE_STATUSES = ['公式ライン追加', '面談予約', '面談済み'];

/** 面談者（役割＝採用者、または運用者の固定面談担当に名前がある人）の名前の集合 */
function interviewerSet_() {
  const out = {};
  getMembers_().forEach(function (m) {
    if (!truthy_(m.有効)) return;
    const nm = String(m.表示担当者名 || '').trim();
    if (nm && String(m.役割 || '').trim() === '採用者') out[nm] = true;
    const fixed = String(m.固定面談担当 || '').trim();
    if (fixed && String(m.役割 || '').trim() === '運用者') out[fixed] = true;
  });
  return out;
}

/** その人が入るグループ（面談者の名前）。面談者本人ならその人、運用者なら固定面談担当。無ければ '' */
function groupOfPerson_(idx, ivSet, name) {
  name = String(name || '').trim();
  if (!name) return '';
  if (ivSet[name]) return name;
  const n = (idx.nameTo || {})[name];
  if (n && n.interviewer) return n.interviewer;
  const ops = idx.acctTo || {};
  for (const k in ops) if (ops[k].operator === name && ops[k].interviewer) return ops[k].interviewer;
  return '';
}

/** グループの一覧：[{ key: 面談者, members: [面談者, 運用者...] }]（メンバーマスタの順） */
function kpiGroups_() {
  const ivSet = interviewerSet_();
  const groups = {}, order = [];
  const ensure = function (iv) { if (!groups[iv]) { groups[iv] = { key: iv, members: [iv] }; order.push(iv); } return groups[iv]; };
  getMembers_().forEach(function (m) {
    if (!truthy_(m.有効)) return;
    const nm = String(m.表示担当者名 || '').trim();
    const role = String(m.役割 || '').trim();
    if (role === '採用者' && nm) ensure(nm);
  });
  getMembers_().forEach(function (m) {
    if (!truthy_(m.有効)) return;
    const nm = String(m.表示担当者名 || '').trim();
    const fixed = String(m.固定面談担当 || '').trim();
    if (String(m.役割 || '').trim() === '運用者' && nm && fixed && ivSet[fixed]) {
      const g = ensure(fixed);
      if (g.members.indexOf(nm) < 0) g.members.push(nm);
    }
  });
  return order.map(function (k) { return groups[k]; });
}

/** 表示担当者名からその人の目標スプシIDを返す（無ければ空） */
function targetSheetIdByName_(name) {
  return KPI_TARGET_SPREADSHEET_ID;   // 2026-11-10：全員共通の目標スプシ（「担当」の列で人を分ける）
}
/** 目標スプシで「担当」が空の行（前からある行）を、だれの分として扱うか：そのスプシを目標スプシIDに登録している人 */
function targetDefaultOwner_(spreadsheetId) {
  const id = String(spreadsheetId || '').trim();
  const rec = getMembers_().find(function (m) { return String(m.目標スプシID || '').trim() === id && String(m.表示担当者名 || '').trim(); })
    // 登録が無ければ、管理者の面談担当者（安嶋さん）の分とする
    || getMembers_().find(function (m) { return truthy_(m.有効) && String(m.権限 || '').trim() === 'admin' && String(m.役割 || '').trim() === '採用者'; });
  return rec ? String(rec.表示担当者名).trim() : '';
}

/**
 * 面談カレンダー用：ログインユーザーが担当した顧客の、指定した年月ぶんの情報を返す。
 *  days      : 面談予定日（Q列）が入っている日ごとの顧客
 *              [{no, 名前, ステータス, done, yesNo, hire}]
 *              done＝アポ済み（面談完了）が記録されているか、
 *              yesNo＝{type:'YES'|'NO', day}、hire＝{type:'採用'|'不採用', day}（未定なら null）
 *  totals    : 日ごとの数字 { 'YYYY-MM-DD': {done, yes, no, hire} }（システム実績の合計。過去の数字のみの入力ぶんも含む）
 *  followups : 面談済みの顧客のうち、結果（YES／NO、YESなら採用／不採用）がまだの人（月をまたいで残る）と、
 *              この月に結果を入れた人。[{no, 名前, doneDay, yesNo, hire}]
 *              画面側で「選んだ日より前に面談した人」を、未定なら持ち越し、その日に入れたなら「この日に結果を入れた方」に出す。
 * 戻り値： { year, month, days, totals, followups }
 */
function getMeetingCalendar(token, opts) {
  const user = requireUser_(token);
  opts = opts || {};
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const year = Number(opts.year) || Number(Utilities.formatDate(now, tz, 'yyyy'));
  const month = Math.min(Math.max(Number(opts.month) || Number(Utilities.formatDate(now, tz, 'M')), 1), 12);
  const ym = year + '-' + pad2_(month);

  // 2026-11-11：管理者・統括は、ほかの面談担当のカレンダーも見られる（opts.who＝面談担当の名前、'*'＝全員）
  const me = String(user.表示担当者名 || '').trim();
  const canAll = canSeeOverall_(user);
  const who = canAll ? String(opts.who || '').trim() : '';
  // 未対応リストの「今日の面談」は who を渡さない → 安嶋も全員分（2026-12-01）。カレンダーの「自分の分」（who=''）は自分だけのまま
  const noWho = !Object.prototype.hasOwnProperty.call(opts, 'who') || opts.who == null;
  const mode = who ? (who === '*' ? 'all' : 'group') : ((isBoss_(user) || (noWho && seesAllGroups_(user))) ? 'all' : 'mine');

  // システム実績：顧客ごとの面談完了日・YES/NO・採用結果（全期間。1人1件の想定。誰が入れたかは問わない）
  const totals = {};
  const doneDayOf = {}, yesNoOf = {}, hireOf = {};
  const jRows = sheetObjects_('システム実績');
  jRows.forEach(function (r) {
    if (r.顧客NO === '' || r.顧客NO == null) return;
    const day = fmtDate_(r.日付, tz);
    const no = Number(r.顧客NO);
    if (r.種別 === '面談完了') doneDayOf[no] = day;
    else if (r.種別 === 'YES' || r.種別 === 'NO') yesNoOf[no] = { type: r.種別, day: day };
    else if (r.種別 === '採用' || r.種別 === '不採用') hireOf[no] = { type: r.種別, day: day };
  });

  const days = {};
  const nameOf = {};
  const idOf = {};
  const mineKey = {};   // NO|ID → 名前（表示中の顧客）
  const viewNos = {};   // 表示中の顧客NO
  const mdOf = {};      // 顧客NO → 面談日（R列）。結果待ちの「面談 M/D」に出す（2026-11-17）
  const idx = assignIndex_();
  const lineOf = lineNameMap_();   // LINE名（2026-11-10）
  const ivSetCal = interviewerSet_();
  {
    const values = customerValues_();
    values.forEach(function (r) {
      const name = String(r[COL.名前 - 1] || '').trim();
      const id = String(r[COL.ID - 1] || '').trim();
      if (!name && !id) return;
      const owner = String(r[COL.担当者 - 1] || '').trim();
      let isMine = owner === me;
      if (mode === 'mine' && owner !== me) {
        // 面談担当が自分の顧客もカレンダーに出す
        const iv = interviewerOf_(idx, r[COL.NO - 1], id, r[COL.運用アカウント - 1], owner);
        if (!iv || iv.name !== me) return;
        isMine = true;
      } else if (mode === 'group') {
        // その面談担当のグループの顧客（面談担当がその人。決まらなければ担当者がその人）
        const iv2 = interviewerOf_(idx, r[COL.NO - 1], id, r[COL.運用アカウント - 1], owner);
        if (iv2 ? iv2.name !== who : owner !== who) return;
      }
      const no = Number(r[COL.NO - 1]);
      viewNos[no] = true;
      nameOf[no] = name;
      idOf[no] = id;   // 2026-11-10：結果待ちの方にもアカウント名（ID）を出すため
      mineKey[assignKey_(no, id)] = name;
      const md = meetingDate_(r[COL.面談予定日 - 1], r[COL.応募日 - 1], tz);
      if (md) mdOf[no] = md;
      if (!md || md.indexOf(ym) !== 0) return;
      const iv4 = interviewerOf_(idx, r[COL.NO - 1], id, r[COL.運用アカウント - 1], owner);
      if (!days[md]) days[md] = [];
      days[md].push({
        no: no, id: id, 名前: name, lineName: lineOf[assignKey_(no, id)] || '', 担当者: owner, ステータス: r[COL.ステータス - 1],
        // 自分の分か（未対応リストの「今日の面談」の切り替え用。2026-12-02）
        mine: isMine || !!(iv4 && iv4.name === me),
        inGroups: !!iv4 || !!ivSetCal[owner],   // 面談担当のグループ（安嶋・佐々木・若木）に入るか。入らない他チームの方は安嶋の切り替えに出さない
        // 面談済み：記録がある、またはステータスが面談済み（システムを使っていない方も。2026-11-11）
        done: doneDayOf[no] != null || String(r[COL.ステータス - 1] || '').trim() === '面談済み', yesNo: yesNoOf[no] || null, hire: hireOf[no] || null
      });
    });
  }

  // 日ごとの合計（YES／NO／採用の件数）：自分の表示＝自分が入れた分、ほかの人・全員の表示＝表示中の顧客の分
  jRows.forEach(function (r) {
    const day = fmtDate_(r.日付, tz);
    if (day.indexOf(ym) !== 0) return;
    const hasNo = !(r.顧客NO === '' || r.顧客NO == null);
    const by = String(r.担当者 || '').trim();
    if (mode === 'mine') { if (by !== me) return; }
    else if (mode === 'group') { if (hasNo ? !viewNos[Number(r.顧客NO)] : by !== who) return; }
    const n = (r.数値 === '' || r.数値 == null) ? 1 : (Number(r.数値) || 0);
    if (!totals[day]) totals[day] = { done: 0, yes: 0, no: 0, hire: 0 };
    if (r.種別 === '面談完了') totals[day].done += n;
    else if (r.種別 === 'YES') totals[day].yes += n;
    else if (r.種別 === 'NO') totals[day].no += n;   // 画面に件数を出すだけ（数字管理には数えない）
    else if (r.種別 === '採用') totals[day].hire += n;
  });

  // 面談済みの人のうち、結果がまだの人（月をまたいで残る）と、この月に結果を入れた人
  const inMonth = function (x) { return !!x && x.day.indexOf(ym) === 0; };
  const declinedSet = {};   // YESのあと辞退した方（2026-11-10）：LINE締結待ちで残さない
  oneOnOneRows_().forEach(function (o) { if (DATE_RE.test(o.declined)) declinedSet[o.no] = true; });
  const followups = Object.keys(doneDayOf).map(Number)
    .filter(function (no) {
      if (nameOf[no] == null) return false;
      const yn = yesNoOf[no], hire = hireOf[no];
      const pending = !yn || (yn.type === 'YES' && !hire && !declinedSet[no]);
      return pending || inMonth(yn) || inMonth(hire);
    })
    .map(function (no) { return { no: no, id: idOf[no] || '', 名前: nameOf[no], lineName: lineOf[assignKey_(no, idOf[no] || '')] || '', declined: !!declinedSet[no], doneDay: doneDayOf[no], md: mdOf[no] || '', yesNo: yesNoOf[no] || null, hire: hireOf[no] || null }; })
    .sort(function (a, b) { return a.doneDay < b.doneDay ? -1 : a.doneDay > b.doneDay ? 1 : a.no - b.no; });

  // 1ON1（2026-11-06 追加）：1ON1日がこの月の方を日ごとに。1ON1済みは1ON1日の数として totals に（2026-11-19：チェックした日→1ON1日）
  const ones = {};
  oneOnOneRows_().forEach(function (o) {
    const nm = mineKey[assignKey_(o.no, o.id)];
    if (nm == null) return;
    const doneDay = DATE_RE.test(o.doneDay) ? o.doneDay : '';
    if (o.date.indexOf(ym) === 0) (ones[o.date] = ones[o.date] || []).push({ no: o.no, id: o.id, 名前: nm, lineName: lineOf[assignKey_(o.no, o.id)] || '', doneDay: doneDay, canceled: DATE_RE.test(o.canceled) ? o.canceled : '' });
    const oneDay = doneDay ? (DATE_RE.test(o.date) ? o.date : doneDay) : '';
    if (oneDay && oneDay.indexOf(ym) === 0) {
      if (!totals[oneDay]) totals[oneDay] = { done: 0, yes: 0, no: 0, hire: 0 };
      totals[oneDay].oneDone = (totals[oneDay].oneDone || 0) + 1;
    }
  });

  const res = { year: year, month: month, days: days, totals: totals, followups: followups, ones: ones, who: who, mode: mode };
  if (canAll) res.whoOptions = kpiGroups_().map(function (g) { return g.key; });   // 管理者・統括：だれのカレンダーを見るか
  return res;
}

/** その顧客の、指定した種別(YES/採用)の記録日を返す（無ければ空文字） */
function personMarkDay_(no, type) {
  const rows = sheetObjects_('システム実績').filter(function (r) {
    return Number(r.顧客NO) === Number(no) && r.種別 === type;
  });
  return rows.length ? fmtDate_(rows[0].日付) : '';
}

/* 面談の結果の組（1人につき各組1件だけ記録する）。NO・不採用は数字管理には数えない */
const RESULT_GROUPS = {
  yesNo: { types: ['YES', 'NO'], label: 'YES/NO' },
  hire:  { types: ['採用', '不採用'], label: '採用結果' }
};

/** その顧客の、指定した組の結果（{type, day}）を返す。無ければ null */
function resultOf_(no, group) {
  const types = RESULT_GROUPS[group].types;
  const rows = sheetObjects_('システム実績').filter(function (r) {
    return Number(r.顧客NO) === Number(no) && types.indexOf(r.種別) >= 0;
  });
  return rows.length ? { type: String(rows[0].種別), day: fmtDate_(rows[0].日付) } : null;
}

/**
 * 面談の結果を付ける・外す（面談カレンダーの日別パネルから）。自分が担当した顧客のみ。
 * type が組の選択肢のどれかなら、指定した日(dateStr)の記録として入れ直す（組の中で1件だけ）。'' なら未定に戻す。
 */
function setResult_(token, no, group, type, dateStr) {
  const user = requireUser_(token);
  const g = RESULT_GROUPS[group];
  type = String(type || '');
  if (type && g.types.indexOf(type) < 0) throw new Error('選択肢が正しくありません。');
  const day = String(dateStr || '').trim();
  if (type && !DATE_RE.test(day)) throw new Error('日付が正しくありません。');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    const sh = ss_().getSheetByName(CUSTOMER_SHEET);
    findOwnRow_(sh, no, user, g.label + 'を更新');
    const before = resultOf_(no, group);
    // YES以外（NO・未定）にするときは、採用／不採用の記録も一緒に外す（YESの人だけが採用結果を持てるため）
    const hireBefore = (group === 'yesNo' && type !== 'YES') ? resultOf_(no, 'hire') : null;
    deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && g.types.indexOf(r.種別) >= 0; });
    if (hireBefore) {
      const hireTypes = RESULT_GROUPS.hire.types;
      deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(no) && hireTypes.indexOf(r.種別) >= 0; });
    }
    if (type) addJisseki_(no, user, type, 1, day);
    SpreadsheetApp.flush();
    const after = type ? { type: type, day: day } : null;
    if (JSON.stringify(before) !== JSON.stringify(after) || hireBefore) {
      const label = 'NO:' + no + ' ' + g.label + (type ? 'を「' + type + '」（' + mdShort_(day) + '）に設定' : 'を未定に戻した')
        + (hireBefore ? '（' + hireBefore.type + 'の記録も外した）' : '');
      recordUndo_(user, label, { kind: 'result', group: group, no: Number(no), before: before, after: after, hireBefore: hireBefore });
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** YES／NO を付ける・外す。type: 'YES'／'NO'／''（未定に戻す） */
function setYesNoResult(token, no, type, dateStr) {
  return setResult_(token, no, 'yesNo', type, dateStr);
}

/** 採用／不採用 を付ける・外す。type: '採用'／'不採用'／''（未定に戻す） */
function setHireResult(token, no, type, dateStr) {
  return setResult_(token, no, 'hire', type, dateStr);
}

/**
 * 面談カレンダーの「まとめて保存」（2026-11-09 追加）。
 * ops: [{fn, args}] を上から順に実行する（fn は下の4つだけ）。1つ失敗しても残りは続ける。
 * それぞれ今までどおり別の「元に戻す」履歴になる。戻り値：{ results: [{ok, message}] }
 */
const CALENDAR_BULK_FNS = {
  setMeetingDone: setMeetingDone,
  setYesNoResult: setYesNoResult,
  setHireResult: setHireResult,
  setOneOnOneDone: setOneOnOneDone,
  setOneOnOne: setOneOnOne,                    // 1ON1日の変更（2026-11-10）
  setOneOnOneDecline: setOneOnOneDecline,      // 1ON1管理の辞退（2026-11-12：1ON1管理もまとめて保存）
  setOneOnOneCancel: setOneOnOneCancel,        // 1ON1のキャンセル（2026-12-02）
  updateCustomerFields: updateCustomerFields,  // 今日の面談の日時変更・キャンセル（2026-11-10）
  setLineName: setLineName                     // LINE名（2026-11-10）
};
function saveCalendarBulk(token, ops) {
  requireUser_(token);
  if (!Array.isArray(ops) || !ops.length) throw new Error('保存する内容がありません。');
  if (ops.length > 300) throw new Error('一度に保存できる数を超えています。');
  const results = ops.map(function (op) {
    const fn = op && CALENDAR_BULK_FNS[op.fn];
    if (!fn) return { ok: false, message: '保存できない操作です。' };
    try {
      fn.apply(null, [token].concat(op.args || []));
      return { ok: true };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });
  return { results: results };
}

/** 見出し行から列名の位置(0始まり)を探す。前後や途中の空白（全角含む）は無視する。無ければ -1 */
function hdrIdx_(headers, name) {
  const norm = function (s) { return String(s == null ? '' : s).replace(/[\s　]/g, ''); };
  const want = norm(name);
  for (let i = 0; i < headers.length; i++) if (norm(headers[i]) === want) return i;
  return -1;
}

/** 「対象月」セルの値を 'YYYY-MM' に揃える（文字列 '2026-10' / '2026/10' / 日付型のどれでも可） */
function normYm_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM');
  const m = String(v || '').trim().match(/^(\d{4})[-\/](\d{1,2})/);
  return m ? m[1] + '-' + pad2_(m[2]) : '';
}

function ownTargetSheetId_(user) {
  const rec = getMembers_().find(function (m) { return String(m.userId).trim() === user.userId; });
  return rec ? String(rec.目標スプシID || '').trim() : '';
}

/** 目標スプシの「KPI目標」タブから、対象月ごとの目標を返す（{ 'YYYY-MM': { 指標: 数値 } }） */
function readKpiTargetsByMonth_(spreadsheetId, months, who) {
  const out = {};
  (months || []).forEach(function (m) { out[m] = {}; });
  const total = readKpiTargetRows_(spreadsheetId, months, who);
  total.forEach(function (t) { out[t.ym][t.metric] = (out[t.ym][t.metric] || 0) + t.val; });
  return out;
}

/** 対象月ぶんの目標を指標ごとに合計して返す */
function readKpiTargets_(spreadsheetId, months, who) {
  const out = {};
  readKpiTargetRows_(spreadsheetId, months, who).forEach(function (t) {
    out[t.metric] = (out[t.metric] || 0) + t.val;
  });
  return out;
}

/**
 * 「今日までの目標」を返す：月次目標 × 経過日数 ÷ その月の日数 を対象月ぶん合計する。
 * 過ぎた月は月全体の目標、これから来る月は0（達成率を月の日数で出すため）。
 */
function kpiTargetsToDate_(byMonth, months) {
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const curYm = Utilities.formatDate(now, tz, 'yyyy-MM');
  const day = Number(Utilities.formatDate(now, tz, 'd'));
  const out = {};
  (months || []).forEach(function (ym) {
    const p = ym.split('-');
    const daysInMonth = new Date(Number(p[0]), Number(p[1]), 0).getDate();
    const frac = ym < curYm ? 1 : (ym === curYm ? day / daysInMonth : 0);
    const t = byMonth[ym] || {};
    Object.keys(t).forEach(function (metric) {
      out[metric] = (out[metric] || 0) + t[metric] * frac;
    });
  });
  Object.keys(out).forEach(function (k) { out[k] = Math.round(out[k] * 10) / 10; });
  return out;
}

/** 目標スプシのKPI目標タブを1行ずつ読み、対象月に入る行を [{ym, metric, val}] で返す（空欄は除く） */
function readKpiTargetRows_(spreadsheetId, months, who) {
  const rows = [];
  const defOwner = targetDefaultOwner_(spreadsheetId);
  const id = String(spreadsheetId || '').trim();
  if (!id) return rows;
  try {
    const targetSs = SpreadsheetApp.openById(id);
    const sh = targetSs.getSheetByName(KPI_TARGET_SHEET_NAME);
    if (!sh || sh.getLastRow() < 2) return rows;
    const values = sh.getDataRange().getValues();
    const headers = values.shift();
    const idx = { month: hdrIdx_(headers, '対象月'), metric: hdrIdx_(headers, '指標'), target: hdrIdx_(headers, '月次目標'), owner: hdrIdx_(headers, '担当') };
    if (idx.month < 0 || idx.metric < 0 || idx.target < 0) return rows;
    const monthSet = {};
    (months || []).forEach(function (m) { monthSet[m] = true; });
    values.forEach(function (row) {
      const ym = normYm_(row[idx.month]);
      if (!monthSet[ym]) return;
      const owner = (idx.owner >= 0 ? String(row[idx.owner] || '').trim() : '') || defOwner;   // 担当が空なら前からの持ち主
      if (who != null && who !== '' && owner !== String(who).trim()) return;
      if (row[idx.target] === '' || row[idx.target] == null) return;   // 空欄は「目標なし」
      rows.push({ ym: ym, metric: String(row[idx.metric] || '').trim(), val: Number(row[idx.target]) || 0 });
    });
  } catch (e) {
    // スプシが開けない・権限がない等の場合は「目標なし」として扱う
  }
  return rows;
}

/* ============================================================
 *  目標の設定（2026-11-10：グループ＝面談担当者の分と、運用者の分をシステムで入れる）
 *   入れられる人：管理者・統括は全員分、面談担当者は自分のグループと自分の運用者の分。
 *   保存すると共通の目標スプシ「KPI目標」タブに（対象月／指標／月次目標／担当）で入る。
 * ============================================================ */
function targetPeople_(user) {
  const isAdmin = String(user.権限 || '').trim() === 'admin' || isBoss_(user);   // 統括も全員分（2026-11-11）
  const me = String(user.表示担当者名 || '').trim();
  const out = [];
  kpiGroups_().forEach(function (g) {
    if (!isAdmin && !(String(user.役割 || '').trim() === '採用者' && g.key === me)) return;
    out.push({ name: g.key, kind: 'group', label: g.key + 'G', group: g.key });
    g.members.forEach(function (p) { if (p !== g.key) out.push({ name: p, kind: 'operator', label: p, group: g.key }); });
  });
  return out;
}
function getTargetPeople(token) {
  const user = requireUser_(token);
  return { people: targetPeople_(user) };
}
function targetPersonOf_(user, who) {
  const p = targetPeople_(user).filter(function (x) { return x.name === String(who || '').trim(); })[0];
  if (!p) throw new Error('この人の目標は入れられません。');
  return p;
}
/** その人のその月の目標：{ metrics, values:{指標:数値} } */
function getKpiTargetsFor(token, ym, who) {
  const user = requireUser_(token);
  const p = targetPersonOf_(user, who);
  const month = normYm_(ym);
  return { metrics: p.kind === 'group' ? KPI_ALL_METRICS : KPI_SHOW_METRICS, values: readKpiTargets_(KPI_TARGET_SPREADSHEET_ID, [month], p.name) };
}
/** その人のその月の目標を保存する。values: {指標: 数値 or ''}（''は目標なし） */
function saveKpiTargetsFor(token, ym, who, values) {
  const user = requireUser_(token);
  const p = targetPersonOf_(user, who);
  const month = normYm_(ym);
  if (!month) throw new Error('対象月が正しくありません。');
  const allowed = p.kind === 'group' ? KPI_ALL_METRICS : KPI_SHOW_METRICS;
  const updates = {};
  allowed.forEach(function (metric) {
    if (!values || !Object.prototype.hasOwnProperty.call(values, metric)) return;
    const raw = values[metric];
    if (raw === '' || raw == null) { updates[metric] = ''; return; }
    const n = Number(raw);
    if (isNaN(n) || n < 0) throw new Error('「' + metric + '」は0以上の数字で入力してください。');
    updates[metric] = n;
  });
  let targetSs;
  try { targetSs = SpreadsheetApp.openById(KPI_TARGET_SPREADSHEET_ID); } catch (e) {
    throw new Error('目標スプシを開けません。共有設定（編集権限）を確認してください。');
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    let sh = targetSs.getSheetByName(KPI_TARGET_SHEET_NAME);
    if (!sh) sh = targetSs.insertSheet(KPI_TARGET_SHEET_NAME);
    if (sh.getLastRow() < 1) {
      sh.getRange(1, 1, 1, 4).setValues([['対象月', '指標', '月次目標', '担当']]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    let lastCol = Math.max(sh.getLastColumn(), 3);
    let headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    const defOwner = targetDefaultOwner_(KPI_TARGET_SPREADSHEET_ID);
    if (hdrIdx_(headers, '担当') < 0) {
      // 「担当」の列を足して、前からある行には持ち主（安嶋さんなど）を入れておく
      lastCol += 1;
      sh.getRange(1, lastCol).setValue('担当').setFontWeight('bold');
      if (sh.getLastRow() >= 2 && defOwner) {
        const n = sh.getLastRow() - 1;
        const mcol = hdrIdx_(headers, '対象月') + 1;
        const ms = sh.getRange(2, mcol, n, 1).getValues();
        sh.getRange(2, lastCol, n, 1).setValues(ms.map(function (r) { return [r[0] === '' ? '' : defOwner]; }));
      }
      headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    }
    const idx = { month: hdrIdx_(headers, '対象月') + 1, metric: hdrIdx_(headers, '指標') + 1, target: hdrIdx_(headers, '月次目標') + 1, owner: hdrIdx_(headers, '担当') + 1 };
    if (idx.month < 1 || idx.metric < 1 || idx.target < 1) throw new Error('目標スプシの「KPI目標」タブの見出しが「対象月／指標／月次目標」になっていません。');
    const lastRow = sh.getLastRow();
    const rows = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
    Object.keys(updates).forEach(function (metric) {
      const val = updates[metric];
      const hits = [];
      rows.forEach(function (r, i) {
        const owner = String(r[idx.owner - 1] || '').trim() || defOwner;
        if (normYm_(r[idx.month - 1]) === month && String(r[idx.metric - 1] || '').trim() === metric && owner === p.name) hits.push(i + 2);
      });
      if (hits.length) {
        sh.getRange(hits[0], idx.target).setValue(val);
        sh.getRange(hits[0], idx.owner).setValue(p.name);
        for (let k = 1; k < hits.length; k++) sh.getRange(hits[k], idx.target).setValue('');   // 重複行は空にして二重計上を防ぐ
      } else if (val !== '') {
        const row = sh.getLastRow() + 1;
        sh.getRange(row, idx.month).setNumberFormat('@').setValue(month);
        sh.getRange(row, idx.metric).setValue(metric);
        sh.getRange(row, idx.target).setValue(val);
        sh.getRange(row, idx.owner).setValue(p.name);
      }
    });
    SpreadsheetApp.flush();
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** サイト上の「目標を編集」用：指定した月の目標を返す（{hasTargetSheet, values:{指標:数値}}） */
function getMyKpiTargets(token, ym) {
  const user = requireUser_(token);
  if (user.役割 !== '採用者') throw new Error('採用者のみ利用できます。');
  const id = ownTargetSheetId_(user);
  if (!id) return { hasTargetSheet: false, values: {} };
  return { hasTargetSheet: true, values: readKpiTargets_(id, [normYm_(ym)]) };
}

/**
 * サイト上の「目標を編集」から、指定した月の目標を目標スプシの「KPI目標」タブへ書き込む。
 * values: { 指標名: 数値または空文字 }（空文字は「目標なし」にする）。
 * すでに同じ月・指標の行があれば上書き、なければ行を追加する。
 * ※目標スプシに「編集権限」が必要。タブが無ければ自動で作る。
 */
function saveMyKpiTargets(token, ym, values) {
  const user = requireUser_(token);
  if (user.役割 !== '採用者') throw new Error('採用者のみ設定できます。');
  const month = normYm_(ym);
  if (!month) throw new Error('対象月が正しくありません。');
  const id = ownTargetSheetId_(user);
  if (!id) throw new Error('先に「目標スプシ」のIDを登録してください。');

  const updates = {};
  KPI_ALL_METRICS.forEach(function (metric) {
    if (!values || !Object.prototype.hasOwnProperty.call(values, metric)) return;
    const raw = values[metric];
    if (raw === '' || raw == null) { updates[metric] = ''; return; }
    const n = Number(raw);
    if (isNaN(n) || n < 0) throw new Error('「' + metric + '」は0以上の数字で入力してください。');
    updates[metric] = n;
  });

  let targetSs;
  try { targetSs = SpreadsheetApp.openById(id); } catch (e) {
    throw new Error('目標スプシを開けません。IDと共有設定（編集権限）を確認してください。');
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  }
  try {
    let sh = targetSs.getSheetByName(KPI_TARGET_SHEET_NAME);
    if (!sh) sh = targetSs.insertSheet(KPI_TARGET_SHEET_NAME);
    if (sh.getLastRow() < 1) {
      sh.getRange(1, 1, 1, 3).setValues([['対象月', '指標', '月次目標']]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    const lastCol = Math.max(sh.getLastColumn(), 3);
    const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    const idx = { month: hdrIdx_(headers, '対象月') + 1, metric: hdrIdx_(headers, '指標') + 1, target: hdrIdx_(headers, '月次目標') + 1 };
    if (idx.month < 1 || idx.metric < 1 || idx.target < 1) {
      throw new Error('目標スプシの「KPI目標」タブの見出しが「対象月／指標／月次目標」になっていません。');
    }

    const lastRow = sh.getLastRow();
    const rows = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
    Object.keys(updates).forEach(function (metric) {
      const val = updates[metric];
      const hits = [];
      rows.forEach(function (r, i) {
        if (normYm_(r[idx.month - 1]) === month && String(r[idx.metric - 1] || '').trim() === metric) hits.push(i + 2);
      });
      if (hits.length) {
        sh.getRange(hits[0], idx.target).setValue(val);
        for (let k = 1; k < hits.length; k++) sh.getRange(hits[k], idx.target).setValue('');   // 重複行は空にして二重計上を防ぐ
      } else if (val !== '') {
        const row = sh.getLastRow() + 1;
        sh.getRange(row, idx.month).setNumberFormat('@').setValue(month);
        sh.getRange(row, idx.metric).setValue(metric);
        sh.getRange(row, idx.target).setValue(val);
      }
    });
    SpreadsheetApp.flush();
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================
 *  目標スプシの「KPI実績」タブへ、月ごとの現状の数字と転換率を書き出す（2026-09-22 追加）
 *   転換率＝ひとつ前の段階の現状に対する割合
 *   （LINE追加÷応募、アポ日程切÷LINE追加、アポ予定÷アポ日程切、アポ済÷アポ予定、YES÷アポ済、採用÷YES）
 *   サイト → スプシの一方通行。スプシ側で直してもサイトには戻らない。
 * ============================================================ */
const KPI_ACTUAL_SHEET_NAME = 'KPI実績';
const KPI_PREV = {
  'LINE追加数': '応募数',
  'アポ日程切数': 'LINE追加数',
  'アポ予定数（予約）': 'LINE追加数',   // アポ日程切数を外したので LINE追加数 に対する割合
  'アポ済数（面談完了）': 'アポ予定数（予約）',
  'YES数': 'アポ済数（面談完了）',
  '採用数': 'YES数',
  '1ON1予約数': '採用数',
  '1ON1済み数': '1ON1予約数'
};
const KPI_RATE_HEADERS = ['LINE追加率', 'アポ日程切率', 'アポ予定率', 'アポ済率', 'YES率', '採用率'];
const KPI_ONE_RATE_HEADERS = ['1ON1予約率', '1ON1済み率'];

/** 転換率（%・小数第1位）。ひとつ前の段階が0または無いときは null */
function convRate_(counts, metric) {
  const prev = KPI_PREV[metric];
  if (!prev) return null;
  const d = Number(counts[prev]) || 0;
  if (!d) return null;
  return Math.round((Number(counts[metric]) || 0) / d * 1000) / 10;
}

function writeKpiActuals_(spreadsheetId, month, counts, who) {
  writeKpiActualsMany_(spreadsheetId, month, [{ who: who || targetDefaultOwner_(spreadsheetId), counts: counts }]);
}
/** 「KPI実績」タブに、月×担当ごとに1行ずつ現状と転換率を書く（list: [{who, counts}]） */
function writeKpiActualsMany_(spreadsheetId, month, list) {
  const targetSs = SpreadsheetApp.openById(spreadsheetId);
  let sh = targetSs.getSheetByName(KPI_ACTUAL_SHEET_NAME);
  // 1ON1の2つは「更新日時」の右、「担当」はその右（前からある列の並びは変えない）
  const headers = ['対象月'].concat(KPI_RECRUITER_METRICS, KPI_RATE_HEADERS, ['更新日時'], KPI_ONE_METRICS, KPI_ONE_RATE_HEADERS, ['担当']);
  const ownerCol = headers.length;
  if (!sh) sh = targetSs.insertSheet(KPI_ACTUAL_SHEET_NAME);
  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < headers.length) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }
  const defOwner = targetDefaultOwner_(spreadsheetId);
  const last = sh.getLastRow();
  const existing = last >= 2 ? sh.getRange(2, 1, last - 1, ownerCol).getValues() : [];
  const keyOf = function (r) { return normYm_(r[0]) + '|' + (String(r[ownerCol - 1] || '').trim() || defOwner); };
  const rowByKey = {};
  existing.forEach(function (r, i) { const k = keyOf(r); if (!rowByKey[k]) rowByKey[k] = i + 2; });
  let nextRow = Math.max(last, 1) + 1;
  const rateOf = function (counts, m) { const r = convRate_(counts, m); return r == null ? '' : r; };
  (list || []).forEach(function (item) {
    const counts = item.counts || {};
    const who = String(item.who || '').trim();
    const allZero = KPI_ALL_METRICS.every(function (m) { return !Number(counts[m]); });
    let row = rowByKey[month + '|' + who];
    if (!row && allZero) return;   // まだ何も無い人・月は行を作らない
    if (!row) { row = nextRow++; rowByKey[month + '|' + who] = row; }
    const rates = KPI_RECRUITER_METRICS.filter(function (m) { return !!KPI_PREV[m]; }).map(function (m) { return rateOf(counts, m); });
    const oneRates = KPI_ONE_METRICS.map(function (m) { return rateOf(counts, m); });
    const vals = [month]
      .concat(KPI_RECRUITER_METRICS.map(function (m) { return Number(counts[m]) || 0; }))
      .concat(rates)
      .concat([new Date()])
      .concat(KPI_ONE_METRICS.map(function (m) { return counts[m] == null ? '' : (Number(counts[m]) || 0); }))
      .concat(oneRates)
      .concat([who]);
    const dateCol = 1 + KPI_RECRUITER_METRICS.length + rates.length + 1;
    sh.getRange(row, 1).setNumberFormat('@');
    sh.getRange(row, 1, 1, vals.length).setValues([vals]);
    sh.getRange(row, 1 + KPI_RECRUITER_METRICS.length + 1, 1, rates.length).setNumberFormat('0.0"%"');
    sh.getRange(row, dateCol).setNumberFormat('yyyy-mm-dd hh:mm');
    sh.getRange(row, dateCol + KPI_ONE_METRICS.length + 1, 1, oneRates.length).setNumberFormat('0.0"%"');
  });
}

/**
 * 数字管理ダッシュボードのメイン関数（2026-11-06 グループ／個別に再設計）。
 * opts: {mode:'month'|'quarter', year, month, quarter, view:'group'|'person', key:グループの面談者名 or 人の名前}
 *  - グループ：面談者＋その面談者に紐づいた運用者の合計。目標は面談者の目標スプシ。内訳（人ごと）もつける。
 *  - 個別：1人分（その人が担当者＝M列の顧客）。目標なし（実績と転換率だけ）。
 *  - 見られる範囲：自分のグループとその中の人。管理者（権限 admin）は全グループ。
 * 戻り値：{ months, role, view, key, label, groups:[{key, members}], counts, breakdown:{cols, counts}|null,
 *          targets, targetsToDate, hasTargetSheet, metrics, actualsSync }
 */
function getKpiDashboard(token, opts) {
  const user = requireUser_(token);
  opts = opts || {};
  const months = monthsForRequest_(opts);
  const me = String(user.表示担当者名 || '').trim();
  const isAdmin = String(user.権限 || '').trim() === 'admin';

  const allGroups = kpiGroups_();
  const idx = assignIndex_();
  const myGroup = groupOfPerson_(idx, interviewerSet_(), me);
  const groups = (isAdmin || String(user.役割 || '').trim() === '統括') ? allGroups : allGroups.filter(function (g) { return g.key === myGroup; });
  const persons = [];
  groups.forEach(function (g) { g.members.forEach(function (p) { if (persons.indexOf(p) < 0) persons.push(p); }); });
  if (persons.indexOf(me) < 0) persons.push(me);   // グループに入っていない人も、自分の数字は見られる

  let view = opts.view === 'person' ? 'person' : 'group';
  let key = String(opts.key || '').trim();
  if (view === 'group' && !groups.some(function (g) { return g.key === key; })) {
    key = groups.some(function (g) { return g.key === myGroup; }) ? myGroup : (groups[0] ? groups[0].key : '');
    if (!key) { view = 'person'; key = me; }
  }
  if (view === 'person' && persons.indexOf(key) < 0) key = me;

  const all = computeKpiCounts_(months, { collectDoneList: true });   // 面談済みの方の一覧も（2026-11-18）
  const result = {
    months: months, role: user.役割, view: view, key: key, groups: groups, metrics: KPI_ALL_METRICS,
    targets: {}, targetsToDate: {}, hasTargetSheet: false, actualsSync: null, breakdown: null
  };

  if (view === 'group') {
    const g = groups.filter(function (x) { return x.key === key; })[0];
    result.label = key + 'グループ';
    result.counts = all.byGroup[key] || kpiBlankCounts_();
    const per = all.byGroupPerson[key] || {};
    const cols = g.members.slice();
    Object.keys(per).forEach(function (p) { if (cols.indexOf(p) < 0) cols.push(p); });   // 他のグループの運用者から来た顧客など
    const bc = {}, otherG = {};
    cols.forEach(function (p) {
      // 2026-11-17：このグループの運用者の列は、その運用者の顧客の全部の数（個別・スプシと同じ）。他のグループが引き取った分は otherG
      if (p !== key && g.members.indexOf(p) >= 0) {
        const f = operatorFullCounts_(all, key, p);
        bc[p] = f.counts; otherG[p] = f.other;
      } else {
        bc[p] = per[p] || kpiBlankCounts_();
      }
    });
    // 面談済みの方の一覧（人ごと）：運用者の列は全部（他のグループが引き取った分も）、面談者の列はグループで面談した方
    const doneLists = {};
    cols.forEach(function (p) {
      const list = all.doneList[p] || [];
      doneLists[p] = (p !== key && g.members.indexOf(p) < 0) ? list.filter(function (x) { return x.group === key; }) : list;
    });
    // 1ON1済みの方の一覧（面談担当者の列だけ。グループの数と同じ人）
    const oneLists = {};
    oneLists[key] = (all.oneList[key] || []).filter(function (x) { return x.group === key; });
    result.breakdown = { cols: cols, members: g.members, counts: bc, otherG: otherG, doneLists: doneLists, oneLists: oneLists };

    const targetSheetId = targetSheetIdByName_(key);
    if (targetSheetId) {
      const byMonth = readKpiTargetsByMonth_(targetSheetId, months, key);
      result.targets = readKpiTargets_(targetSheetId, months, key);
      result.targetsToDate = kpiTargetsToDate_(byMonth, months);   // 今日までの目標（月の日数で日割り）
      result.hasTargetSheet = true;
      // 月次表示で、面談者本人が自分のグループを開いたときは、目標スプシの「KPI実績」タブへグループの数字を書き出す
      if (opts.mode !== 'quarter' && (key === me || isAdmin || isBoss_(user))) {
        try {
          writeKpiActuals_(targetSheetId, months[0], result.counts, key);
          result.actualsSync = { ok: true };
        } catch (e) {
          result.actualsSync = { ok: false, message: '目標スプシの「' + KPI_ACTUAL_SHEET_NAME + '」タブに書き込めませんでした（編集権限を確認してください）。' };
        }
      }
    }
  } else {
    result.label = key;
    result.counts = all.byPerson[key] || kpiBlankCounts_();
    result.doneList = all.doneList[key] || [];   // 面談済みの方の一覧（2026-11-18）
    result.oneList = all.oneList[key] || [];     // 1ON1済みの方の一覧（2026-11-19）
    result.personGroup = groupOfPerson_(idx, interviewerSet_(), key);
    result.personRole = (result.personGroup === key) ? '面談者' : (result.personGroup ? '運用者' : '');
    if (result.personRole !== '面談者') result.metrics = KPI_SHOW_METRICS;   // 1ON1は面談担当者だけに出す
    if (result.personRole === '運用者') {   // 運用者の目標（2026-11-10）
      const sid = targetSheetIdByName_(key);
      result.targets = readKpiTargets_(sid, months, key);
      result.targetsToDate = kpiTargetsToDate_(readKpiTargetsByMonth_(sid, months, key), months);
      result.hasTargetSheet = true;
    }
  }
  return result;
}

/* ============================================================
 *  面談済みタブ・1ON1管理（2026-11-06 追加）
 *   面談済みにした方（自分が担当者か面談担当の顧客）を「面談済み」タブに出し、
 *   採用になった方の1ON1日（日付だけ）と1ON1済みを入れる。
 *   記録はスプシの「1ON1管理」シート（顧客NO＋IDで1人1行）。1ON1日を消すと行ごと消す。
 *   1ON1済み数は、1ON1済みにチェックした日（今日）で数える。
 * ============================================================ */

/** 1ON1管理シートの記録：[{ row, no, id, owner, date:'yyyy-mm-dd', doneDay:'yyyy-mm-dd'|'' }]（1ON1日が無い行は除く） */
function oneOnOneRows_() {
  const tz = Session.getScriptTimeZone();
  return sheetObjects_('1ON1管理').map(function (r) {
    return {
      row: r._row, no: Number(r.顧客NO), id: String(r.ID || '').trim(), owner: String(r.担当者 || '').trim(),
      date: fmtDate_(r['1ON1日'], tz), doneDay: fmtDate_(r['1ON1済み日'], tz), declined: fmtDate_(r['辞退日'], tz),
      canceled: fmtDate_(r['キャンセル日'], tz)   // 2026-12-02：1ON1のキャンセル（1ON1日は残す）
    };
  }).filter(function (o) { return o.no && (DATE_RE.test(o.date) || DATE_RE.test(o.declined)); });   // 辞退の方は1ON1日が空
}

/** その顧客の1ON1の記録（{date, doneDay}）。無ければ null */
function oneOnOneOf_(no, id) {
  const key = assignKey_(no, id);
  const hit = oneOnOneRows_().filter(function (o) { return assignKey_(o.no, o.id) === key; })[0];
  if (!hit) return null;
  if (DATE_RE.test(hit.declined)) return { date: '', doneDay: '', declined: hit.declined };   // 辞退
  const o = { date: hit.date, doneDay: DATE_RE.test(hit.doneDay) ? hit.doneDay : '' };
  if (DATE_RE.test(hit.canceled)) o.canceled = hit.canceled;   // キャンセルのときだけ持つ（前の履歴と比べられるように）
  return o;
}

/** 1ON1管理シートに書く（info=null なら行を消す）。info = {date, doneDay}、who = {name, owner, interviewer} */
function writeOneOnOne_(no, id, info, user, who) {
  const sh = mgmtSheet_('1ON1管理');
  const key = assignKey_(no, id);
  sheetObjects_('1ON1管理')
    .filter(function (r) { return assignKey_(r.顧客NO, r.ID) === key; })
    .map(function (r) { return r._row; })
    .sort(function (a, b) { return b - a; })
    .forEach(function (row) { sh.deleteRow(row); });
  if (info && (info.date || info.declined)) {
    if (String(sh.getRange(1, 10).getValue() || '').trim() !== '辞退日') sh.getRange(1, 10).setValue('辞退日').setFontWeight('bold');   // 前からあるシートに見出しを足す
    if (String(sh.getRange(1, 11).getValue() || '').trim() !== 'キャンセル日') sh.getRange(1, 11).setValue('キャンセル日').setFontWeight('bold');   // 2026-12-02
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 6, 1, 2).setNumberFormat('@');   // 日付は 'yyyy-mm-dd' の文字で残す（勝手に日付型に変わらないように）
    sh.getRange(row, 10, 1, 2).setNumberFormat('@');
    sh.getRange(row, 1, 1, 11).setValues([[Number(no), String(id || ''), who.name || '', who.owner || '', who.interviewer || '',
      info.date || '', info.doneDay || '', user.表示担当者名, new Date(), info.declined || '', info.canceled || '']]);
  }
  invalidateSheet_('1ON1管理');
}

/** 顧客1行の名前・担当者・面談担当 */
function customerWho_(sh, row) {
  const v = sh.getRange(row, 1, 1, COL.運用アカウント).getValues()[0];
  const owner = String(v[COL.担当者 - 1] || '').trim();
  const iv = interviewerOf_(assignIndex_(), v[COL.NO - 1], v[COL.ID - 1], v[COL.運用アカウント - 1], owner);
  return { name: String(v[COL.名前 - 1] || '').trim(), id: String(v[COL.ID - 1] || '').trim(), owner: owner, interviewer: iv ? iv.name : '' };
}

function oneLabel_(o) {
  if (!o) return 'なし';
  if (o.declined) return '辞退（' + mdShort_(o.declined) + '）';
  if (o.canceled) return mdShort_(o.date) + '・キャンセル';
  return mdShort_(o.date) + (o.doneDay ? '・済み（' + mdShort_(o.doneDay) + '）' : '');
}

/** 1ON1の記録を変える共通処理（変わったら元に戻す履歴に残す） */
function changeOneOnOne_(user, no, id, label, decide) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    const sh = ss_().getSheetByName(CUSTOMER_SHEET);
    const row = findOwnRow_(sh, no, user, '1ON1を更新', id);
    const who = customerWho_(sh, row);
    const before = oneOnOneOf_(no, who.id);
    const after = decide(before, who);
    if (JSON.stringify(before) === JSON.stringify(after)) return { ok: true };
    writeOneOnOne_(no, who.id, after, user, who);
    SpreadsheetApp.flush();
    recordUndo_(user, 'NO:' + no + ' ' + who.name + '：' + label + '（' + oneLabel_(before) + '→' + oneLabel_(after) + '）',
      { kind: 'oneOnOne', no: Number(no), id: who.id, before: before, after: after });
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** 1ON1日を入れる・変える・消す（date='' で消す＝1ON1済みも消える）。「採用」の方だけ入れられる */
function setOneOnOne(token, no, id, date) {
  const user = requireUser_(token);
  date = String(date || '').trim();
  if (date && !DATE_RE.test(date)) throw new Error('1ON1の日付が正しくありません。');
  let resched = '';
  const res = changeOneOnOne_(user, no, id, '1ON1日', function (before) {
    if (!date) return null;
    const hire = resultOf_(no, 'hire');
    if (!hire || hire.type !== '採用') throw new Error('1ON1日は「LINE締結」になった方だけ入れられます。');
    // 2026-12-03：入っていた1ON1日を別の日に変えた＝1ON1の日程変更（数字管理で数える）
    if (before && DATE_RE.test(before.date) && before.date !== date && !before.declined) resched = date;
    return { date: date, doneDay: before ? before.doneDay : '' };
  });
  if (resched) addJisseki_(no, user, '1ON1日程変更', 1, '', '1ON1日:' + resched);
  return res;
}

/** 1ON1済みにする・外す。済みにした日（今日）で数える。1ON1日が入っている方だけ */
function setOneOnOneDone(token, no, id, done) {
  const user = requireUser_(token);
  return changeOneOnOne_(user, no, id, '1ON1済み', function (before) {
    if (!before) throw new Error('先に1ON1日を入れてください。');
    if (done && before.canceled) throw new Error('キャンセルの方は1ON1済みにできません（先にキャンセルを取り消すか、1ON1日を変えてください）。');
    return { date: before.date, doneDay: done ? todayYmd_() : '' };
  });
}

/**
 * 2026-12-02：1ON1のキャンセル（1ON1日はそのまま残して「キャンセル」の印を付ける）・取り消し。
 * 1ON1日を別の日に変えると（日程変更）キャンセルは外れる＝キャンセル数に入らない。1ON1済みの方はキャンセルにできない。
 */
function setOneOnOneCancel(token, no, id, on) {
  const user = requireUser_(token);
  on = (on === true || on === 'true');
  return changeOneOnOne_(user, no, id, on ? '1ON1キャンセル' : '1ON1キャンセルの取り消し', function (before) {
    if (!before || !before.date) throw new Error('1ON1日が入っている方だけキャンセルにできます。');
    if (on && before.doneDay) throw new Error('1ON1済みの方はキャンセルにできません（先に1ON1済みを外してください）。');
    if (on) return { date: before.date, doneDay: '', canceled: before.canceled || todayYmd_() };
    return { date: before.date, doneDay: before.doneDay || '' };
  });
}

/**
 * YESのあとで辞退にする・取り消す（2026-11-10）。顧客リストのステータスは「面談済み」のまま変えない
 * （アポ済数・YES数・LINE締結数はそのまま）。1ON1日は消す。1ON1済みの方は辞退にできない。
 * 取り消すと記録なし（1ON1日はもう一度入れる）。辞退の方に1ON1日を入れても辞退は外れる。
 */
function setOneOnOneDecline(token, no, id, on) {
  const user = requireUser_(token);
  on = (on === true || on === 'true');
  return changeOneOnOne_(user, no, id, on ? '辞退' : '辞退を取り消し', function (before) {
    if (!on) return (before && before.declined) ? null : before;
    if (before && before.doneDay) throw new Error('1ON1済みの方は辞退にできません（先に1ON1済みを外してください）。');
    const yn = resultOf_(no, 'yesNo');
    if (!yn || yn.type !== 'YES') throw new Error('辞退にできるのはYESの方だけです。');
    if (before && before.declined) return before;
    return { date: '', doneDay: '', declined: todayYmd_() };
  });
}

/** 元に戻す（undoLast から）：1ON1の記録を前の状態に戻す */
function undoOneOnOne_(user, data, conflict) {
  const cur = oneOnOneOf_(data.no, data.id);
  if (JSON.stringify(cur) !== JSON.stringify(data.after)) conflict();
  const sh = ss_().getSheetByName(CUSTOMER_SHEET);
  const row = findOwnRow_(sh, data.no, user, '元に戻', data.id);
  writeOneOnOne_(data.no, data.id, data.before, user, customerWho_(sh, row));
  // 2026-12-03：1ON1日の日程変更を元に戻したら、その日程変更の記録も消す
  const b0 = data.before || {}, a0 = data.after || {};
  if (DATE_RE.test(b0.date) && DATE_RE.test(a0.date) && b0.date !== a0.date) {
    deleteJissekiRows_(function (r) { return Number(r.顧客NO) === Number(data.no) && r.種別 === '1ON1日程変更' && String(r.メモ || '').indexOf(a0.date) >= 0; });
  }
}

/**
 * 「面談済み」タブ：ステータスが「面談済み」で、担当者か面談担当が自分で、システムで面談済みにした顧客（NOにした方は出さない）。
 * それぞれに 面談済みにした日（アポ済みの記録日）・YES/NO・採用・1ON1 をつけて返す。
 * opts.fresh=true でスプシから読み直す（再読込ボタン）。
 * 戻り値：{ items: [{no, id, 名前, 担当者, 応募日, 面談日, doneDay, yesNo, hire, one}] }（面談済みにした日が新しい順）
 */
function getDoneList(token, opts) {
  const user = requireUser_(token);
  opts = opts || {};
  const tz = Session.getScriptTimeZone();
  const me = String(user.表示担当者名 || '').trim();
  const idx = assignIndex_();
  const ivSetD = interviewerSet_();

  const doneDayOf = {}, yesNoOf = {}, hireOf = {};
  sheetObjects_('システム実績').forEach(function (r) {
    if (r.顧客NO === '' || r.顧客NO == null) return;
    const no = Number(r.顧客NO), day = fmtDate_(r.日付, tz);
    if (r.種別 === '面談完了') doneDayOf[no] = day;
    else if (r.種別 === 'YES' || r.種別 === 'NO') yesNoOf[no] = { type: String(r.種別), day: day };
    else if (r.種別 === '採用' || r.種別 === '不採用') hireOf[no] = { type: String(r.種別), day: day };
  });
  const oneOf = {};
  oneOnOneRows_().forEach(function (o) {
    oneOf[assignKey_(o.no, o.id)] = DATE_RE.test(o.declined) ? { date: '', doneDay: '', declined: o.declined }
      : { date: o.date, doneDay: DATE_RE.test(o.doneDay) ? o.doneDay : '', canceled: DATE_RE.test(o.canceled) ? o.canceled : '' };
  });

  const items = [];
  const lineOf = lineNameMap_();
  customerValues_(!!opts.fresh).forEach(function (r) {
    if (String(r[COL.ステータス - 1] || '').trim() !== '面談済み') return;
    const name = String(r[COL.名前 - 1] || '').trim();
    const id = String(r[COL.ID - 1] || '').trim();
    if (!name && !id) return;
    const owner = String(r[COL.担当者 - 1] || '').trim();
    const no = r[COL.NO - 1];
    const iv = interviewerOf_(idx, no, id, r[COL.運用アカウント - 1], owner);
    if (owner !== me && !(iv && iv.name === me) && !seesAllGroups_(user)) return;   // 統括と安嶋は全員分
    const n = Number(no);
    // 2026-11-09：システム（未対応リスト／カレンダー）で面談済みにした方を出す。NOにした方は出さない
    //  （システム導入前から面談済みで、面談済みの記録もYESも無い方は出さない）
    const yn = yesNoOf[n];
    if (yn && yn.type === 'NO') return;
    if (!doneDayOf[n] && !yn) return;
    items.push({
      no: n, id: id, 名前: name, 担当者: owner,
      mine: owner === me || !!(iv && iv.name === me),   // 自分の分か（未対応リストの「今日の1ON1」の切り替え用。2026-12-02）
      inGroups: !!iv || !!ivSetD[owner],
      応募日: fmtDate_(r[COL.応募日 - 1], tz),
      面談日: meetingDate_(r[COL.面談予定日 - 1], r[COL.応募日 - 1], tz),
      doneDay: doneDayOf[n] || '', yesNo: yesNoOf[n] || null, hire: hireOf[n] || null,
      one: oneOf[assignKey_(n, id)] || null,
      lineName: lineOf[assignKey_(n, id)] || ''   // 面談カレンダーで入れたLINE名（2026-11-12）
    });
  });
  items.sort(function (a, b) {
    const ka = a.doneDay || a.面談日 || '', kb = b.doneDay || b.面談日 || '';
    return ka < kb ? 1 : ka > kb ? -1 : b.no - a.no;
  });
  return { items: items };
}

/* ============================================================
 *  全体の数字（2026-11-10 追加）：管理者と統括だけ。
 *   安嶋G・佐々木G・若木G…の各グループと全体の合計を、6項目で一度に見る。
 *   6項目＝CW応募数／LINE追加数／面談予約数（予約を入れた日。2026-11-10〜）／面談実施数（面談済みにした日）／
 *          LINE締結数（採用）／1ON1実施数（1ON1済みにした日）
 *   目標は各グループの面談担当者の目標スプシ。人ごとの数字（運用者の面談済数も）と、面談済みのクライアント名もつける。
 * ============================================================ */
const OVERVIEW_METRICS = [
  { label: 'CW応募数', key: '応募数' },
  { label: 'LINE追加数', key: 'LINE追加数' },
  { label: '面談予約数', key: 'アポ予定数（予約）' },
  { label: '面談実施数', key: 'アポ済数（面談完了）' },
  { label: 'LINE締結数', key: '採用数' },
  { label: '1ON1実施数', key: '1ON1済み数' }
];
/** 統括：全部見られて、管理者と同じく全員分を直せる（2026-11-11〜。前は見るだけ） */
function isBoss_(user) { return String((user && user.役割) || '').trim() === '統括'; }

/**
 * 2026-12-01：未対応リスト（今日の面談・今日の1ON1）と1ON1管理に、全グループ（安嶋・若木・佐々木）の分を一緒に出す人。
 * ユーザー指示「安嶋でログインしたら若木・佐々木の分も一緒に操作できるように」。管理者でもほかの人は今までどおり自分の分だけ。
 * 直せるかどうかは findOwnRow_（管理者・統括は全員の顧客を直せる）で決まる。
 */
const ALL_GROUP_VIEWERS = ['安嶋'];
function seesAllGroups_(user) {
  return isBoss_(user) || ALL_GROUP_VIEWERS.indexOf(String((user && user.表示担当者名) || '').trim()) >= 0;
}

/**
 * 2026-12-02：安嶋は、自分のグループの運用者（固定面談担当が安嶋の運用者＝早藤さん）のアカウントでも新規登録・編集できる。
 * 戻り値：[{ account, owner }]（owner＝そのアカウントの運用者の表示担当者名）。安嶋以外は空。
 * そのアカウントで登録した方の担当者（M列）は、そのアカウントの運用者になる（ユーザー決定）。
 */
function extraAccountsFor_(user) {
  const me = String((user && user.表示担当者名) || '').trim();
  if (ALL_GROUP_VIEWERS.indexOf(me) < 0) return [];
  // 2026-12-02：自分のグループ（早藤さん）に加えて、佐々木・若木グループの全員（面談担当本人と運用者）のアカウントも
  const groupKeys = {};
  kpiGroups_().forEach(function (g) { groupKeys[g.key] = true; });
  const nameOf = {}, groupOf = {};
  getMembers_().forEach(function (m) {
    if (!truthy_(m.有効)) return;
    const role = String(m.役割 || '').trim(), nm = String(m.表示担当者名 || '').trim(), uid = String(m.userId || '').trim();
    if (!nm || !uid || nm === me) return;
    let g = '';
    if (role === '運用者' && groupKeys[String(m.固定面談担当 || '').trim()]) g = String(m.固定面談担当).trim();
    else if (role === '採用者' && groupKeys[nm]) g = nm;
    if (!g) return;
    nameOf[uid] = nm; groupOf[uid] = g;
  });
  const mine = {};
  getAccounts_().forEach(function (a) { if (String(a.userId).trim() === user.userId && truthy_(a.有効)) mine[String(a.アカウント名 || '').trim()] = true; });
  const out = [], seen = {};
  getAccounts_().forEach(function (a) {
    const uid = String(a.userId || '').trim(), acc = String(a.アカウント名 || '').trim();
    if (!acc || !nameOf[uid] || !truthy_(a.有効) || mine[acc] || seen[acc]) return;
    seen[acc] = true;
    out.push({ account: acc, owner: nameOf[uid], group: groupOf[uid] });
  });
  // 自分のグループ（早藤さん）を先に、そのあとグループごと
  out.sort(function (a, b) {
    const ka = (a.group === me ? '0' : '1') + a.group + '|' + a.owner, kb = (b.group === me ? '0' : '1') + b.group + '|' + b.owner;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return out;
}
function extraOwnerMap_(user) {
  const map = {};
  extraAccountsFor_(user).forEach(function (x) { map[x.account] = x.owner; });
  return map;
}

/** 2026-11-17：グループの内訳の運用者の数＝その運用者の顧客の全部の数（個別と同じ＝スプシの担当者で数えた数）。
 *  他のグループの面談担当が引き取って面談した分は other に分けて返す（画面で「うち他G n」と出す） */
function operatorFullCounts_(all, groupKey, person) {
  const full = all.byPerson[person] || kpiBlankCounts_();
  const inG = (all.byGroupPerson[groupKey] || {})[person] || kpiBlankCounts_();
  const other = {};
  Object.keys(full).forEach(function (m) {
    const d = (full[m] || 0) - (inG[m] || 0);
    if (d > 0) other[m] = d;
  });
  return { counts: full, other: other };
}
function canSeeOverall_(user) {
  return String(user.権限 || '').trim() === 'admin' || String(user.役割 || '').trim() === '統括';
}
function getKpiOverview(token, opts) {
  const user = requireUser_(token);
  if (!canSeeOverall_(user)) throw new Error('全体の数字は、管理者と統括の方だけが見られます。');
  opts = opts || {};
  const months = monthsForRequest_(opts);
  const all = computeKpiCounts_(months, { collectDone: true });
  const keys = OVERVIEW_METRICS.map(function (m) { return m.key; }).concat(['かぶり数', '面談キャンセル数', '1ON1キャンセル数', '1ON1予約数', '面談予約数（今日まで）', '1ON1予約数（今日まで）', '面談日程変更数', '1ON1日程変更数']);   // かぶり数は応募数の下に小さく出す（2026-12-02）
  const pick = function (counts) {
    const o = {};
    keys.forEach(function (k) { o[k] = (counts && counts[k]) || 0; });
    return o;
  };
  const total = { counts: pick(null), targets: {}, targetsToDate: {} };
  const groups = kpiGroups_().map(function (g) {
    const counts = pick(all.byGroup[g.key]);
    keys.forEach(function (k) { total.counts[k] += counts[k]; });
    let targets = {}, targetsToDate = {};
    const sid = targetSheetIdByName_(g.key);
    if (sid) {
      const t = readKpiTargets_(sid, months, g.key);
      const td = kpiTargetsToDate_(readKpiTargetsByMonth_(sid, months, g.key), months);
      keys.forEach(function (k) {
        if (t[k] != null) { targets[k] = t[k]; total.targets[k] = (total.targets[k] || 0) + t[k]; }
        if (td[k] != null) { targetsToDate[k] = td[k]; total.targetsToDate[k] = (total.targetsToDate[k] || 0) + td[k]; }
      });
    }
    const per = all.byGroupPerson[g.key] || {};
    const names = (all.doneNames && all.doneNames[g.key]) || {};
    const cols = g.members.slice();
    Object.keys(per).forEach(function (p) { if (cols.indexOf(p) < 0) cols.push(p); });
    const people = cols.map(function (p) {
      const isIv = p === g.key;
      const isOp = !isIv && g.members.indexOf(p) >= 0;
      // 2026-11-17：このグループの運用者は、その運用者の顧客の全部の数（他のグループが引き取った分も含む＝スプシと同じ）
      const f = isOp ? operatorFullCounts_(all, g.key, p) : null;
      const c = pick(isOp ? f.counts : per[p]);
      const other = {};
      if (f) keys.forEach(function (k) { if (f.other[k]) other[k] = f.other[k]; });
      if (!isIv) { c['1ON1済み数'] = null; c['1ON1キャンセル数'] = null; c['1ON1予約数'] = null; c['1ON1予約数（今日まで）'] = null; c['1ON1日程変更数'] = null; }   // 1ON1は面談担当者の数字
      return { name: p, role: isIv ? '面談担当' : (isOp ? '運用者' : '他グループ'), counts: c, other: other, doneNames: names[p] || [] };
    });
    return { key: g.key, name: g.key + 'G', counts: counts, targets: targets, targetsToDate: targetsToDate, hasTarget: !!sid, people: people };
  });
  // 月次表示のときは、目標スプシの「KPI実績」タブへ各グループ・各運用者の数字を書き出す
  let actualsSync = null;
  if (opts.mode !== 'quarter') {
    try {
      const list = [];
      kpiGroups_().forEach(function (g) {
        list.push({ who: g.key, counts: all.byGroup[g.key] || kpiBlankCounts_() });
        g.members.forEach(function (p) {
          if (p === g.key) return;
          const c = Object.assign({}, all.byPerson[p] || kpiBlankCounts_());
          c['1ON1予約数'] = null; c['1ON1済み数'] = null;
          list.push({ who: p, counts: c });
        });
      });
      writeKpiActualsMany_(KPI_TARGET_SPREADSHEET_ID, months[0], list);
      actualsSync = { ok: true };
    } catch (e) {
      actualsSync = { ok: false, message: '目標スプシの「' + KPI_ACTUAL_SHEET_NAME + '」タブに書き込めませんでした。' };
    }
  }
  return { months: months, metrics: OVERVIEW_METRICS, groups: groups, total: total, actualsSync: actualsSync };
}

/* ============================================================
 *  メンバー管理（2026-11-04 追加・権限 admin の人だけ）
 *   メンバーの追加・名前や役割の変更・パスワード設定・運用者の固定面談担当と運用アカウントの登録。
 *   パスワードはハッシュにして保存する（元のパスワードはどこにも残らない）。
 * ============================================================ */
function requireAdmin_(token) {
  const user = requireUser_(token);
  if (String(user.権限 || '').trim() !== 'admin') throw new Error('管理者だけが使えます。');
  return user;
}

/** メンバーマスタの見出しの列番号（無い列は右端に足す） */
function memberCols_() {
  const sh = ss_().getSheetByName('メンバーマスタ');
  const headers = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(String);
  const cols = {};
  MGMT_SHEETS['メンバーマスタ'].forEach(function (h) {
    let c = headers.indexOf(h) + 1;
    if (c <= 0) { headers.push(h); c = headers.length; sh.getRange(1, c).setValue(h).setFontWeight('bold'); }
    cols[h] = c;
  });
  return { sh: sh, cols: cols };
}

function adminGetMembers(token) {
  requireAdmin_(token);
  const accounts = getAccounts_();
  const members = getMembers_().map(function (m) {
    const uid = String(m.userId || '').trim();
    return {
      row: m._row, userId: uid, 氏名: String(m.氏名 || ''), 表示担当者名: String(m.表示担当者名 || ''),
      役割: String(m.役割 || ''), チーム: String(m.チーム || ''), 権限: String(m.権限 || ''),
      有効: truthy_(m.有効), 固定面談担当: String(m.固定面談担当 || ''),
      パスワード設定済み: !!String(m.passwordHash || '').trim(),
      accounts: uid ? accounts.filter(function (a) { return String(a.userId).trim() === uid && truthy_(a.有効); })
        .map(function (a) { return String(a.アカウント名).trim(); }) : []
    };
  });
  // 候補：顧客リストの担当者列の名前と、マスタタブの運用者の名前
  let operators = [];
  try {
    const mt = ss_().getSheetByName('マスタ');
    if (mt && mt.getLastRow() >= 2) {
      operators = mt.getRange(2, 1, mt.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0] || '').trim(); })
        .filter(function (v) { return v && v !== '運用者'; });
    }
  } catch (e) {}
  return { members: members, interviewers: interviewerNames_(), operators: operators };
}

/**
 * メンバーを追加・更新する。m = { row(更新するとき), userId, 表示担当者名, 役割('採用者'|'運用者'), チーム, 権限, 有効,
 *   固定面談担当, password(追加時・変えるときだけ), accounts(運用者の運用アカウント名の配列) }
 */
function adminSaveMember(token, m) {
  const admin = requireAdmin_(token);
  m = m || {};
  const name = String(m.表示担当者名 || '').trim();
  const role = String(m.役割 || '').trim();
  const uid = String(m.userId || '').trim();
  if (!name) throw new Error('名前を入力してください。');
  if (['採用者', '運用者', '統括'].indexOf(role) < 0) throw new Error('役割は「面談担当」「運用者」「統括」から選んでください。');
  if (uid && !/^[A-Za-z0-9_.\-]{2,30}$/.test(uid)) throw new Error('ログインIDは半角英数字（2〜30文字）にしてください。');
  const pw = m.password == null ? '' : String(m.password);
  if (pw && pw.length < 4) throw new Error('パスワードは4文字以上にしてください。');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    const mc = memberCols_();
    const all = getMembers_();
    const row = m.row ? Number(m.row) : 0;
    if (uid && all.some(function (x) { return String(x.userId || '').trim() === uid && x._row !== row; })) {
      throw new Error('ログインID「' + uid + '」はすでに使われています。');
    }
    if (all.some(function (x) { return String(x.表示担当者名 || '').trim() === name && x._row !== row && truthy_(x.有効); })) {
      throw new Error('「' + name + '」はすでに登録されています。');
    }
    const target = row || (mc.sh.getLastRow() + 1);
    const prev = row ? all.filter(function (x) { return x._row === row; })[0] : null;
    if (row && !prev) throw new Error('メンバーが見つかりません。画面を再読み込みしてください。');
    if (prev && String(prev.userId || '').trim() === String(admin.userId) && (m.有効 === false || String(m.権限 || '').trim() !== 'admin')) {
      throw new Error('自分自身の管理者権限や有効はここでは外せません。');
    }
    const put = function (h, v) { mc.sh.getRange(target, mc.cols[h]).setValue(v); };
    put('userId', uid);
    put('氏名', String(m.氏名 || name));
    put('表示担当者名', name);
    put('役割', role);
    put('チーム', String(m.チーム || '').trim());
    put('権限', String(m.権限 || 'member').trim() === 'admin' ? 'admin' : 'member');
    put('有効', m.有効 !== false);
    put('固定面談担当', role === '運用者' ? String(m.固定面談担当 || '').trim() : '');
    if (pw) put('passwordHash', hash_(pw));

    // 運用者の運用アカウント（ユーザーアカウントマスタ）を、指定した一覧にそろえる
    if (uid && Array.isArray(m.accounts)) {
      const want = m.accounts.map(function (a) { return String(a || '').trim(); }).filter(function (a, i, arr) { return a && arr.indexOf(a) === i; });
      const aSh = ss_().getSheetByName('ユーザーアカウントマスタ');
      const have = getAccounts_().filter(function (a) { return String(a.userId).trim() === uid; });
      have.forEach(function (a) {
        const on = want.indexOf(String(a.アカウント名).trim()) >= 0;
        if (truthy_(a.有効) !== on) aSh.getRange(a._row, 3).setValue(on);
      });
      want.forEach(function (a) {
        if (!have.some(function (h) { return String(h.アカウント名).trim() === a; })) aSh.appendRow([uid, a, true]);
      });
    }
    // 名前を変えたら、固定面談担当として使われている名前も一緒に直す
    if (prev && String(prev.表示担当者名 || '').trim() && String(prev.表示担当者名).trim() !== name) {
      const old = String(prev.表示担当者名).trim();
      getMembers_().forEach(function (x) {
        if (String(x.固定面談担当 || '').trim() === old) mc.sh.getRange(x._row, mc.cols['固定面談担当']).setValue(name);
      });
    }
    invalidateSheet_('メンバーマスタ');
    invalidateSheet_('ユーザーアカウントマスタ');
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/** 顧客リストの担当者列にいて、まだメンバーにいない人を、面談担当（ログインID・パスワードなし）としてまとめて足す */
function adminAddMissingInterviewers(token) {
  requireAdmin_(token);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('現在ほかの処理が実行中です。数秒待ってからもう一度お試しください。');
  try {
    const mc = memberCols_();
    const have = getMembers_().filter(function (x) { return truthy_(x.有効); }).map(function (x) { return String(x.表示担当者名 || '').trim(); });
    const added = [];
    interviewerNames_().forEach(function (name) {
      if (have.indexOf(name) >= 0) return;
      const r = mc.sh.getLastRow() + 1;
      mc.sh.getRange(r, mc.cols['氏名']).setValue(name);
      mc.sh.getRange(r, mc.cols['表示担当者名']).setValue(name);
      mc.sh.getRange(r, mc.cols['役割']).setValue('採用者');
      mc.sh.getRange(r, mc.cols['権限']).setValue('member');
      mc.sh.getRange(r, mc.cols['有効']).setValue(true);
      added.push(name);
    });
    invalidateSheet_('メンバーマスタ');
    return { ok: true, added: added };
  } finally {
    lock.releaseLock();
  }
}

/** 採用者が自分の目標スプシIDを登録・変更する（未設定なら列ごと自動作成） */
function setMyTargetSheetId(token, spreadsheetId) {
  const user = requireUser_(token);
  if (user.役割 !== '採用者') throw new Error('採用者のみ設定できます。');
  // URLをそのまま貼っても、https://docs.google.com/spreadsheets/d/【ID】/edit の【ID】部分だけを取り出す
  const raw = String(spreadsheetId || '').trim();
  const urlHit = raw.match(/\/d\/([a-zA-Z0-9_-]+)/);
  const id = urlHit ? urlHit[1] : raw;
  if (id) {
    try { SpreadsheetApp.openById(id); } catch (e) {
      throw new Error('スプレッドシートを開けません。IDが正しいか、このシステムのGoogleアカウントに共有されているか（編集権限）を確認してください。');
    }
  }
  const mSh = ss_().getSheetByName('メンバーマスタ');
  const members = sheetObjects_('メンバーマスタ');
  const rec = members.find(function (m) { return String(m.userId).trim() === user.userId; });
  if (!rec) throw new Error('メンバー情報が見つかりません。');

  const headers = mSh.getRange(1, 1, 1, mSh.getLastColumn()).getValues()[0];
  let col = headers.indexOf('目標スプシID') + 1;
  if (col <= 0) {
    col = mSh.getLastColumn() + 1;
    mSh.getRange(1, col).setValue('目標スプシID');
  }
  mSh.getRange(rec._row, col).setValue(id);
  return { ok: true, id: id };
}


/* ============================================================
 *  本物の「🟡CW運用管理」への切り替え（2026-10-27・最初に1回だけエディタから実行）
 *   テスト用コピーから メンバーマスタ／ユーザーアカウントマスタ／ログイントークン を本物へコピーし
 *   （ログイン状態もそのまま使える）、システム実績・操作履歴は見出しだけの空のシートを作る
 *   （コピー側の記録はテスト用の顧客に付いたものなので移さない）。
 *   顧客リストの V〜X列（本物では空き列）に「重複／重複元NO／次工程」の見出しを入れる。
 *   すでに同じ名前のシートがあれば何もしない（2回実行しても大丈夫）。
 * ============================================================ */
function migrateToRealSheet() {
  const dst = ss_();
  if (dst.getId() === COPY_SPREADSHEET_ID) throw new Error('SPREADSHEET_ID がテスト用コピーのままです。');
  const src = SpreadsheetApp.openById(COPY_SPREADSHEET_ID);
  const log = [];
  ['メンバーマスタ', 'ユーザーアカウントマスタ', 'ログイントークン'].forEach(function (name) {
    if (dst.getSheetByName(name)) { log.push('すでにある：' + name); return; }
    const copied = src.getSheetByName(name).copyTo(dst);
    copied.setName(name);
    log.push('コピーした：' + name + '（' + Math.max(copied.getLastRow() - 1, 0) + '行）');
  });
  ['システム実績', '操作履歴'].forEach(function (name) {
    let sh = dst.getSheetByName(name);
    if (!sh) { sh = dst.insertSheet(name, dst.getNumSheets()); log.push('作った：' + name); }
    // 前回の実行が途中で止まって見出しが無いときも、ここで入れ直す
    if (sh.getLastRow() < 1) {
      const h = MGMT_SHEETS[name];
      sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
      sh.setFrozenRows(1);
      log.push('見出しを入れた：' + name);
    } else {
      log.push('見出しあり：' + name);
    }
  });
  const cust = dst.getSheetByName(CUSTOMER_SHEET);
  const head = cust.getRange(2, COL.重複, 1, 3);
  if (head.getValues()[0].join('') === '') {
    head.setValues([['重複', '重複元NO', '次工程']]);
    log.push('顧客リスト V〜X列の2行目に見出しを入れた');
  }
  const slots = findAppendSlots_(cust, 3, 0, {});
  log.push('次の新規登録の書き込み先：' + slots.map(function (x) { return '行' + x.row + '(NO' + x.no + ')'; }).join(', '));
  const msg = 'migrateToRealSheet 完了\n' + log.join('\n');
  Logger.log(msg);
  return msg;
}

/* ============================================================
 *  診断：新規登録がどこに入るか確認する
 * ============================================================ */
function peekCustomers() {
  const ss = ss_();
  const sh = ss.getSheetByName(CUSTOMER_SHEET);
  const out = [];
  out.push('スプレッドシート名: ' + ss.getName());
  out.push('スプレッドシートID : ' + ss.getId());
  out.push('シート名           : ' + (sh ? sh.getName() : '★見つかりません（CUSTOMER_SHEET の値を確認）'));
  if (!sh) { Logger.log(out.join('\n')); return out.join('\n'); }
  out.push('sh.getLastRow()         : ' + sh.getLastRow() + '（シート全体で何か値がある最後の行。参考情報）');
  const slots = findAppendSlots_(sh, 5, 0, {});
  out.push('次に書き込まれる行（先頭5件）: ' + slots.map(function (x) { return '行' + x.row + '(NO' + x.no + ')'; }).join(', '));
  const msg = out.join('\n');
  Logger.log(msg);
  return msg;
}

/* ============================================================
 *  診断：サーバー側だけで新規登録を1件試す（Webアプリを経由しない）
 * ============================================================ */
function testRegister() {
  const lg = login('ajima', '1234');
  if (!lg.ok) { Logger.log('login失敗: ' + JSON.stringify(lg)); return JSON.stringify(lg); }
  const res = registerCustomer(lg.token, {
    名前: 'サーバーテスト太郎',
    ID: 'srvtest_' + new Date().getTime(),
    案件名: OPT_PROJECT[0],
    媒体: 'CW',
    運用アカウント: 'gdcc',
    年齢: '30代',
    地域: '東京',
    LINE追加: false,
    備考: 'testRegister による書き込み'
  });
  Logger.log('registerCustomer 結果: ' + JSON.stringify(res));
  Logger.log(peekCustomers());
  return JSON.stringify(res);
}


/* ============================================================
 *  動作確認用（任意）：エディタから実行するとログインの流れを試せる
 * ============================================================ */
function _selftest() {
  const r = login('ajima', '1234');
  Logger.log(JSON.stringify(r));
  if (r.ok) {
    Logger.log(JSON.stringify(getBootstrap(r.token)));
    var cs = getCustomers(r.token, { mode: 'recent', limit: 50 });
    Logger.log('customers: 取得' + cs.rows.length + '件 / シート全' + cs.scanned + '行');
  }
}
