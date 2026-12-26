import type { LevelOption } from '../types';

// Googleスプレッドシートの「拡張機能 > Apps Script」に貼り付ける専用GASコード（合言葉認証付き）
export const GAS_SCRIPT_CODE = `// ============================================================================
// 卵・乳アレルゲン計算・記録ツール クラウド同期用 Google Apps Script (GAS)
// 【合言葉（アクセストークン）認証対応版】
// ============================================================================
// 【使い方】
// 1. Googleドライブの共有フォルダ内に新規「Googleスプレッドシート」を作成
// 2. メニュー「拡張機能」＞「Apps Script」を開く
// 3. このコードをすべて貼り付けて保存（Ctrl+S）
// 4. 左メニューの歯車「プロジェクトの設定」＞「スクリプト プロパティ」を開く
//    「スクリプト プロパティを追加」で以下を登録して保存
//    ・プロパティ: ACCESS_TOKEN
//    ・値: 家族だけが知る長めの合言葉（例: 16文字以上の英数字・記号）
// 5. 右上の「デプロイ」＞「新しいデプロイ」＞種類「ウェブアプリ」を選択
//    ・「次のユーザーとして実行」: 自分
//    ・「アクセスできるユーザー」: 全員
// 6. 発行された「ウェブアプリのURL (.../exec)」と手順4の「合言葉」を
//    アプリ右上の「設定」画面に入力して保存（端末内のみに保存されます）

function getConfiguredToken() {
  const token = PropertiesService.getScriptProperties().getProperty('ACCESS_TOKEN');
  return token ? String(token).trim() : '';
}

function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function verifyToken(inputToken) {
  const expected = getConfiguredToken();
  if (!expected) {
    return { ok: false, error: 'GAS側のスクリプト プロパティ「ACCESS_TOKEN」が未設定です' };
  }
  const actual = inputToken ? String(inputToken).trim() : '';
  if (!actual || !constantTimeEquals(actual, expected)) {
    return { ok: false, error: '認証エラー: 合言葉（アクセストークン）が一致しません' };
  }
  return { ok: true };
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let statusSheet = ss.getSheetByName('実績ステータス');
  if (!statusSheet) {
    statusSheet = ss.insertSheet('実績ステータス');
    statusSheet.appendRow(['商品名', 'メーカー', 'ステータス', 'メモ', '最終更新日時']);
    statusSheet.setFrozenRows(1);
  }

  let logSheet = ss.getSheetByName('食事記録ログ');
  if (!logSheet) {
    logSheet = ss.insertSheet('食事記録ログ');
    logSheet.appendRow(['日時', '摂取食品リスト', '卵合計(mg)', '乳合計(mg)', '体調ステータス', '症状タグ', 'メモ']);
    logSheet.setFrozenRows(1);
  }

  return { statusSheet, logSheet };
}

// アプリ起動時・更新時のデータ取得 (GET)
function doGet(e) {
  const token = e && e.parameter ? e.parameter.token : '';
  const auth = verifyToken(token);
  if (!auth.ok) {
    return jsonResponse(auth);
  }

  const { statusSheet, logSheet } = getOrCreateSheets();

  // 1. 実績ステータスの読み込み
  const statusRows = statusSheet.getDataRange().getValues();
  const statusMap = {};
  for (let i = 1; i < statusRows.length; i++) {
    const [name, maker, status, note, updatedAt] = statusRows[i];
    if (name) {
      statusMap[name] = { status: status || 'none', note: note || '', updatedAt: updatedAt || '' };
    }
  }

  // 2. 食事記録ログの読み込み（最新50件）
  const logRows = logSheet.getDataRange().getValues();
  const logs = [];
  for (let i = Math.max(1, logRows.length - 50); i < logRows.length; i++) {
    const [timestamp, items, totalEgg, totalMilk, conditionStatus, symptoms, memo] = logRows[i];
    if (timestamp) {
      logs.push({ timestamp, items, totalEgg, totalMilk, conditionStatus, symptoms, memo });
    }
  }
  logs.reverse(); // 新しい順

  return jsonResponse({ ok: true, statusMap, logs, serverTime: new Date().toISOString() });
}

// ステータス更新・食事記録の保存 (POST)
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(10000);

  try {
    const payload = JSON.parse(e.postData.contents);
    const auth = verifyToken(payload && payload.token);
    if (!auth.ok) {
      return jsonResponse(auth);
    }

    const { statusSheet, logSheet } = getOrCreateSheets();
    const nowStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');

    // 個別または一括の食品ステータス更新
    if (payload.action === 'updateStatus' || payload.action === 'bulkSyncStatus') {
      const itemsToUpdate = payload.items || [payload.item];
      const data = statusSheet.getDataRange().getValues();
      const rowIndexMap = {};
      for (let i = 1; i < data.length; i++) {
        rowIndexMap[data[i][0]] = i + 1;
      }

      itemsToUpdate.forEach(item => {
        if (!item || !item.name) return;
        const rowValues = [item.name, item.maker || '', item.status || 'none', item.note || '', nowStr];
        if (rowIndexMap[item.name]) {
          statusSheet.getRange(rowIndexMap[item.name], 1, 1, 5).setValues([rowValues]);
        } else {
          statusSheet.appendRow(rowValues);
        }
      });
    }

    // 食事記録ログの追加
    if (payload.action === 'addMealLog' && payload.log) {
      const l = payload.log;
      logSheet.appendRow([
        l.timestamp || nowStr,
        l.items || '',
        l.totalEgg ?? 0,
        l.totalMilk ?? 0,
        l.conditionStatus || '',
        l.symptoms || '',
        l.memo || ''
      ]);
    }

    return jsonResponse({ ok: true, updatedAt: nowStr });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}`;

export const LEVELS: LevelOption[] = [
  { id: 0, label: 'すべてのレベル (全表示)', min: 0, max: 999999 },
  { id: 1, label: 'レベル1 (0 〜 10mg)', min: 0, max: 10 },
  { id: 2, label: 'レベル2 (11 〜 100mg)', min: 11, max: 100 },
  { id: 3, label: 'レベル3 (101 〜 500mg)', min: 101, max: 500 },
  { id: 4, label: 'レベル4 (501mg以上)', min: 501, max: 999999 }
];

export const SYMPTOM_TAGS: string[] = [
  '口の周りの赤み',
  'じんましん・湿疹',
  'かゆみ',
  '咳・喘鳴',
  '鼻水・くしゃみ',
  '腹痛・下痢',
  '嘔吐',
  '機嫌が悪い'
];

export const TIMING_OPTIONS: string[] = ['食後すぐ', '15分後', '30分後', '1時間後', '2時間以降'];

export const STORAGE_KEY_RECORDS = 'allergen_tracker_custom_records_v2';
export const STORAGE_KEY_LOGS = 'allergen_tracker_meal_logs_v2';
export const STORAGE_KEY_GAS_URL = 'allergen_tracker_gas_url_v1';
export const STORAGE_KEY_GAS_TOKEN = 'allergen_tracker_gas_token_v1';
export const STORAGE_KEY_THRESHOLDS = 'allergen_tracker_thresholds_v1';
