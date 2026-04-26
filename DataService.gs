// ============================================================
// DataService.gs - スプレッドシートからのデータ読み取り
// ============================================================

// CacheService のキャッシュ有効期間（秒）
const CACHE_TTL_LATEST = 600;   // ダッシュボード: 10分
const CACHE_TTL_STAFF  = 1800;  // 個人詳細: 30分

/**
 * 指定職種の全スタッフ名（シート名）を返す。
 * 管理用シートや明らかに人名でないシートは除外する。
 */
function getAllStaffNames(staffType) {
  const id = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  const ss = SpreadsheetApp.openById(id);
  return ss.getSheets()
    .filter(function(s) { return !isExcludedSheet_(s, staffType); })
    .map(function(s) { return s.getName(); });
}

/**
 * 全スタッフの最新月データを返す（JSON文字列）。
 * CacheService でキャッシュ済みの場合は即返却する。
 */
function getLatestMonthAllStaff(staffType) {
  const cacheKey = 'latest_' + staffType;
  const cache    = CacheService.getScriptCache();
  const cached   = cache.get(cacheKey);
  if (cached) return cached;

  const id       = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  const ss       = SpreadsheetApp.openById(id);  // 1回だけ open
  const sheets   = ss.getSheets().filter(function(s) {
    return !isExcludedSheet_(s, staffType);
  });

  const results = sheets.map(function(sheet) {
    const name = sheet.getName();
    try {
      const lastRow = sheet.getLastRow();
      if (lastRow < 1) return { name: name, latest: null };
      const lastCol = sheet.getLastColumn();
      if (lastCol < 1) return { name: name, latest: null };

      // ヘッダー候補（先頭3行）を読んでカラムマップ構築
      const headerEnd  = Math.min(3, lastRow);
      const headerVals = sheet.getRange(1, 1, headerEnd, lastCol).getValues();
      const colMap     = buildColMapAuto_(headerVals);

      // 末尾15行読む（将来月の空行が多い場合でも最新有効データを拾えるよう余裕を持つ）
      const dataStart  = Math.max(headerEnd + 1, lastRow - 14);
      const dataCount  = lastRow - dataStart + 1;
      const dataVals   = sheet.getRange(dataStart, 1, dataCount, lastCol).getValues();

      const months = dataVals
        .filter(function(row) { return isMonthValue_(row[0]); })
        .map(function(row) { return parseDataRow_(row, colMap, staffType); })
        .filter(hasData_); // 売上がすべて0の空行（将来月プレースホルダー）を除外

      return { name: name, latest: months.length ? months[months.length - 1] : null };
    } catch (e) {
      return { name: name, latest: null, error: e.message };
    }
  });

  const json = JSON.stringify(results);
  cache.put(cacheKey, json, CACHE_TTL_LATEST);
  return json;
}

/**
 * スタッフ1人の全月データを返す（JSON文字列）。
 * CacheService でキャッシュ済みの場合は即返却する。
 */
function getStaffMonthlyData(staffName, staffType) {
  const cacheKey = 'staff_' + staffType + '_' + staffName;
  const cache    = CacheService.getScriptCache();
  const cached   = cache.get(cacheKey);
  if (cached) return cached;

  const id    = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  const ss    = SpreadsheetApp.openById(id);
  const sheet = ss.getSheetByName(staffName);

  if (!sheet) throw new Error('シート「' + staffName + '」が見つかりません');

  const lastRow = sheet.getLastRow();
  if (lastRow < 1) return JSON.stringify({ name: staffName, type: staffType, months: [] });

  const lastCol   = sheet.getLastColumn();
  const allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();

  const colMap = buildColMapAuto_(allValues);
  const months = allValues
    .filter(function(row) { return isMonthValue_(row[0]); })
    .map(function(row) { return parseDataRow_(row, colMap, staffType); })
    .filter(hasData_); // 将来月の空行（全項目0）を除外

  const json = JSON.stringify({ name: staffName, type: staffType, months: months });
  cache.put(cacheKey, json, CACHE_TTL_STAFF);
  return json;
}

/**
 * キャッシュをクリアする（データ更新後に呼ぶ用）
 */
function clearDataCache() {
  const cache = CacheService.getScriptCache();
  cache.remove('latest_dr');
  cache.remove('latest_dh');
  cache.remove('avg_dr');
  cache.remove('avg_dh');
  cache.remove('summary_dr');
  cache.remove('summary_dh');
  cache.remove('allmonths_dr');
  cache.remove('allmonths_dh');
  return true;
}

