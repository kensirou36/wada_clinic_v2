// ============================================================
// PlanService.gs - 改善プランのCRUD（Script Properties使用）
// ============================================================

/**
 * 特定スタッフの改善プランを返す（JSON文字列）
 * @param {string} staffName
 * @returns {string} JSON: Plan[]
 */
function getPlansForStaff(staffName) {
  const all = loadAllPlans_();
  return JSON.stringify(all.filter(function(p) { return p.staffName === staffName; }));
}

/**
 * 全スタッフのプランをスタッフ名でグループ化して返す（JSON文字列）
 * @returns {string} JSON: { staffName: Plan[] }
 */
function getAllPlansGrouped() {
  const all = loadAllPlans_();
  const grouped = {};
  all.forEach(function(plan) {
    if (!grouped[plan.staffName]) grouped[plan.staffName] = [];
    grouped[plan.staffName].push(plan);
  });
  return JSON.stringify(grouped);
}

/**
 * プランを保存する（新規 or 更新）
 * @param {string} planJson - JSON文字列
 *   Plan: { id?, staffName, staffType, month, action, status, result?, createdAt? }
 *   status: 'todo' | 'doing' | 'done'
 * @returns {string} 保存したPlanのJSON文字列
 */
function savePlan(planJson) {
  const plan = JSON.parse(planJson);
  const all = loadAllPlans_();

  if (plan.id) {
    // 既存プランを更新
    const idx = all.findIndex(function(p) { return p.id === plan.id; });
    if (idx >= 0) {
      all[idx] = plan;
    } else {
      all.push(plan);
    }
  } else {
    // 新規プラン
    plan.id = Utilities.getUuid();
    plan.createdAt = new Date().toISOString();
    all.push(plan);
  }

  savePlans_(all);
  return JSON.stringify(plan);
}

/**
 * プランを削除する
 * @param {string} planId
 * @returns {boolean}
 */
function deletePlan(planId) {
  const all = loadAllPlans_().filter(function(p) { return p.id !== planId; });
  savePlans_(all);
  return true;
}

// ---- プライベート関数 ----

function loadAllPlans_() {
  const stored = PropertiesService.getScriptProperties().getProperty(PLANS_KEY);
  return stored ? JSON.parse(stored) : [];
}

function savePlans_(plans) {
  PropertiesService.getScriptProperties().setProperty(PLANS_KEY, JSON.stringify(plans));
}
