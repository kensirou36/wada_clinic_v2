// ============================================================
// GeminiService.gs - Gemini API を使った AIフィードバック生成
// ============================================================

/**
 * スタッフの実績データからAIフィードバックを生成する
 * @param {string} staffName
 * @param {string} staffType - 'dr' | 'dh'
 * @param {string} dataJson - getStaffMonthlyData の戻り値
 * @returns {string} フィードバックテキスト
 */
function generateAiFeedback(staffName, staffType, dataJson) {
  const apiKey = PropertiesService.getScriptProperties().getProperty(GEMINI_PROP_KEY);
  if (!apiKey) {
    throw new Error('Gemini APIキーが未設定です。スクリプトプロパティに「GEMINI_API_KEY」を設定してください。');
  }

  const data = JSON.parse(dataJson);
  if (!data.months || data.months.length === 0) {
    throw new Error('データがありません');
  }

  const prompt = buildPrompt_(staffName, staffType, data);

  const response = UrlFetchApp.fetch(GEMINI_API_URL + '?key=' + apiKey, {
    method: 'POST',
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 900 }
    })
  });

  const result = JSON.parse(response.getContentText());

  if (result.error) {
    throw new Error('Gemini APIエラー: ' + result.error.message);
  }

  return result.candidates[0].content.parts[0].text;
}

// ---- プライベート関数 ----

function buildPrompt_(staffName, staffType, data) {
  const latest = data.months[data.months.length - 1];
  const prev   = data.months.length >= 2 ? data.months[data.months.length - 2] : null;

  const fmt = function(n) {
    return (n || 0).toLocaleString();
  };
  const diff = function(key) {
    if (!prev) return '';
    const d = (latest[key] || 0) - (prev[key] || 0);
    if (d === 0) return '';
    return d > 0 ? '（前月比 +' + fmt(d) + '）' : '（前月比 ' + fmt(d) + '）';
  };

  let dataSection;
  if (staffType === 'dr') {
    dataSection = [
      '【今月の実績（' + latest.month + '）】',
      '・総売上：'       + fmt(latest.totalSales)        + '円' + diff('totalSales'),
      '・自費売上：'     + fmt(latest.selfPaySales)      + '円' + diff('selfPaySales'),
      '・保険売上：'     + fmt(latest.insuranceSales)    + '円',
      '・自費率：'       + latest.selfPayRate            + '%' + diff('selfPayRate'),
      '・中断率：'       + latest.dropoutRate            + '%',
      '・適正給与：'     + fmt(latest.appropriateSalary) + '円',
      '・自費内訳：補綴' + latest.prosthetics + '件、矯正' + latest.orthodontics +
        '件、インプラント' + latest.implant + '件、義歯' + latest.dentures +
        '件、エンド' + latest.endo + '件、MTA' + latest.mta +
        '件、ダイレクト' + latest.direct + '件、自費再診' + latest.selfPayRevisit + '件',
    ].join('\n');
  } else {
    dataSection = [
      '【今月の実績（' + latest.month + '）】',
      '・合計売上：'           + fmt(latest.totalSales)      + '円' + diff('totalSales'),
      '・自費売上：'           + fmt(latest.selfPaySales)    + '円',
      '・物販：'               + fmt(latest.merchandise)     + '円',
      '・1時間当たり売上：'    + fmt(latest.salesPerHour)    + '円' + diff('salesPerHour'),
      '・中断率：'             + latest.dropoutRate          + '%',
      '・メンテ件数：SPT '     + latest.spt + '件、ウェルカムJr ' + latest.welcomeJr +
        '件、カムカム ' + latest.kamukamu + '件、SRP ' + latest.srp + '件',
      '・自費メンテ：'         + latest.selfPayMaintenance   + '件',
      '・ホワイトニング：'     + latest.whitening            + '件',
    ].join('\n');
  }

  return [
    'あなたは歯科クリニックの経営コンサルタントです。',
    '院長が1on1ミーティングで使うために、スタッフの月次実績を分析し、具体的なフィードバックを作成してください。',
    '',
    'スタッフ名：' + staffName,
    '職種：' + (staffType === 'dr' ? '歯科医師（Dr）' : '歯科衛生士（DH）'),
    '',
    dataSection,
    '',
    '以下の形式で日本語で回答してください（各項目2〜3点）：',
    '',
    '【良かった点 ✓】',
    '・（強みや改善された点）',
    '',
    '【改善ポイント △】',
    '・（数値を交えた具体的な改善提案）',
    '',
    '【来月の優先アクション 🎯】',
    '・（最も重要なアクション1〜2つ）',
  ].join('\n');
}