/**
 * 全スタッフの全月データを返す（ダッシュボード月選択用）
 * @param {string} staffType - 'dr' | 'dh'
 * @returns {string} JSON: [{name, months:[...]}]
 */
function getAllStaffAllMonths(staffType) {
  const cacheKey = 'allmonths_' + staffType;
  const cache    = CacheService.getScriptCache();
  const cached   = cache.get(cacheKey);
  if (cached) return cached;

  const id     = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  const ss     = SpreadsheetApp.openById(id);
  const sheets = ss.getSheets().filter(function(s) {
    return !isExcludedSheet_(s, staffType);
  });

  const results = sheets.map(function(sheet) {
    const name = sheet.getName();
    try {
      const lastRow = sheet.getLastRow();
      if (lastRow < 1) return { name: name, months: [] };
      const lastCol   = sheet.getLastColumn();
      const allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
      const colMap    = buildColMapAuto_(allValues);
      const months    = allValues
        .filter(function(row) { return isMonthValue_(row[0]); })
        .map(function(row) { return parseDataRow_(row, colMap, staffType); })
        .filter(hasData_);
      return { name: name, months: months };
    } catch (e) {
      return { name: name, months: [] };
    }
  });

  const json = JSON.stringify(results);
  cache.put(cacheKey, json, CACHE_TTL_STAFF);
  return json;
}

/**
 * 初期表示に必要なデータを一括取得する（JSON文字列）。
 * スタッフ名・目標値・Dr/DH最新月データを1リクエストで返す。
 * これにより初期ロード時のGASリクエスト数を 4回→1回 に削減する。
 */
function getInitialData() {
  var drNames  = getAllStaffNames('dr');
  var dhNames  = getAllStaffNames('dh');
  var drGoals  = JSON.parse(getGoals('dr'));
  var dhGoals  = JSON.parse(getGoals('dh'));
  var latestDr = JSON.parse(getLatestMonthAllStaff('dr'));
  var latestDh = JSON.parse(getLatestMonthAllStaff('dh'));

  return JSON.stringify({
    drNames:  drNames,
    dhNames:  dhNames,
    drGoals:  drGoals,
    dhGoals:  dhGoals,
    latestDr: latestDr,
    latestDh: latestDh,
  });
}

/**
 * 全スタッフの月別院内平均を返す（個人詳細チャートの院内平均ライン用）
 * 返却フィールド: month, totalSales, metric2(自費率 or 時間単価), dropoutRate
 */
function getClinicAverageMonthly(staffType) {
  const cacheKey = 'avg_' + staffType;
  const cache    = CacheService.getScriptCache();
  const cached   = cache.get(cacheKey);
  if (cached) return cached;

  const id     = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  const ss     = SpreadsheetApp.openById(id);
  const sheets = ss.getSheets().filter(function(s) {
    return !isExcludedSheet_(s, staffType);
  });

  // 月ごとに値を蓄積する { '2025年1月': { totalSales:[], metric2:[], dropoutRate:[] } }
  var monthMap = {};

  sheets.forEach(function(sheet) {
    try {
      var lastRow = sheet.getLastRow();
      if (lastRow < 1) return;
      var lastCol = sheet.getLastColumn();
      if (lastCol < 1) return;

      var allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
      var colMap    = buildColMapAuto_(allValues);
      var months    = allValues
        .filter(function(row) { return isMonthValue_(row[0]); })
        .map(function(row) { return parseDataRow_(row, colMap, staffType); })
        .filter(hasData_);

      months.forEach(function(m) {
        if (!monthMap[m.month]) monthMap[m.month] = { totalSales: [], metric2: [], dropoutRate: [] };
        var e = monthMap[m.month];
        e.totalSales.push(m.totalSales   || 0);
        e.dropoutRate.push(m.dropoutRate || 0);
        e.metric2.push(staffType === 'dr' ? (m.selfPayRate || 0) : (m.salesPerHour || 0));
      });
    } catch (ex) {
      // シート読み取りエラーはスキップ
    }
  });

  var avgArr = function(arr) {
    if (!arr || arr.length === 0) return 0;
    return arr.reduce(function(a, b) { return a + b; }, 0) / arr.length;
  };

  var result = Object.keys(monthMap).map(function(month) {
    var e = monthMap[month];
    return {
      month:       month,
      totalSales:  Math.round(avgArr(e.totalSales)),
      metric2:     Math.round(avgArr(e.metric2) * 100) / 100,
      dropoutRate: Math.round(avgArr(e.dropoutRate) * 100) / 100,
    };
  });

  var json = JSON.stringify(result);
  cache.put(cacheKey, json, CACHE_TTL_STAFF);
  return json;
}

