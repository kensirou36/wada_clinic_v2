// ============================================================
// GoalService.gs - 目標設定の保存・読み取り（Script Properties使用）
// ============================================================

/**
 * 指定職種の目標値を返す（JSON文字列）
 * @param {string} staffType - 'dr' | 'dh'
 * @returns {string} JSON
 */
function getGoals(staffType) {
  const key = staffType === 'dr' ? GOALS_KEY_DR : GOALS_KEY_DH;
  const stored = PropertiesService.getScriptProperties().getProperty(key);
  if (stored) return stored;
  return JSON.stringify(getDefaultGoals_(staffType));
}

/**
 * 目標値を保存する
 * @param {string} staffType - 'dr' | 'dh'
 * @param {string} goalsJson - JSON文字列
 * @returns {boolean}
 */
function saveGoals(staffType, goalsJson) {
  const key = staffType === 'dr' ? GOALS_KEY_DR : GOALS_KEY_DH;
  PropertiesService.getScriptProperties().setProperty(key, goalsJson);
  return true;
}

// ---- プライベート関数 ----

function getDefaultGoals_(staffType) {
  if (staffType === 'dr') {
    return {
      totalSales:        null,  // 総売上目標（円）
      selfPayRate:       null,  // 自費率目標（%）
      dropoutRate:       null,  // 中断率上限（%）
      appropriateSalary: null,  // 適正給与目標（円）
    };
  } else {
    return {
      totalSales:   null,  // 合計売上目標（円）
      salesPerHour: null,  // 1時間当たり売上目標（円）
      dropoutRate:  null,  // 中断率上限（%）
    };
  }
}
