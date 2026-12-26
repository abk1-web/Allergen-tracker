import { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Search, Plus, Minus, Trash2, Calendar, AlertTriangle,
  CheckCircle2, ShieldAlert, Sparkles, Edit3, Check, Copy,
  Stethoscope, Clock, RotateCcw, Cloud, CloudOff, RefreshCw,
  Settings, ClipboardList, HelpCircle, X, UploadCloud,
  ChevronDown, ChevronUp, Eye, EyeOff, KeyRound
} from 'lucide-react';
import { INITIAL_FOOD_DATABASE } from './data/foods';
import {
  GAS_SCRIPT_CODE,
  LEVELS,
  SYMPTOM_TAGS,
  TIMING_OPTIONS,
  STORAGE_KEY_RECORDS,
  STORAGE_KEY_LOGS,
  STORAGE_KEY_GAS_URL,
  STORAGE_KEY_GAS_TOKEN,
  STORAGE_KEY_THRESHOLDS
} from './data/constants';
import type {
  ActiveTab,
  AllergenType,
  CartItem,
  ConditionStatus,
  CustomFoodRecord,
  FoodItem,
  FoodStatus,
  MealLog,
  StatusFilter,
  SyncState,
  Thresholds
} from './types';

// ステータスの正規化 ('caution' -> 'symptom', 'trying' -> 'try')
const normalizeStatus = (raw?: string | null): FoodStatus => {
  if (!raw) return 'none';
  if (raw === 'caution' || raw === 'symptom') return 'symptom';
  if (raw === 'trying' || raw === 'try') return 'try';
  if (raw === 'cleared') return 'cleared';
  return 'none';
};

// クラウド（ISO形式等）のタイムスタンプを見やすい日本時間表記へ整形
const formatLogTimestamp = (raw?: string): string => {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleString('ja-JP', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    }
  }
  return raw;
};