/**
 * 院全体サマリー用の月別集計データを返す（JSON文字列）。
 * 全スタッフの月別合計売上・平均指標をGAS側で集計して返す。
 * CacheService でキャッシュ済みの場合は即返却する。
 * これにより院全体サマリーのGASリクエスト数を 23回→1回 に削減する。
 * @param {string} staffType - 'dr' | 'dh'
 * @returns {string} JSON: { month, totalSalesSum, avgSecondMetric, avgDropoutRate }[]
 */
function getSummaryData(staffType) {
  const cacheKey = 'summary_' + staffType;
  const cache    = CacheService.getScriptCache();
  const cached   = cache.get(cacheKey);
  if (cached) return cached;

  const id     = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  const ss     = SpreadsheetApp.openById(id);
  const sheets = ss.getSheets().filter(function(s) {
    return !isExcludedSheet_(s, staffType);
  });

  var monthMap = {};

  sheets.forEach(function(sheet) {
    try {
      var lastRow = sheet.getLastRow();
      if (lastRow < 1) return;
      var lastCol = sheet.getLastColumn();
      if (lastCol < 1) return;

      var allValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
      var colMap    = buildColMapAuto_(allValues);
      var months    = allValues
        .filter(function(row) { return isMonthValue_(row[0]); })
        .map(function(row) { return parseDataRow_(row, colMap, staffType); })
        .filter(hasData_);

      months.forEach(function(m) {
        if (!monthMap[m.month]) {
          monthMap[m.month] = { totalSales: [], secondMetric: [], dropoutRate: [] };
        }
        var e = monthMap[m.month];
        e.totalSales.push(m.totalSales   || 0);
        e.dropoutRate.push(m.dropoutRate || 0);
        e.secondMetric.push(staffType === 'dr' ? (m.selfPayRate || 0) : (m.salesPerHour || 0));
      });
    } catch (ex) { }
  });

  var sumArr = function(arr) {
    return arr.reduce(function(a, b) { return a + b; }, 0);
  };
  var avgArr = function(arr) {
    return arr.length ? sumArr(arr) / arr.length : 0;
  };

  var result = Object.keys(monthMap).map(function(month) {
    var e = monthMap[month];
    return {
      month:          month,
      totalSalesSum:  Math.round(sumArr(e.totalSales)),
      avgSecondMetric: Math.round(avgArr(e.secondMetric) * 100) / 100,
      avgDropoutRate:  Math.round(avgArr(e.dropoutRate)  * 100) / 100,
    };
  }).sort(function(a, b) { return a.month < b.month ? -1 : 1; });

  var json = JSON.stringify(result);
  cache.put(cacheKey, json, CACHE_TTL_STAFF);
  return json;
}

// ================================================================
// プライベート関数
// ================================================================

/**
 * シートをスタッフから除外すべきかどうか判定する。
 * 非表示 / 黒タブ / 固定リスト / キーワードの4段構えで判定。
 */
function isExcludedSheet_(sheet, staffType) {
  // 非表示シートは除外（退職者・旧データ等）
  if (sheet.isSheetHidden()) return true;
  // 黒タブのシートは除外（アーカイブ済みスタッフ等）
  if (sheet.getTabColor() === '#000000') return true;

  const name = sheet.getName();
  const fixedList = staffType === 'dr' ? DR_EXCLUDED_SHEETS : DH_EXCLUDED_SHEETS;
  if (fixedList.indexOf(name) !== -1) return true;
  // 「シート」「一覧」「Sheet+数字」「データ」を含む場合は除外
  if (/シート|一覧|Sheet\d|データ/.test(name)) return true;
  return false;
}

/**
 * 全行を走査してカラム名→インデックスのマップを自動構築する。
 * A列が月値でない行のうち文字列が3つ以上含まれる行をヘッダー行とみなす。
 */
