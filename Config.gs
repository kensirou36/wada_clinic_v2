// ============================================================
// Config.gs - 定数・設定
// ============================================================

// スプレッドシートID
const DR_SPREADSHEET_ID = '1ymGBAlLLfDidjnxESwlr7i8BiAvuu_I_X5UYNOFHei8';
const DH_SPREADSHEET_ID = '1NxIriPzCPiSvX3GH0jhSZanOkihXwc_smaa0rhLTBEY';

// ヘッダー行数は自動検出に変更（DataService.gs の isMonthValue_ で判定）
// 手動で上書きしたい場合は DataService.gs の detectHeaderRows_ を調整

// スタッフに含めないシート名（集計・管理用シート）
const DR_EXCLUDED_SHEETS = [
  '中断', '労働時間', '売上一覧', '自費内訳', '介護'
];
const DH_EXCLUDED_SHEETS = [
  '中断率', 'メンテ', '労働時間', '売上', '自費内訳', '物販', '介護', '自費成約'
];

// ============================================================
// 列インデックス（ヘッダーなし / カラムマップが効かない場合のフォールバック用）
// 実際のスプシに空白列がある場合はここを調整する
// ============================================================

// Dr列（0始まり、A列=0）
const DR_COL = {
  MONTH: 0, INSURANCE_SALES: 1, SELF_PAY_SALES: 2, TOTAL_SALES: 3,
  SELF_PAY_RATE: 5, DROPOUT_RATE: 6, APPROPRIATE_SALARY: 7,
  PROSTHETICS: 9, ORTHODONTICS: 10, IMPLANT: 11, DENTURES: 12,
  ENDO: 13, MTA: 14, DIRECT: 15, SELF_PAY_REVISIT: 16, OTHER: 17,
  INSURANCE_SALARY: 19, SELF_PAY_SALARY: 20,
  PREV_PATIENTS: 22, DROPOUT_COUNT: 23,
};

// DH列（0始まり、A列=0）
const DH_COL = {
  MONTH: 0, INSURANCE_SALES: 1, CARE_SALES: 2, SELF_PAY_SALES: 3,
  MERCHANDISE: 4, TOTAL_SALES: 5,
  WHITENING: 7, SELF_PAY_MAINT: 8, SELF_PAY_SRP: 9,
  WORK_HOURS: 11, SALES_PER_HOUR: 12,
  PREV_PATIENTS: 14, DROPOUT_COUNT: 15, DROPOUT_RATE: 16,
  SPT: 18, WELCOME_JR: 19, KAMUKAMU: 20, SRP: 21,
};

// ============================================================
// Script Properties のキー
const GOALS_KEY_DR   = 'goals_dr';
const GOALS_KEY_DH   = 'goals_dh';
const PLANS_KEY      = 'plans_v1';

// Gemini API
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const GEMINI_PROP_KEY = 'GEMINI_API_KEY';