export default function App() {
  // ナビゲーションタブ ('calc' | 'logs')
  const [activeTab, setActiveTab] = useState<ActiveTab>('calc');

  // クラウド設定モーダル開閉
  const [isCloudModalOpen, setIsCloudModalOpen] = useState(false);
  const [gasCodeCopied, setGasCodeCopied] = useState(false);

  // GAS Web App URL・合言葉（アクセストークン）ステート
  // ※ソースコード・ビルド成果物に機密情報を含めないため、初期値は空にして各端末のlocalStorageにのみ保存
  const [gasUrl, setGasUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_GAS_URL);
      return saved ? saved.trim() : '';
    } catch {
      return '';
    }
  });
  const [gasToken, setGasToken] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_GAS_TOKEN);
      return saved ? saved.trim() : '';
    } catch {
      return '';
    }
  });
  const [gasUrlInput, setGasUrlInput] = useState<string>(gasUrl);
  const [gasTokenInput, setGasTokenInput] = useState<string>(gasToken);
  const [showToken, setShowToken] = useState<boolean>(false);
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [syncMessage, setSyncMessage] = useState<string>('');

  // アラート閾値設定（デフォルト 500mg）
  const [thresholds, setThresholds] = useState<Thresholds>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_THRESHOLDS);
      return saved ? (JSON.parse(saved) as Thresholds) : { egg: 500, milk: 500 };
    } catch {
      return { egg: 500, milk: 500 };
    }
  });
  const [showThresholdEditor, setShowThresholdEditor] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_THRESHOLDS, JSON.stringify(thresholds));
    } catch {
      // ignore
    }
  }, [thresholds]);

  // ユーザーカスタム履歴（クリア実績・メモ）の読み込みと保存
  const [customRecords, setCustomRecords] = useState<Record<string, CustomFoodRecord>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_RECORDS);
      return saved ? (JSON.parse(saved) as Record<string, CustomFoodRecord>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(customRecords));
    } catch {
      // ignore
    }
  }, [customRecords]);

  // 食事記録ログ（ローカル＋クラウド同期用）
  const [mealLogs, setMealLogs] = useState<MealLog[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_LOGS);
      return saved ? (JSON.parse(saved) as MealLog[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(mealLogs));
    } catch {
      // ignore
    }
  }, [mealLogs]);

  // 初期データとカスタム履歴を統合した全112品目データベース
  const foodDatabase = useMemo<FoodItem[]>(() => {
    return INITIAL_FOOD_DATABASE.map(item => {
      const custom = customRecords[item.name];
      const status = normalizeStatus(custom?.status ?? item.defaultStatus ?? 'none');
      const note = custom?.note !== undefined ? custom.note : (item.defaultNote || '');
      return {
        ...item,
        status,
        note,
        updatedAt: custom?.updatedAt || ''
      };
    });
  }, [customRecords]);

  // ============================================================================
  // Googleスプレッドシート (GAS) リアルタイムクラウド通信関数（合言葉認証対応）
  // ============================================================================
  const fetchFromCloud = useCallback(
    async (targetUrl: string = gasUrl, targetToken: string = gasToken, silent = false) => {
      const cleanUrl = (targetUrl || '').trim();
      const cleanToken = (targetToken || '').trim();
      if (!cleanUrl) return;

      if (!cleanToken) {
        setSyncState('error');
        setSyncMessage('合言葉（アクセストークン）が未設定です。設定画面で入力してください。');
        return;
      }

      setSyncState('syncing');
      if (!silent) setSyncMessage('スプレッドシートから最新データを取得中...');

      try {
        const sep = cleanUrl.includes('?') ? '&' : '?';
        const res = await fetch(
          `${cleanUrl}${sep}action=load&token=${encodeURIComponent(cleanToken)}&t=${Date.now()}`,
          {
            method: 'GET',
            redirect: 'follow'
          }
        );
        const data = await res.json();

        if (data && data.ok) {
          if (data.statusMap && typeof data.statusMap === 'object') {
            setCustomRecords(prev => {
              const merged = { ...prev };
              Object.entries(
                data.statusMap as Record<string, { status?: string; note?: string; updatedAt?: string }>
              ).forEach(([name, info]) => {
                merged[name] = {
                  status: normalizeStatus(info.status),
                  note: info.note || '',
                  updatedAt: info.updatedAt || ''
                };
              });
              return merged;
            });
          }
          if (Array.isArray(data.logs)) {
            setMealLogs(data.logs as MealLog[]);
          }
          const timeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
          setLastSyncedAt(timeStr);
          setSyncState('synced');
          setSyncMessage(`同期完了 (${timeStr})`);
        } else {
          throw new Error(data?.error || 'データ形式エラー');
        }
      } catch (err) {
        setSyncState('error');
        const msg = err instanceof Error && err.message ? err.message : '';
        if (msg.includes('認証') || msg.includes('ACCESS_TOKEN') || msg.includes('合言葉')) {
          setSyncMessage(msg);
        } else {
          setSyncMessage('クラウド取得に失敗しました（URL・合言葉・公開権限「全員」をご確認ください）');
        }
      }
    },
    [gasUrl, gasToken]
  );

  // 初回マウント時にGAS URLと合言葉が両方設定されていれば自動同期
  useEffect(() => {
    if (gasUrl && gasToken) {
      fetchFromCloud(gasUrl, gasToken, true);
    } else if (gasUrl && !gasToken) {
      setSyncState('error');
      setSyncMessage('合言葉（アクセストークン）が未設定です。設定画面で入力してください。');
    }
  }, [gasUrl, gasToken, fetchFromCloud]);

  // GASへPOST送信（Content-Type: text/plain によりCORSプリフライトを回避＋トークン同梱）
  const postToCloud = useCallback(async (payload: Record<string, unknown>) => {
    const cleanUrl = (gasUrl || '').trim();
    const cleanToken = (gasToken || '').trim();
    if (!cleanUrl) return false;

    if (!cleanToken) {
      setSyncState('error');
      setSyncMessage('合言葉（アクセストークン）が未設定のため、端末内のみに保存しました');
      return false;
    }

    const body = JSON.stringify({ ...payload, token: cleanToken });
    setSyncState('syncing');

    try {
      const res = await fetch(cleanUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body
      });
      const data = await res.json();
      if (!data || !data.ok) {
        setSyncState('error');
        setSyncMessage(data?.error || 'クラウド保存に失敗しました（端末内には保存されています）');
        return false;
      }
      const timeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
      setLastSyncedAt(timeStr);
      setSyncState('synced');
      setSyncMessage(`クラウド保存完了 (${timeStr})`);
      return true;
    } catch {
      // 万が一CORSリダイレクト読み取りで例外が出た場合のみno-corsフォールバック
      try {
        await fetch(cleanUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: {
            'Content-Type': 'text/plain;charset=utf-8'
          },
          body
        });
        const timeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
        setLastSyncedAt(timeStr);
        setSyncState('synced');
        setSyncMessage(`クラウド送信リクエスト完了 (${timeStr})`);
        return true;
      } catch {
        setSyncState('error');
        setSyncMessage('クラウド送信に失敗しました（端末内には保存されています）');
        return false;
      }
    }
  }, [gasUrl, gasToken]);

  // 現在の全実績データをスプレッドシートへ一括送信（初期セットアップ用）
  const handleBulkPushToCloud = async () => {
    if (!gasUrl.trim()) return;
    const itemsToPush = foodDatabase
      .filter(f => f.status !== 'none' || f.note)
      .map(f => ({
        name: f.name,
        maker: f.maker,
        status: f.status,
        note: f.note
      }));

    setSyncMessage(`${itemsToPush.length}件の実績データをスプレッドシートへ送信中...`);
    await postToCloud({
      action: 'bulkSyncStatus',
      items: itemsToPush
    });
  };

  // ============================================================================
  // 検索・フィルタリング・選択ステート
  // ============================================================================
  const [targetAllergen, setTargetAllergen] = useState<AllergenType>('egg');
  const [selectedLevel, setSelectedLevel] = useState<number>(1);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [keyword, setKeyword] = useState<string>('');
  const [selectedFoodName, setSelectedFoodName] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);
  const [cart, setCart] = useState<CartItem[]>([]);

  // 実績メモ編集用ステート
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [noteInput, setNoteInput] = useState('');

  // 食後の体調・症状メモ用ステート
  const [conditionStatus, setConditionStatus] = useState<ConditionStatus>('clear');
  const [selectedSymptoms, setSelectedSymptoms] = useState<string[]>([]);
  const [symptomTiming, setSymptomTiming] = useState<string>('');
  const [conditionMemo, setConditionMemo] = useState<string>('');
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [bulkClearFeedback, setBulkClearFeedback] = useState(false);
  const [recordSavedFeedback, setRecordSavedFeedback] = useState(false);

  // STEP 3: 選択されたアレルゲン・レベル・実績タブ・キーワードに基づき「少ない順」にソート
  const filteredFoods = useMemo(() => {
    const level = LEVELS.find(l => l.id === selectedLevel) || LEVELS[0];
    const kw = keyword.trim().toLowerCase();

    return foodDatabase
      .filter(food => {
        const val = targetAllergen === 'egg' ? food.egg : food.milk;
        const matchesLevel = val >= level.min && val <= level.max;
        if (!matchesLevel) return false;

        if (statusFilter === 'cleared' && food.status !== 'cleared') return false;
        if (statusFilter === 'try' && food.status !== 'try') return false;
        if (statusFilter === 'symptom' && food.status !== 'symptom') return false;

        if (kw) {
          const matchName = food.name.toLowerCase().includes(kw);
          const matchMaker = food.maker.toLowerCase().includes(kw);
          if (!matchName && !matchMaker) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const valA = targetAllergen === 'egg' ? a.egg : a.milk;
        const valB = targetAllergen === 'egg' ? b.egg : b.milk;
        return valA - valB;
      });
  }, [foodDatabase, targetAllergen, selectedLevel, statusFilter, keyword]);

  // リスト更新時に一番上の安全な商品を自動選択
  useEffect(() => {
    if (filteredFoods.length > 0) {
      const stillExists = filteredFoods.some(f => f.name === selectedFoodName);
      if (!stillExists) {
        setSelectedFoodName(filteredFoods[0].name);
      }
    } else {
      setSelectedFoodName('');
    }
  }, [filteredFoods, selectedFoodName]);

  const selectedFood = useMemo(() => {
    return foodDatabase.find(f => f.name === selectedFoodName) || null;
  }, [foodDatabase, selectedFoodName]);

  // 選択中の商品が変わったらメモ編集欄を同期
  useEffect(() => {
    if (selectedFood) {
      setNoteInput(selectedFood.note || '');
      setIsEditingNote(false);
    }
  }, [selectedFood]);

  const getStatusPrefix = (status: FoodStatus) => {
    if (status === 'cleared') return '✅ ';
    if (status === 'symptom') return '⚠️ ';
    if (status === 'try') return '🔍 ';
    return '';
  };

  // 個別商品のステータス更新（ローカル即時反映 ＋ GoogleスプレッドシートへリアルタイムPOST）
  const handleUpdateFoodStatus = (foodName: string, newStatus: FoodStatus, newNote?: string) => {
    const targetItem = foodDatabase.find(f => f.name === foodName);
    const normalized = normalizeStatus(newStatus);
    const finalNote = newNote !== undefined ? newNote : (targetItem?.note ?? '');
    const nowStr = new Date().toLocaleString('ja-JP');

    setCustomRecords(prev => ({
      ...prev,
      [foodName]: {
        status: normalized,
        note: finalNote,
        updatedAt: nowStr
      }
    }));

    if (gasUrl.trim() && targetItem) {
      postToCloud({
        action: 'updateStatus',
        item: {
          name: foodName,
          maker: targetItem.maker,
          status: normalized,
          note: finalNote
        }
      });
    }
  };

  // カートに追加
  const handleAdd = () => {
    if (!selectedFood || quantity <= 0) return;
    setCart(prev => [...prev, { ...selectedFood, quantity, id: Date.now() + Math.random() }]);
    setQuantity(1);
  };

  const handleRemove = (id: number) => {
    setCart(prev => prev.filter(item => item.id !== id));
  };

  // カート内の全商品を「✅クリア済」に一括登録（ローカル＆クラウド同時更新）
  const handleMarkCartAsCleared = () => {
    if (cart.length === 0) return;
    const todayStr = `${new Date().getMonth() + 1}/${new Date().getDate()}`;
    const nowStr = new Date().toLocaleString('ja-JP');
    const updates = { ...customRecords };
    const cloudItems: Array<{ name: string; maker: string; status: FoodStatus; note: string }> = [];

    cart.forEach(item => {
      const noteText = `${todayStr}: ${item.quantity}個クリア実績あり`;
      updates[item.name] = {
        status: 'cleared',
        note: noteText,
        updatedAt: nowStr
      };
      cloudItems.push({
        name: item.name,
        maker: item.maker,
        status: 'cleared',
        note: noteText
      });
    });

    setCustomRecords(updates);
    if (gasUrl.trim()) {
      postToCloud({
        action: 'bulkSyncStatus',
        items: cloudItems
      });
    }
    setBulkClearFeedback(true);
    setTimeout(() => setBulkClearFeedback(false), 2500);
  };

  const toggleSymptomTag = (tag: string) => {
    setSelectedSymptoms(prev =>
      prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
    );
  };

  // 小数誤差を防ぐ合算ロジック
  const totalEgg = cart.reduce((sum, item) => sum + Math.round(item.egg * 1000) * item.quantity, 0) / 1000;
  const totalMilk = cart.reduce((sum, item) => sum + Math.round(item.milk * 1000) * item.quantity, 0) / 1000;

  const isWarningEgg = totalEgg > thresholds.egg;
  const isWarningMilk = totalMilk > thresholds.milk;

  // カレンダー・クラウド保存・テキスト出力用のフォーマット生成
  const buildRecordSummary = () => {
    const conditionLabelMap: Record<ConditionStatus, string> = {
      clear: '😊 症状なし（クリア）',
      watch: '👀 少し気になる（様子見）',
      symptom: '🚨 症状あり（要注意）'
    };
    const shortTitleMap: Record<ConditionStatus, string> = {
      clear: '【😊症状なし】',
      watch: '【👀様子見】',
      symptom: '【🚨症状あり】'
    };

    const title = `📝 食事アレルゲン記録 ${shortTitleMap[conditionStatus]}`;
    const itemsListRaw = cart.map(item => {
      const prefix = getStatusPrefix(item.status);
      return `・${prefix}${item.name}（${item.maker}） × ${item.quantity}個`;
    });

    const symptomText = selectedSymptoms.length > 0 ? selectedSymptoms.join('、') : 'なし';
    const timingText = symptomTiming ? `（${symptomTiming}）` : '';
    const memoText = conditionMemo.trim() ? conditionMemo.trim() : '特になし';

    const lines = [
      '【摂取した食品】',
      ...itemsListRaw,
      '',
      '【アレルゲン合計量】',
      `🥚 卵: ${totalEgg} mg`,
      `🥛 乳: ${totalMilk} mg`,
      '',
      '【食後の体調・症状メモ】',
      `状態: ${conditionLabelMap[conditionStatus]}`,
      `症状タグ: ${symptomText}${timingText}`,
      `メモ: ${memoText}`
    ];

    const logEntry: MealLog = {
      timestamp: new Date().toLocaleString('ja-JP'),
      items: cart.map(i => `${i.name}(${i.maker})×${i.quantity}個`).join(' / '),
      totalEgg,
      totalMilk,
      conditionStatus: conditionLabelMap[conditionStatus],
      symptoms: `${symptomText}${timingText}`,
      memo: memoText
    };

    return {
      title,
      plainText: lines.join('\n'),
      icsText: lines.join('\\n'),
      logEntry
    };
  };

  const formatDateForICS = (date: Date) => {
    return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  };

  // スプレッドシートへのログ保存 ＋ カレンダー記録
  const handleSaveAndCalendarExport = () => {
    if (cart.length === 0) return;

    const { title, plainText, icsText, logEntry } = buildRecordSummary();

    // 1. ローカル履歴＆Googleスプレッドシート（食事記録ログ）へ保存
    setMealLogs(prev => [logEntry, ...prev.slice(0, 49)]);
    if (gasUrl.trim()) {
      postToCloud({
        action: 'addMealLog',
        log: logEntry
      });
    }
    setRecordSavedFeedback(true);
    setTimeout(() => setRecordSavedFeedback(false), 3000);

    // 2. カレンダー出力（スマホは.icsファイル、PCはGoogleカレンダーWeb版）
    const isMobile = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(navigator.userAgent);

    if (isMobile) {
      const now = new Date();
      const oneHourLater = new Date(now.getTime() + 60 * 60 * 1000);

      const icsContent = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//AllergenTracker//JP',
        'BEGIN:VEVENT',
        `SUMMARY:${title}`,
        `DESCRIPTION:${icsText}`,
        `DTSTART:${formatDateForICS(now)}`,
        `DTEND:${formatDateForICS(oneHourLater)}`,
        'END:VEVENT',
        'END:VCALENDAR'
      ].join('\n');

      const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'allergen_record.ics';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } else {
      const webUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&details=${encodeURIComponent(plainText)}`;
      window.open(webUrl, '_blank');
    }
  };

  const handleCopyText = () => {
    if (cart.length === 0) return;
    const { title, plainText } = buildRecordSummary();
    navigator.clipboard.writeText(`${title}\n\n${plainText}`);
    setCopiedFeedback(true);
    setTimeout(() => setCopiedFeedback(false), 2000);
  };

  const openCloudModal = () => {
    setGasUrlInput(gasUrl);
    setGasTokenInput(gasToken);
    setShowToken(false);
    setIsCloudModalOpen(true);
  };

  const handleSaveGasSettings = () => {
    const cleanUrl = gasUrlInput.trim();
    const cleanToken = gasTokenInput.trim();
    setGasUrl(cleanUrl);
    setGasToken(cleanToken);
    try {
      localStorage.setItem(STORAGE_KEY_GAS_URL, cleanUrl);
      localStorage.setItem(STORAGE_KEY_GAS_TOKEN, cleanToken);
    } catch {
      // ignore
    }
    if (cleanUrl && cleanToken) {
      fetchFromCloud(cleanUrl, cleanToken, false);
    } else if (cleanUrl && !cleanToken) {
      setSyncState('error');
      setSyncMessage('合言葉（アクセストークン）を入力してください');
    } else {
      setSyncState('idle');
      setLastSyncedAt('');
      setSyncMessage('クラウド連携を解除しました（端末内保存のみ）');
    }
  };

  const handleDisconnectCloud = () => {
    setGasUrlInput('');
    setGasTokenInput('');
    setGasUrl('');
    setGasToken('');
    setShowToken(false);
    setLastSyncedAt('');
    try {
      localStorage.removeItem(STORAGE_KEY_GAS_URL);
      localStorage.removeItem(STORAGE_KEY_GAS_TOKEN);
    } catch {
      // ignore
    }
    setSyncState('idle');
    setSyncMessage('クラウド連携を解除しました（端末内保存のみ）');
  };

  const handleCopyGasCode = () => {
    navigator.clipboard.writeText(GAS_SCRIPT_CODE);
    setGasCodeCopied(true);
    setTimeout(() => setGasCodeCopied(false), 2500);
  };

  // 各ステータスの件数集計
  const statusCounts = useMemo(() => {
    return {
      all: foodDatabase.length,
      cleared: foodDatabase.filter(f => f.status === 'cleared').length,
      try: foodDatabase.filter(f => f.status === 'try').length,
      symptom: foodDatabase.filter(f => f.status === 'symptom').length
    };
  }, [foodDatabase]);

  return (
    <div className="min-h-screen bg-slate-50 font-sans pb-52">
      <div className="max-w-md mx-auto p-3.5 space-y-4">

        {/* Header with Cloud Sync Status & Setup Button */}
        <div className="bg-emerald-600 text-white p-4 rounded-2xl shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-[15px] min-[400px]:text-base font-bold flex items-center gap-1.5 whitespace-nowrap">
                <Search size={18} className="shrink-0" />
                卵・乳アレルゲン計算・記録
              </h1>
              <p className="text-emerald-100 text-[11px] mt-0.5 whitespace-nowrap">
                全112品目・スプレッドシート家族共有対応
              </p>
            </div>
            <button
              onClick={openCloudModal}
              className="shrink-0 whitespace-nowrap bg-white/15 hover:bg-white/25 text-white text-xs font-bold px-2.5 py-2 rounded-xl flex items-center gap-1 border border-white/25 transition-colors shadow-sm"
              aria-label="クラウド連携・設定"
            >
              <Settings size={14} className="shrink-0" />
              設定
            </button>
          </div>

          {/* クラウド同期ステータスバー */}
          <div className="flex items-center justify-between bg-emerald-700/70 px-3 py-2 rounded-xl text-xs">
            <div className="flex items-center gap-1.5 truncate">
              {gasUrl ? (
                syncState === 'syncing' ? (
                  <>
                    <RefreshCw size={14} className="animate-spin text-emerald-200 shrink-0" />
                    <span className="font-bold text-emerald-100 truncate">クラウド同期中...</span>
                  </>
                ) : syncState === 'error' ? (
                  <>
                    <AlertTriangle size={14} className="text-amber-300 shrink-0" />
                    <span className="font-bold text-amber-200 truncate">
                      {!gasToken ? '合言葉が未設定です' : '同期エラー（設定を確認）'}
                    </span>
                  </>
                ) : (
                  <>
                    <Cloud size={14} className="text-emerald-300 shrink-0" />
                    <span className="font-bold text-white truncate">
                      クラウド同期中 {lastSyncedAt && `(${lastSyncedAt})`}
                    </span>
                  </>
                )
              ) : (
                <>
                  <CloudOff size={14} className="text-amber-200 shrink-0" />
                  <span className="font-medium text-amber-100 truncate">
                    端末内保存のみ (未連携)
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-2">
              {gasUrl ? (
                <button
                  onClick={() => fetchFromCloud(gasUrl, gasToken, false)}
                  className="bg-emerald-500 hover:bg-emerald-400 text-white font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 whitespace-nowrap transition-colors"
                  title="スプレッドシートから最新データを取得"
                >
                  <RefreshCw size={12} className={`shrink-0 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
                  最新取得
                </button>
              ) : (
                <button
                  onClick={openCloudModal}
                  className="bg-amber-400 hover:bg-amber-300 text-slate-900 font-bold px-2.5 py-1 rounded-lg whitespace-nowrap transition-colors"
                >
                  連携する
                </button>
              )}
            </div>
          </div>

          {/* メインタブ切り替え（計算・検索 ／ クラウド食事履歴） */}
          <div className="grid grid-cols-2 gap-1.5 bg-emerald-800/50 p-1 rounded-xl text-xs font-bold">
            <button
              onClick={() => setActiveTab('calc')}
              className={`py-2 px-1 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                activeTab === 'calc' ? 'bg-white text-emerald-800 shadow-sm' : 'text-emerald-100 hover:text-white'
              }`}
            >
              <Search size={14} className="shrink-0" />
              食品検索・計算
            </button>
            <button
              onClick={() => setActiveTab('logs')}
              className={`py-2 px-1 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${
                activeTab === 'logs' ? 'bg-white text-emerald-800 shadow-sm' : 'text-emerald-100 hover:text-white'
              }`}
            >
              <ClipboardList size={14} className="shrink-0" />
              食事履歴 ({mealLogs.length})
            </button>
          </div>
        </div>

        {/* =====================================================================
            TAB 2: 食事履歴ビュー (家族共有ログ)
           ===================================================================== */}
        {activeTab === 'logs' && (
          <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h2 className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                  <ClipboardList size={18} className="text-emerald-600 shrink-0" />
                  家族共有・食事アレルゲン履歴
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  記録した食事と食後の体調メモが時系列で表示されます
                </p>
              </div>
              {gasUrl && (
                <button
                  onClick={() => fetchFromCloud(gasUrl, gasToken, false)}
                  className="shrink-0 whitespace-nowrap text-xs bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 border border-emerald-200"
                >
                  <RefreshCw size={13} className={`shrink-0 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
                  同期
                </button>
              )}
            </div>

            {mealLogs.length === 0 ? (
              <div className="text-center py-10 text-slate-400 space-y-2">
                <ClipboardList size={32} className="mx-auto opacity-40" />
                <p className="text-sm font-bold">まだ食事記録がありません</p>
                <p className="text-xs">「食品検索・計算」タブから食品を追加して記録すると、ここに履歴が保存されます。</p>
              </div>
            ) : (
              <div className="space-y-3">
                {mealLogs.map((log, idx) => {
                  const isSymptom = String(log.conditionStatus).includes('症状あり');
                  const isWatch = String(log.conditionStatus).includes('気になる') || String(log.conditionStatus).includes('様子見');
                  return (
                    <div
                      key={idx}
                      className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                        isSymptom
                          ? 'bg-red-50/60 border-red-200'
                          : isWatch
                          ? 'bg-amber-50/60 border-amber-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-500 whitespace-nowrap">{formatLogTimestamp(log.timestamp)}</span>
                        <span
                          className={`font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                            isSymptom
                              ? 'bg-red-100 text-red-800'
                              : isWatch
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {log.conditionStatus || '😊 症状なし'}
                        </span>
                      </div>
                      <p className="font-bold text-slate-800 text-sm leading-snug">
                        {log.items}
                      </p>
                      <div className="flex items-center gap-3 font-bold">
                        <span className="text-yellow-800 bg-yellow-100 px-2 py-0.5 rounded">
                          🥚 卵合計: {log.totalEgg} mg
                        </span>
                        <span className="text-blue-800 bg-blue-100 px-2 py-0.5 rounded">
                          🥛 乳合計: {log.totalMilk} mg
                        </span>
                      </div>
                      {(log.symptoms && log.symptoms !== 'なし') && (
                        <p className="text-red-700 font-bold">
                          🩺 症状: {log.symptoms}
                        </p>
                      )}
                      {log.memo && log.memo !== '特になし' && (
                        <p className="text-slate-600 bg-white/80 p-2 rounded border border-slate-200/70">
                          💬 {log.memo}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 1: 食品検索・計算メインビュー
           ===================================================================== */}
        {activeTab === 'calc' && (
          <>
            {/* Search & 3-Step Selection Card */}
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-4">

              {/* STEP 1 */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  STEP 1: 基準アレルゲンを選ぶ
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    onClick={() => setTargetAllergen('egg')}
                    className={`py-2.5 rounded-xl font-bold border-2 transition-colors text-sm ${
                      targetAllergen === 'egg'
                        ? 'border-yellow-400 bg-yellow-50 text-yellow-800 shadow-sm'
                        : 'border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100'
                    }`}
                  >
                    🥚 卵で探す
                  </button>
                  <button
                    onClick={() => setTargetAllergen('milk')}
                    className={`py-2.5 rounded-xl font-bold border-2 transition-colors text-sm ${
                      targetAllergen === 'milk'
                        ? 'border-blue-400 bg-blue-50 text-blue-800 shadow-sm'
                        : 'border-slate-100 bg-slate-50 text-slate-400 hover:bg-slate-100'
                    }`}
                  >
                    🥛 乳で探す
                  </button>
                </div>
              </div>

              {/* STEP 2 */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  STEP 2: 含有レベルを選ぶ
                </label>
                <select
                  value={selectedLevel}
                  onChange={(e) => setSelectedLevel(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-700 p-2.5 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 outline-none"
                >
                  {LEVELS.map(l => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </div>

              {/* STEP 3 + Status Tabs + Keyword Search */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-700">
                    STEP 3: 品名を選ぶ（含有量が少ない順）
                  </label>
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                    {filteredFoods.length}件該当
                  </span>
                </div>

                {/* 実績ステータス絞り込みタブ (4区分) */}
                <div className="grid grid-cols-4 gap-1 bg-slate-100 p-1 rounded-xl text-[11px] font-bold">
                  <button
                    onClick={() => setStatusFilter('all')}
                    className={`py-1.5 rounded-lg transition-colors ${
                      statusFilter === 'all' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    すべて({statusCounts.all})
                  </button>
                  <button
                    onClick={() => setStatusFilter('cleared')}
                    className={`py-1.5 rounded-lg transition-colors ${
                      statusFilter === 'cleared' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    ✅クリア({statusCounts.cleared})
                  </button>
                  <button
                    onClick={() => setStatusFilter('try')}
                    className={`py-1.5 rounded-lg transition-colors ${
                      statusFilter === 'try' ? 'bg-white text-amber-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    🔍試す({statusCounts.try})
                  </button>
                  <button
                    onClick={() => setStatusFilter('symptom')}
                    className={`py-1.5 rounded-lg transition-colors ${
                      statusFilter === 'symptom' ? 'bg-white text-red-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    ⚠️症状({statusCounts.symptom})
                  </button>
                </div>

                {/* キーワード検索窓 */}
                <div className="relative">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="商品名やメーカー名で検索"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-8 py-2 text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  {keyword && (
                    <button
                      onClick={() => setKeyword('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* 商品プルダウン */}
                <select
                  value={selectedFoodName}
                  onChange={(e) => setSelectedFoodName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 text-slate-800 p-3 rounded-xl text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none disabled:opacity-50"
                  disabled={filteredFoods.length === 0}
                >
                  {filteredFoods.length === 0 ? (
                    <option>条件に合う食品がありません</option>
                  ) : (
                    filteredFoods.map(f => (
                      <option key={f.name} value={f.name}>
                        {getStatusPrefix(f.status)}{f.name} 【{f.maker}】 ({targetAllergen === 'egg' ? `卵 ${f.egg}mg` : `乳 ${f.milk}mg`})
                      </option>
                    ))
                  )}
                </select>

                {/* 選択中の商品情報＆過去実績バッジ編集カード */}
                {selectedFood && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                      <span className="text-xs font-bold bg-slate-200 text-slate-700 px-2.5 py-1 rounded-md">
                        🏢 メーカー: {selectedFood.maker}
                      </span>
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <span className="text-yellow-800 bg-yellow-100 px-2 py-0.5 rounded">
                          🥚 卵: {selectedFood.egg}mg
                        </span>
                        <span className="text-blue-800 bg-blue-100 px-2 py-0.5 rounded">
                          🥛 乳: {selectedFood.milk}mg
                        </span>
                      </div>
                    </div>

                    {/* 現在のステータスバッジ表示 */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {selectedFood.status === 'cleared' && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-full border border-emerald-300">
                            <CheckCircle2 size={14} /> ✅ クリア済
                          </span>
                        )}
                        {selectedFood.status === 'symptom' && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold bg-red-100 text-red-800 px-2.5 py-1 rounded-full border border-red-300">
                            <ShieldAlert size={14} /> ⚠️ 症状あり（要注意）
                          </span>
                        )}
                        {selectedFood.status === 'try' && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold bg-amber-100 text-amber-800 px-2.5 py-1 rounded-full border border-amber-300">
                            <Sparkles size={14} /> 🔍 試したい
                          </span>
                        )}
                        {selectedFood.status === 'none' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium bg-slate-200/70 text-slate-600 px-2.5 py-1 rounded-full">
                            未設定（履歴なし）
                          </span>
                        )}
                      </div>

                      <button
                        onClick={() => setIsEditingNote(!isEditingNote)}
                        className="text-xs text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1 underline"
                      >
                        <Edit3 size={12} />
                        {isEditingNote ? '閉じる' : '実績・メモを編集'}
                      </button>
                    </div>

                    {/* ワンタップ実績ステータス切り替えボタン */}
                    <div className="grid grid-cols-4 gap-1.5 text-[11px] font-bold pt-0.5">
                      <button
                        onClick={() => handleUpdateFoodStatus(selectedFood.name, 'cleared', noteInput)}
                        className={`py-1.5 rounded-lg border transition-colors ${
                          selectedFood.status === 'cleared'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                        }`}
                      >
                        ✅ クリア済
                      </button>
                      <button
                        onClick={() => handleUpdateFoodStatus(selectedFood.name, 'try', noteInput)}
                        className={`py-1.5 rounded-lg border transition-colors ${
                          selectedFood.status === 'try'
                            ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-amber-50'
                        }`}
                      >
                        🔍 試したい
                      </button>
                      <button
                        onClick={() => handleUpdateFoodStatus(selectedFood.name, 'symptom', noteInput)}
                        className={`py-1.5 rounded-lg border transition-colors ${
                          selectedFood.status === 'symptom'
                            ? 'bg-red-600 text-white border-red-600 shadow-sm'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-red-50'
                        }`}
                      >
                        ⚠️ 症状あり
                      </button>
                      <button
                        onClick={() => handleUpdateFoodStatus(selectedFood.name, 'none', '')}
                        className={`py-1.5 rounded-lg border transition-colors ${
                          selectedFood.status === 'none'
                            ? 'bg-slate-600 text-white border-slate-600'
                            : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        未設定
                      </button>
                    </div>

                    {/* 過去履歴メモの表示 */}
                    {selectedFood.note && !isEditingNote && (
                      <div
                        className={`text-xs p-2.5 rounded-lg font-medium ${
                          selectedFood.status === 'symptom'
                            ? 'bg-red-50 text-red-700 border border-red-200'
                            : selectedFood.status === 'cleared'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        📌 {selectedFood.note}
                      </div>
                    )}

                    {/* メモ編集パネル */}
                    {isEditingNote && (
                      <div className="pt-2 border-t border-slate-200 space-y-2">
                        <label className="block text-xs font-bold text-slate-600">
                          実績メモ（保存するとスプレッドシートにも即時同期されます）：
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={noteInput}
                            onChange={(e) => setNoteInput(e.target.value)}
                            placeholder="例：0.5個クリア、3本で咳が出た 等"
                            className="flex-1 text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-500"
                          />
                          <button
                            onClick={() => {
                              handleUpdateFoodStatus(selectedFood.name, selectedFood.status, noteInput);
                              setIsEditingNote(false);
                            }}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-2 rounded-lg flex items-center gap-1 shrink-0"
                          >
                            <Check size={14} /> 保存
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 個数選択（小数プリセット 0.1 / 0.25 / 0.5 / 1 / 2 / 3 対応） */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <label className="text-xs font-bold text-slate-700">
                    食べる個数（少量プリセット対応）
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {[0.1, 0.25, 0.5, 1, 2, 3].map(preset => (
                      <button
                        key={preset}
                        onClick={() => setQuantity(preset)}
                        className={`text-xs px-2 py-0.5 rounded-md font-bold border transition-colors ${
                          quantity === preset
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center bg-slate-50 border border-slate-200 rounded-xl">
                    <button
                      onClick={() => setQuantity(Math.max(0.1, Math.round((quantity - 0.5) * 100) / 100))}
                      className="p-3 text-slate-500 hover:text-emerald-600 transition-colors"
                    >
                      <Minus size={18} />
                    </button>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(0.1, Number(e.target.value) || 0.5))}
                      className="w-16 text-center bg-transparent font-bold text-base outline-none"
                    />
                    <button
                      onClick={() => setQuantity(Math.round((quantity + 0.5) * 100) / 100)}
                      className="p-3 text-slate-500 hover:text-emerald-600 transition-colors"
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                  <button
                    onClick={handleAdd}
                    disabled={!selectedFoodName}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 px-3 rounded-xl flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors shadow-sm text-sm"
                  >
                    <Plus size={18} />
                    リストに追加
                  </button>
                </div>
              </div>
            </div>

            {/* 摂取リスト */}
            {cart.length > 0 && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="bg-slate-100 p-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-bold text-slate-700 text-xs">
                    🍽️ 今回の摂取リスト ({cart.length}品)
                  </span>
                  <button
                    onClick={() => setCart([])}
                    className="text-xs text-slate-500 hover:text-red-500 flex items-center gap-1 font-bold"
                  >
                    <RotateCcw size={12} /> リストを空にする
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {cart.map((item) => {
                    const itemTotalEgg = Math.round(item.egg * item.quantity * 1000) / 1000;
                    const itemTotalMilk = Math.round(item.milk * item.quantity * 1000) / 1000;
                    return (
                      <div key={item.id} className="p-3.5 flex items-center justify-between">
                        <div className="flex-1 pr-2 min-w-0">
                          <p className="font-bold text-slate-800 text-sm leading-snug">
                            {getStatusPrefix(item.status)}{item.name}
                            <span className="text-xs font-normal text-slate-500 ml-1">（{item.maker}）</span>
                            <span className="text-emerald-700 ml-1 whitespace-nowrap">× {item.quantity}個</span>
                          </p>
                          <p className="text-xs text-slate-500 mt-1">
                            🥚 {itemTotalEgg}mg / 🥛 {itemTotalMilk}mg
                          </p>
                        </div>
                        <button
                          onClick={() => handleRemove(item.id)}
                          className="p-2 text-red-400 hover:text-red-600 bg-red-50 rounded-full transition-colors shrink-0"
                          aria-label="削除"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 食後の体調・症状メモ (Post-Meal Condition & Symptom Logger) */}
            {cart.length > 0 && (
              <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 space-y-4">
                <div className="flex items-center gap-1.5 border-b border-slate-100 pb-2.5">
                  <Stethoscope size={17} className="text-emerald-600 shrink-0" />
                  <h2 className="font-bold text-slate-800 text-[13px] min-[400px]:text-sm whitespace-nowrap">
                    食後の体調・症状メモ
                  </h2>
                  <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap ml-auto">
                    クラウド＆カレンダー用
                  </span>
                </div>

                {/* 体調ステータス 3択 */}
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-2">
                    1. 食後の様子を選んでください
                  </label>
                  <div className="grid grid-cols-3 gap-2 text-xs font-bold">
                    <button
                      onClick={() => {
                        setConditionStatus('clear');
                        setSelectedSymptoms([]);
                      }}
                      className={`py-2.5 px-1 rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 transition-all whitespace-nowrap ${
                        conditionStatus === 'clear'
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                          : 'border-slate-100 bg-slate-50 text-slate-500'
                      }`}
                    >
                      <span className="text-base">😊</span>
                      <span>症状なし</span>
                      <span className="text-[10px] font-medium opacity-75">クリア</span>
                    </button>
                    <button
                      onClick={() => setConditionStatus('watch')}
                      className={`py-2.5 px-1 rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 transition-all whitespace-nowrap ${
                        conditionStatus === 'watch'
                          ? 'border-amber-400 bg-amber-50 text-amber-800'
                          : 'border-slate-100 bg-slate-50 text-slate-500'
                      }`}
                    >
                      <span className="text-base">👀</span>
                      <span>少し気になる</span>
                      <span className="text-[10px] font-medium opacity-75">様子見</span>
                    </button>
                    <button
                      onClick={() => setConditionStatus('symptom')}
                      className={`py-2.5 px-1 rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 transition-all whitespace-nowrap ${
                        conditionStatus === 'symptom'
                          ? 'border-red-500 bg-red-50 text-red-800'
                          : 'border-slate-100 bg-slate-50 text-slate-500'
                      }`}
                    >
                      <span className="text-base">🚨</span>
                      <span>症状あり</span>
                      <span className="text-[10px] font-medium opacity-75">要注意</span>
                    </button>
                  </div>
                </div>

                {/* 症状なし選択時：ワンタップでカート内全商品を「✅クリア済」に更新 */}
                {conditionStatus === 'clear' && (
                  <div className="bg-emerald-50/90 border border-emerald-200 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="text-xs text-emerald-900">
                      <p className="font-bold">今回も問題なく食べられましたか？</p>
                      <p className="text-emerald-700 mt-0.5">
                        リスト内の食品をまとめて「✅クリア済」としてクラウド＆端末に保存できます
                      </p>
                    </div>
                    <button
                      onClick={handleMarkCartAsCleared}
                      className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-2 rounded-lg shadow-sm transition-colors flex items-center gap-1"
                    >
                      <CheckCircle2 size={14} />
                      {bulkClearFeedback ? '保存しました！' : '一括クリア登録'}
                    </button>
                  </div>
                )}

                {/* 症状タグ（複数選択可）＋ 発現タイミング */}
                {conditionStatus !== 'clear' && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-2">
                        2. 気になる症状タグ（タップで複数選択）
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {SYMPTOM_TAGS.map(tag => {
                          const active = selectedSymptoms.includes(tag);
                          return (
                            <button
                              key={tag}
                              onClick={() => toggleSymptomTag(tag)}
                              className={`text-xs px-2.5 py-1.5 rounded-full font-bold border transition-colors ${
                                active
                                  ? 'bg-red-600 text-white border-red-600'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {active ? `✓ ${tag}` : `+ ${tag}`}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1.5 flex items-center gap-1">
                        <Clock size={13} /> 食後どのくらいで出ましたか？
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {TIMING_OPTIONS.map(time => (
                          <button
                            key={time}
                            onClick={() => setSymptomTiming(symptomTiming === time ? '' : time)}
                            className={`text-xs px-2.5 py-1 rounded-md font-bold border transition-colors ${
                              symptomTiming === time
                                ? 'bg-amber-500 text-white border-amber-500'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                            }`}
                          >
                            {time}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 自由記述メモ */}
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1.5">
                    ひとことメモ（様子、服薬の有無など）
                  </label>
                  <input
                    type="text"
                    value={conditionMemo}
                    onChange={(e) => setConditionMemo(e.target.value)}
                    placeholder="例: 30分後も変化なし機嫌よし / 咳が1時間続いた 等"
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* =====================================================================
          Sticky Bottom Bar (合計量表示・閾値カスタマイズ・クラウド＆カレンダー保存)
         ===================================================================== */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 shadow-[0_-10px_15px_-3px_rgba(0,0,0,0.06)] p-3 safe-area-bottom z-20">
        <div className="max-w-md mx-auto space-y-2">

          {/* 警告閾値ミニ設定トグル */}
          {showThresholdEditor && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-600">🚨 警告上限(mg):</span>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1 font-bold text-yellow-800">
                  🥚卵
                  <input
                    type="number"
                    value={thresholds.egg}
                    onChange={(e) => setThresholds(p => ({ ...p, egg: Math.max(0, Number(e.target.value) || 0) }))}
                    className="w-16 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-center"
                  />
                </label>
                <label className="flex items-center gap-1 font-bold text-blue-800">
                  🥛乳
                  <input
                    type="number"
                    value={thresholds.milk}
                    onChange={(e) => setThresholds(p => ({ ...p, milk: Math.max(0, Number(e.target.value) || 0) }))}
                    className="w-16 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-center"
                  />
                </label>
              </div>
            </div>
          )}

          <div className="flex justify-between gap-2.5">
            <div className={`flex-1 p-2.5 rounded-xl border-2 transition-colors ${isWarningEgg ? 'border-red-400 bg-red-50' : 'border-yellow-200 bg-yellow-50'}`}>
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-600 flex items-center gap-1">
                  {isWarningEgg && <AlertTriangle size={13} className="text-red-500" />} 🥚 卵の総量
                </p>
                <button
                  onClick={() => setShowThresholdEditor(!showThresholdEditor)}
                  className="text-[10px] text-slate-400 hover:text-slate-600 flex items-center gap-0.5"
                >
                  上限:{thresholds.egg}mg
                  {showThresholdEditor ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                </button>
              </div>
              <p className={`text-lg font-black mt-0.5 ${isWarningEgg ? 'text-red-600' : 'text-yellow-700'}`}>
                {totalEgg.toLocaleString()} <span className="text-xs font-normal">mg</span>
              </p>
            </div>

            <div className={`flex-1 p-2.5 rounded-xl border-2 transition-colors ${isWarningMilk ? 'border-red-400 bg-red-50' : 'border-blue-200 bg-blue-50'}`}>
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-600 flex items-center gap-1">
                  {isWarningMilk && <AlertTriangle size={13} className="text-red-500" />} 🥛 乳の総量
                </p>
                <button
                  onClick={() => setShowThresholdEditor(!showThresholdEditor)}
                  className="text-[10px] text-slate-400 hover:text-slate-600 flex items-center gap-0.5"
                >
                  上限:{thresholds.milk}mg
                  {showThresholdEditor ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                </button>
              </div>
              <p className={`text-lg font-black mt-0.5 ${isWarningMilk ? 'text-red-600' : 'text-blue-700'}`}>
                {totalMilk.toLocaleString()} <span className="text-xs font-normal">mg</span>
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              onClick={handleSaveAndCalendarExport}
              disabled={cart.length === 0}
              className="flex-1 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-300 text-white font-bold py-3 px-2.5 rounded-xl flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors shadow-sm text-[11px] min-[400px]:text-xs"
            >
              <Calendar size={15} className="shrink-0" />
              {recordSavedFeedback
                ? 'クラウド＆カレンダーに記録しました！'
                : 'クラウド＆カレンダーに記録'}
            </button>
            <button
              onClick={handleCopyText}
              disabled={cart.length === 0}
              className="bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 font-bold py-3 px-3 rounded-xl flex items-center justify-center gap-1 whitespace-nowrap transition-colors text-xs shrink-0 border border-slate-200"
              title="LINEやメモ帳用にテキストをコピー"
            >
              {copiedFeedback ? <Check size={15} className="text-emerald-600 shrink-0" /> : <Copy size={15} className="shrink-0" />}
              {copiedFeedback ? 'コピー済' : 'コピー'}
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          Modal: Googleスプレッドシート (GAS) クラウド連携・設定ガイド
         ===================================================================== */}
      {isCloudModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 z-50">
          <div className="bg-white w-full max-w-md max-h-[90vh] rounded-2xl shadow-xl border border-slate-200 flex flex-col overflow-hidden">

            {/* Modal Header */}
            <div className="bg-emerald-600 text-white p-4 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Cloud size={19} className="shrink-0" />
                <h2 className="font-bold text-sm whitespace-nowrap truncate">
                  スプレッドシート連携設定
                </h2>
              </div>
              <button
                onClick={() => setIsCloudModalOpen(false)}
                className="p-1 rounded-lg hover:bg-white/20 transition-colors shrink-0"
                aria-label="閉じる"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 overflow-y-auto space-y-5 text-xs text-slate-700">

              {/* 1. 連携URL・合言葉の入力セクション */}
              <div className="space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block font-bold text-slate-800 text-xs whitespace-nowrap">
                      GAS ウェブアプリ連携URL
                    </label>
                    <span className="text-[10px] font-bold bg-slate-200 text-slate-700 px-2 py-0.5 rounded-full whitespace-nowrap">
                      端末内のみ保存
                    </span>
                  </div>
                  <input
                    type="url"
                    value={gasUrlInput}
                    onChange={(e) => setGasUrlInput(e.target.value)}
                    placeholder="https://script.google.com/macros/s/xxxxx/exec"
                    autoComplete="off"
                    className="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-slate-800 text-xs flex items-center gap-1 whitespace-nowrap">
                    <KeyRound size={13} className="text-emerald-600 shrink-0" />
                    合言葉（アクセストークン）
                  </label>
                  <div className="relative">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={gasTokenInput}
                      onChange={(e) => setGasTokenInput(e.target.value)}
                      placeholder="GASの ACCESS_TOKEN と同じ文字列"
                      autoComplete="off"
                      className="w-full bg-white border border-slate-300 rounded-lg pl-2.5 pr-9 py-2.5 text-xs outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken(!showToken)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                      aria-label={showToken ? '合言葉を隠す' : '合言葉を表示'}
                    >
                      {showToken ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="flex gap-2 pt-0.5">
                  <button
                    onClick={handleSaveGasSettings}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-2.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap shadow-xs transition-colors"
                  >
                    <Check size={14} className="shrink-0" />
                    保存して同期
                  </button>
                  <button
                    onClick={handleDisconnectCloud}
                    disabled={!gasUrl && !gasToken && !gasUrlInput && !gasTokenInput}
                    className="bg-slate-200 hover:bg-slate-300 disabled:opacity-50 text-slate-700 font-bold py-2.5 px-3 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap transition-colors shrink-0"
                    title="この端末から連携設定を削除"
                  >
                    <CloudOff size={13} className="shrink-0" />
                    連携解除
                  </button>
                </div>

                {syncMessage && (
                  <p
                    className={`text-[11px] font-bold rounded-lg p-2 mt-1 border ${
                      syncState === 'error'
                        ? 'text-red-700 bg-red-50 border-red-200'
                        : 'text-emerald-700 bg-emerald-50 border-emerald-200'
                    }`}
                  >
                    {syncMessage}
                  </p>
                )}

                {gasUrl && gasToken && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 mt-2">
                    <button
                      onClick={() => fetchFromCloud(gasUrl, gasToken, false)}
                      className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold py-2 px-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap text-[11px]"
                    >
                      <RefreshCw size={13} className="shrink-0" />
                      最新データを取得
                    </button>
                    <button
                      onClick={handleBulkPushToCloud}
                      className="bg-white hover:bg-slate-100 text-emerald-700 border border-emerald-300 font-bold py-2 px-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap text-[11px]"
                    >
                      <UploadCloud size={13} className="shrink-0" />
                      実績を一括送信
                    </button>
                  </div>
                )}

                <p className="text-[11px] text-slate-500 leading-relaxed pt-1">
                  ※URLと合言葉はお使いの端末内（localStorage）にのみ保存され、GitHubや公開ファイルには含まれません。
                </p>
              </div>

              {/* 2. 導入手順（合言葉認証付き） */}
              <div className="space-y-2.5">
                <h3 className="font-bold text-slate-800 text-xs flex items-center gap-1.5 whitespace-nowrap">
                  <HelpCircle size={15} className="text-emerald-600 shrink-0" />
                  共有スプレッドシート作成手順（約3分）
                </h3>
                <ol className="space-y-2 bg-emerald-50/60 border border-emerald-200/80 rounded-xl p-3 list-decimal list-inside text-slate-700 leading-relaxed">
                  <li>
                    ご自身のGoogleドライブで<strong>家族と共有したいフォルダ</strong>を開き、新規の<strong>「Googleスプレッドシート」</strong>を1つ作成します。
                  </li>
                  <li>
                    上部メニュー<strong>「拡張機能」＞「Apps Script」</strong>を開き、元の文字を消して、下の<strong>「コードをコピー」</strong>の内容を貼り付けて保存します。
                  </li>
                  <li>
                    左メニューの歯車<strong>「プロジェクトの設定」＞「スクリプト プロパティ」</strong>を開き、以下を登録して保存します（※重要）。
                    <div className="mt-1 ml-4 p-2 bg-white rounded border border-emerald-200 text-[11px] space-y-0.5 font-mono">
                      <div>・プロパティ：<strong>ACCESS_TOKEN</strong></div>
                      <div>・値：<strong>16文字以上の合言葉</strong></div>
                    </div>
                  </li>
                  <li>
                    右上の<strong>「デプロイ」＞「新しいデプロイ」</strong>で種類<strong>「ウェブアプリ」</strong>を選び、次の設定でデプロイします。
                    <div className="mt-1 ml-4 p-2 bg-white rounded border border-emerald-200 text-[11px] space-y-0.5">
                      <div>・次のユーザーとして実行：<strong>自分</strong></div>
                      <div>・アクセスできるユーザー：<strong>全員</strong></div>
                    </div>
                  </li>
                  <li>
                    発行された<strong>「ウェブアプリのURL（.../exec）」</strong>と手順3の<strong>「合言葉」</strong>を、ご家族それぞれの端末で上の欄に入力すれば完了です。
                  </li>
                </ol>
              </div>

              {/* 3. コピー用GASコードブロック */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 whitespace-nowrap">
                    貼り付け用 GASコード
                  </span>
                  <button
                    onClick={handleCopyGasCode}
                    className="bg-slate-800 hover:bg-slate-700 text-white font-bold px-3 py-1.5 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {gasCodeCopied ? <Check size={14} className="text-emerald-400 shrink-0" /> : <Copy size={14} className="shrink-0" />}
                    {gasCodeCopied ? 'コピー完了' : 'コードをコピー'}
                  </button>
                </div>
                <pre className="bg-slate-900 text-slate-100 p-3 rounded-xl text-[10px] font-mono overflow-x-auto max-h-48 leading-relaxed">
                  {GAS_SCRIPT_CODE}
                </pre>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
              <button
                onClick={() => setIsCloudModalOpen(false)}
                className="bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold py-2 px-5 rounded-xl text-xs transition-colors"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