function buildColMapAuto_(allValues) {
  var lastHeaderMap = {};
  for (var i = 0; i < Math.min(allValues.length, 5); i++) {
    var row = allValues[i];
    if (isMonthValue_(row[0])) break;
    var strCount = 0;
    row.forEach(function(c) {
      if (typeof c === 'string' && c.trim() !== '') strCount++;
    });
    if (strCount >= 3) {
      var map = {};
      row.forEach(function(cell, idx) {
        var key = cell ? cell.toString().trim() : '';
        if (key) map[key] = idx;
      });
      lastHeaderMap = map;
    }
  }
  return lastHeaderMap;
}

/**
 * A列の値が「月」として解釈できるか判定する（データ行判定に使用）
 */
function isMonthValue_(val) {
  if (!val && val !== 0) return false;
  if (val instanceof Date) return true;
  if (typeof val === 'string') {
    var s = val.trim();
    return (
      /^\d{4}年\d{1,2}月/.test(s) ||    // "2026年1月"
      /^\d{1,2}月$/.test(s)        ||    // "1月" "12月"
      /^\d{4}[\/\-]\d{1,2}/.test(s) ||   // "2026/1" "2026-01"
      /^R\d+\.\d+/.test(s)               // "R7.4" 和暦
    );
  }
  return false;
}

/**
 * データ行をオブジェクトに変換する。
 * カラムマップ（名前ベース）→ 列インデックス（位置ベース）の順でフォールバック。
 */
function parseDataRow_(row, colMap, staffType) {
  var C = staffType === 'dr' ? DR_COL : DH_COL;

  // 名前ベース優先、見つからなければ位置ベースにフォールバック
  var getNum = function(key, posIdx) {
    var idx = colMap[key];
    if (idx !== undefined && row[idx] !== '' && row[idx] !== null && row[idx] !== undefined) {
      return toNum_(row[idx]);
    }
    if (posIdx !== undefined && posIdx < row.length && row[posIdx] !== '' && row[posIdx] !== null) {
      return toNum_(row[posIdx]);
    }
    return 0;
  };

  var monthVal = row[0];
  var month = '';
  if (monthVal instanceof Date) {
    month = monthVal.getFullYear() + '年' + (monthVal.getMonth() + 1) + '月';
  } else if (monthVal) {
    month = monthVal.toString();
  }

  if (staffType === 'dr') {
    return {
      month:             month,
      insuranceSales:    getNum('保険売上',       C.INSURANCE_SALES),
      selfPaySales:      getNum('自費売上',       C.SELF_PAY_SALES),
      totalSales:        getNum('総売上',         C.TOTAL_SALES),
      selfPayRate:       getNum('自費率',         C.SELF_PAY_RATE) * 100,
      dropoutRate:       getNum('中断率',         C.DROPOUT_RATE) * 100,
      appropriateSalary: getNum('適正給与',       C.APPROPRIATE_SALARY),
      prosthetics:       getNum('補綴',           C.PROSTHETICS),
      orthodontics:      getNum('矯正',           C.ORTHODONTICS),
      implant:           getNum('インプラント',   C.IMPLANT),
      dentures:          getNum('義歯',           C.DENTURES),
      endo:              getNum('エンド',         C.ENDO),
      mta:               getNum('MTA',            C.MTA),
      direct:            getNum('ダイレクト',     C.DIRECT),
      selfPayRevisit:    getNum('自費再診',       C.SELF_PAY_REVISIT),
      other:             getNum('その他',         C.OTHER),
      insuranceSalary:   getNum('保険適正給与',   C.INSURANCE_SALARY),
      selfPaySalary:     getNum('自費適正給与',   C.SELF_PAY_SALARY),
      prevPatients:      getNum('2カ月前担当人数',C.PREV_PATIENTS),
      dropoutCount:      getNum('中断数',         C.DROPOUT_COUNT),
    };
  } else {
    return {
      month:              month,
      insuranceSales:     getNum('保険売上',         C.INSURANCE_SALES),
      careSales:          getNum('介護売上',         C.CARE_SALES),
      selfPaySales:       getNum('自費売上',         C.SELF_PAY_SALES),
      merchandise:        getNum('物販',             C.MERCHANDISE),
      totalSales:         getNum('合計',             C.TOTAL_SALES),
      whitening:          getNum('ホワイトニング',   C.WHITENING),
      selfPayMaintenance: getNum('自費メンテ',       C.SELF_PAY_MAINT),
      selfPaySrp:         getNum('自費SRP',          C.SELF_PAY_SRP),
      workHours:          getNum('労働時間',         C.WORK_HOURS),
      salesPerHour:       getNum('1時間当たり売上',  C.SALES_PER_HOUR),
      prevPatients:       getNum('3か月前担当',      C.PREV_PATIENTS),
      dropoutCount:       getNum('うち中断',         C.DROPOUT_COUNT),
      dropoutRate:        getNum('中断率',           C.DROPOUT_RATE) * 100,
      spt:                getNum('SPT',              C.SPT),
      welcomeJr:          getNum('ウェルカムJr',     C.WELCOME_JR),
      kamukamu:           getNum('カムカム',         C.KAMUKAMU),
      srp:                getNum('SRP',              C.SRP),
    };
  }
}

/**
 * 月データに実際の数値が入っているか判定する。
 * 売上がすべて0の行（将来月プレースホルダー）を除外するために使う。
 */
function hasData_(month) {
  return (month.totalSales > 0) || (month.insuranceSales > 0) || (month.selfPaySales > 0);
}

/**
 * 値を数値に変換するヘルパー
 */
function toNum_(val) {
  if (typeof val === 'number') return val;
  var parsed = parseFloat(val.toString().replace('%', '').replace(/,/g, ''));
  return isNaN(parsed) ? 0 : parsed;
}

// ================================================================
// デバッグ用（GASエディタから手動実行）
// ================================================================

/**
 * 全シートの生の情報を表示する。
 * 「知らないシート名がある」「重複がある」問題の原因特定に使う。
 * ・シート名の文字コードも表示（見た目が同じでも別文字の場合に発覚する）
 * ・除外リストに引っかかっているかどうかも表示
 */
function debug_listAllSheets() {
  ['dr', 'dh'].forEach(function(type) {
    var id       = type === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
    var excluded = type === 'dr' ? DR_EXCLUDED_SHEETS : DH_EXCLUDED_SHEETS;
    var ss       = SpreadsheetApp.openById(id);
    var sheets   = ss.getSheets();

    console.log('');
    console.log('====== ' + type.toUpperCase() + ' スプシ（スプシID: ' + id + '）======');
    console.log('シート総数: ' + sheets.length + '枚');

    sheets.forEach(function(s, i) {
      var name     = s.getName();
      var hidden   = s.isSheetHidden();
      var tabColor = s.getTabColor() || 'なし';
      // 文字コードを16進で表示（見えない文字・全角スペース等の発見用）
      var codes = name.split('').map(function(c) {
        return 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
      }).join(' ');
      var isExcluded  = excluded.indexOf(name) !== -1;
      var hasKeyword  = /シート|一覧|Sheet\d|データ/.test(name);
      var status      = hidden              ? '【除外: 非表示】'
                      : tabColor === '#000000' ? '【除外: 黒タブ】'
                      : isExcluded         ? '【除外: 固定リスト】'
                      : hasKeyword         ? '【除外: キーワード】'
                      : '【スタッフ候補】';
      console.log(i + ': "' + name + '" ' + status + ' タブ色:' + tabColor);
      console.log('   文字コード: ' + codes);
    });

    var staffNames = getAllStaffNames(type);
    console.log('→ アプリに表示されるスタッフ (' + staffNames.length + '名): ' + JSON.stringify(staffNames));
  });
}

function debug_checkStructure() {
  var type  = 'dr';
  var names = getAllStaffNames(type);
  console.log('スタッフ数:', names.length, names);

  if (names.length === 0) return;

  var id    = DR_SPREADSHEET_ID;
  var ss    = SpreadsheetApp.openById(id);
  var sheet = ss.getSheetByName(names[0]);
  var rows  = sheet.getRange(1, 1, Math.min(5, sheet.getLastRow()), sheet.getLastColumn()).getValues();

  console.log('--- ' + names[0] + ' 先頭5行 ---');
  rows.forEach(function(row, i) {
    console.log('行' + (i + 1) + ':', JSON.stringify(row.slice(0, 10)));
  });

  var colMap = buildColMapAuto_(rows);
  console.log('colMap:', JSON.stringify(colMap));

  var data = JSON.parse(getStaffMonthlyData(names[0], type));
  console.log('月数:', data.months.length);
  if (data.months.length > 0) console.log('最新月:', JSON.stringify(data.months[data.months.length - 1]));
}
