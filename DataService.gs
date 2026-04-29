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
      const allVals = sheet.getDataRange().getValues();
      if (allVals.length < 1) return { name: name, latest: null };

      const colMap = buildColMapAuto_(allVals);
      const months = allVals
        .filter(function(row) { return isMonthValue_(row[0]); })
        .map(function(row) { return parseDataRow_(row, colMap, staffType); })
        .filter(hasData_);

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

  const allValues = sheet.getDataRange().getValues();
  if (allValues.length < 1) return JSON.stringify({ name: staffName, type: staffType, months: [] });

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
  cache.remove('approp_dr');
  return true;
}

// 院長・副院長のシート名（実際のシート名に合わせる）
const DR_DIRECTORS_GAS = ['院長', '副院長'];

/**
 * 全Drの適正割合データを月別で取得する。
 * 全シート共通テンプレートを前提に getDataRange() で1回読み取り:
 *   - 保険適正割合: colMap['保険適正割合'] = col21(V)
 *   - 自費適正割合: colMap['自費適正割合'] = col22(W)  ← 院長・副院長のみ使用
 *   - 矯正自費割合: 矯正(col10) ÷ 自費売上(col2) で計算 ← その他Dr
 *   - 矯正以外自費割合: (自費売上 - 矯正) ÷ 自費売上  ← その他Dr
 */
function getAppropriateRatiosAllDr() {
  const cacheKey = 'approp_dr';
  const cache    = CacheService.getScriptCache();
  const cached   = cache.get(cacheKey);
  if (cached) return cached;

  const ss     = SpreadsheetApp.openById(DR_SPREADSHEET_ID);
  const sheets = ss.getSheets().filter(function(s) { return !isExcludedSheet_(s, 'dr'); });

  var results = sheets.map(function(sheet) {
    const name       = sheet.getName();
    const isDirector = DR_DIRECTORS_GAS.indexOf(name) !== -1;
    try {
      var allVals = sheet.getDataRange().getValues();
      if (allVals.length < 1) return { name: name, isDirector: isDirector, months: [] };

      var colMap = buildColMapAuto_(allVals);
      var ci = function(key, fallback) {
        return colMap[key] !== undefined ? colMap[key] : fallback;
      };

      var idxInsRatio  = ci('保険適正割合', 21);
      var idxSpRatio   = ci('自費適正割合', 22);
      var idxSelfPay   = ci('自費売上',     2);
      var idxOrtho     = ci('矯正',        10);
      var idxTotal     = ci('総売上',       3);

      var months = [];
      allVals.forEach(function(row) {
        if (!isMonthValue_(row[0])) return;
        if (toNum_(row[idxTotal]) <= 0) return;  // 将来月・空行を除外

        var mv = row[0];
        var monthStr = mv instanceof Date
          ? mv.getFullYear() + '年' + (mv.getMonth() + 1) + '月'
          : String(mv);

        var insRatio = toNum_(row[idxInsRatio]);
        var selfPay  = toNum_(row[idxSelfPay]);
        var ortho    = toNum_(row[idxOrtho]);

        if (isDirector) {
          months.push({
            month:    monthStr,
            insRatio: insRatio,
            spRatio:  toNum_(row[idxSpRatio])
          });
        } else {
          months.push({
            month:         monthStr,
            insRatio:      insRatio,
            orthoRatio:    selfPay > 0 ? ortho / selfPay : 0,
            nonOrthoRatio: selfPay > 0 ? (selfPay - ortho) / selfPay : 0
          });
        }
      });

      return { name: name, isDirector: isDirector, months: months };
    } catch(e) {
      return { name: name, isDirector: isDirector, months: [], error: e.message };
    }
  });

  var json = JSON.stringify(results);
  cache.put(cacheKey, json, CACHE_TTL_STAFF);  // 30分キャッシュ（適正割合は頻繁に変わらない）
  return json;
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
      const allValues = sheet.getDataRange().getValues();
      if (allValues.length < 1) return { name: name, months: [] };
      const colMap = buildColMapAuto_(allValues);
      const months = allValues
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
      var allValues = sheet.getDataRange().getValues();
      if (allValues.length < 1) return;
      var colMap = buildColMapAuto_(allValues);
      var months = allValues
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
      var allValues = sheet.getDataRange().getValues();
      if (allValues.length < 1) return;
      var colMap = buildColMapAuto_(allValues);
      var months = allValues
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
/**
 * Dr適正割合ダッシュボードで「データなし」になる原因を詳細調査する
 * GASエディタから手動実行 → ログで確認
 *
 * 調査内容:
 *   1. シート名とDR_DIRECTORS_GASの完全一致確認（不可視文字・スペース検出）
 *   2. 指定レンジ（V/W列 or AA/AB/AC列）に実際に値があるか
 *   3. シート全体をスキャンして「どの行・列」に数値データがあるか
 */
function debug_checkAppropriateRanges() {
  var ss     = SpreadsheetApp.openById(DR_SPREADSHEET_ID);
  var sheets = ss.getSheets().filter(function(s) { return !isExcludedSheet_(s, 'dr'); });

  console.log('DR_DIRECTORS_GAS = ' + JSON.stringify(DR_DIRECTORS_GAS));
  console.log('スタッフシート数: ' + sheets.length);

  sheets.forEach(function(sheet) {
    var name  = sheet.getName();
    var isDir = DR_DIRECTORS_GAS.indexOf(name) !== -1;

    // ---- 1. シート名の文字コード（不可視文字・スペース検出）----
    var codes = name.split('').map(function(c) {
      return 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    }).join(' ');

    console.log('');
    console.log('━━━ ' + name + ' (' + (isDir ? '【院長・副院長】' : 'その他Dr') + ') ━━━');
    console.log('  文字コード: ' + codes);
    console.log('  DR_DIRECTORS_GAS に一致: ' + isDir);

    try {
      // ---- 2. 指定レンジの確認 ----
      if (isDir) {
        var vw = sheet.getRange('V3:W26').getValues();
        var vNonZero = vw.filter(function(r) { return toNum_(r[0]) !== 0; });
        var wNonZero = vw.filter(function(r) { return toNum_(r[1]) !== 0; });
        console.log('  [指定レンジ] V3:W26');
        console.log('    V列(保険適正) 先頭3行: ' + JSON.stringify(vw.slice(0,3).map(function(r){return r[0];})));
        console.log('    W列(自費適正) 先頭3行: ' + JSON.stringify(vw.slice(0,3).map(function(r){return r[1];})));
        console.log('    V列に値のある行数: ' + vNonZero.length + '/24, W列: ' + wNonZero.length + '/24');
      } else {
        var ac = sheet.getRange('AA36:AC59').getValues();
        var aaNZ = ac.filter(function(r) { return toNum_(r[0]) !== 0; });
        var abNZ = ac.filter(function(r) { return toNum_(r[1]) !== 0; });
        var acNZ = ac.filter(function(r) { return toNum_(r[2]) !== 0; });
        console.log('  [指定レンジ] AA36:AC59');
        console.log('    AA列(保険適正) 先頭3行: ' + JSON.stringify(ac.slice(0,3).map(function(r){return r[0];})));
        console.log('    AB列(矯正以外) 先頭3行: ' + JSON.stringify(ac.slice(0,3).map(function(r){return r[1];})));
        console.log('    AC列(矯正)    先頭3行: ' + JSON.stringify(ac.slice(0,3).map(function(r){return r[2];})));
        console.log('    AA列値あり: ' + aaNZ.length + '/24, AB: ' + abNZ.length + '/24, AC: ' + acNZ.length + '/24');
      }

      // ---- 3. シート全体スキャン（どこに数値データがあるか）----
      var allVals  = sheet.getDataRange().getValues();
      var lastRow  = allVals.length;
      var lastCol  = allVals[0] ? allVals[0].length : 0;
      console.log('  [シート全体] ' + lastRow + '行 × ' + lastCol + '列');

      // 数値が入っている行・列の範囲を検出（先頭30行 × 先頭30列）
      var scanRows = Math.min(lastRow, 70);
      var scanCols = Math.min(lastCol, 35);
      var colsWithData = {};
      for (var r = 0; r < scanRows; r++) {
        for (var c = 0; c < scanCols; c++) {
          var v = allVals[r] ? allVals[r][c] : '';
          if (v !== '' && v !== null && v !== 0 && toNum_(v) !== 0) {
            if (!colsWithData[c]) colsWithData[c] = { rows: [], sample: null };
            colsWithData[c].rows.push(r + 1);
            if (!colsWithData[c].sample) colsWithData[c].sample = v;
          }
        }
      }

      // 列番号 → 列名（A,B,...,Z,AA,...）に変換
      function colName(i) {
        if (i < 26) return String.fromCharCode(65 + i);
        return String.fromCharCode(64 + Math.floor(i/26)) + String.fromCharCode(65 + (i%26));
      }

      var colSummary = Object.keys(colsWithData).map(function(c) {
        var ci = parseInt(c);
        var rows = colsWithData[c].rows;
        var range = rows[0] + '〜' + rows[rows.length-1] + '行(' + rows.length + '件)';
        return colName(ci) + '列:' + range + ' 例=' + colsWithData[c].sample;
      });
      console.log('  [数値のある列] ' + (colSummary.length ? colSummary.join(' / ') : '（なし）'));

    } catch(e) {
      console.log('  エラー: ' + e.message);
    }
  });

  console.log('');
  console.log('=== 調査完了 ===');
  console.log('「値あり: 0/24」の場合 → 指定した行・列にデータが存在しない');
  console.log('「数値のある列」を確認して、実際のデータ位置を教えてください');
}

/**
 * その他Dr（木下・野田・赤井・廣田）のシート構造を詳しく調べる
 * GASエディタから手動実行 → ログで確認
 */
function debug_checkOtherDrSheets() {
  var targetNames = ['木下', '野田', '赤井', '廣田'];
  var ss = SpreadsheetApp.openById(DR_SPREADSHEET_ID);

  // 実際のシート名から対象を探す（部分一致も考慮）
  var allSheets = ss.getSheets().filter(function(s) { return !isExcludedSheet_(s, 'dr'); });

  targetNames.forEach(function(target) {
    var sheet = allSheets.find(function(s) { return s.getName().indexOf(target) !== -1; });
    if (!sheet) {
      console.log('【' + target + '】シートが見つかりません');
      return;
    }

    var name = sheet.getName();
    console.log('');
    console.log('━━━ ' + name + ' ━━━');

    // シート全体のサイズ
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    console.log('最終行: ' + lastRow + ', 最終列: ' + lastCol + ' (' + colName_(lastCol - 1) + '列)');

    // 先頭5行の構造を確認
    var top5 = sheet.getRange(1, 1, Math.min(5, lastRow), Math.min(lastCol, 30)).getValues();
    top5.forEach(function(row, i) {
      var nonEmpty = row.map(function(v, ci) { return v !== '' ? colName_(ci) + ':' + v : null; }).filter(Boolean);
      console.log('行' + (i+1) + ': ' + nonEmpty.slice(0, 8).join(', '));
    });

    // 行3のデータ（最初のデータ行）
    if (lastRow >= 3) {
      var row3 = sheet.getRange(3, 1, 1, Math.min(lastCol, 30)).getValues()[0];
      console.log('行3 全列: ' + row3.map(function(v, i) { return v !== '' && v !== 0 ? colName_(i) + '=' + v : null; }).filter(Boolean).join(', '));
    }

    // AA36:AC59 の確認（指定された範囲）
    if (lastRow >= 36 && lastCol >= 27) {
      var acRange = sheet.getRange('AA36:AC59').getValues();
      var hasData = acRange.filter(function(r) { return r[0] !== '' || r[1] !== '' || r[2] !== ''; });
      console.log('AA36:AC59 に値のある行数: ' + hasData.length + '/24');
      if (hasData.length > 0) {
        console.log('  先頭3行: ' + JSON.stringify(hasData.slice(0, 3)));
      }
    } else {
      console.log('AA列(' + lastCol + '列まで) または36行目が存在しない → AA36:AC59 は範囲外');
    }

    // V列(21)・W列(22) の確認（院長と同じ列）
    if (lastCol >= 22) {
      var vwRange = sheet.getRange('V3:W26').getValues();
      var vwData = vwRange.filter(function(r) { return toNum_(r[0]) !== 0 || toNum_(r[1]) !== 0; });
      console.log('V3:W26（院長と同じ列）に値のある行数: ' + vwData.length + '/24');
      if (vwData.length > 0) {
        console.log('  先頭: V=' + vwData[0][0] + ' W=' + vwData[0][1]);
      }
    }
  });

  function colName_(i) {
    if (i < 26) return String.fromCharCode(65 + i);
    return String.fromCharCode(64 + Math.floor(i/26)) + String.fromCharCode(65 + (i%26));
  }
}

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

/**
 * ダッシュボードとサマリーの月別合計売上を比較する。
 * GASエディタから直接実行し、ログで差異を確認する。
 */
function debug_compareMonthlyTotal() {
  var type = 'dh';

  // キャッシュをバイパスして直接計算
  var id     = DH_SPREADSHEET_ID;
  var ss     = SpreadsheetApp.openById(id);
  var sheets = ss.getSheets().filter(function(s) { return !isExcludedSheet_(s, type); });

  // --- ダッシュボードパス（getAllStaffAllMonths と同じ処理）---
  var dashMap = {}; // month -> [totalSales]
  // --- サマリーパス（getSummaryData と同じ処理）---
  var sumMap  = {}; // month -> [totalSales]

  sheets.forEach(function(sheet) {
    var name = sheet.getName();
    try {
      var allVals = sheet.getDataRange().getValues();
      if (allVals.length < 1) return;
      var colMap = buildColMapAuto_(allVals);
      var months = allVals
        .filter(function(row) { return isMonthValue_(row[0]); })
        .map(function(row) { return parseDataRow_(row, colMap, type); })
        .filter(hasData_);

      months.forEach(function(m) {
        // ダッシュボードパス：全月データを保持
        if (!dashMap[m.month]) dashMap[m.month] = [];
        dashMap[m.month].push({ name: name, val: m.totalSales || 0 });
        // サマリーパス：合計のみ
        if (!sumMap[m.month])  sumMap[m.month] = 0;
        sumMap[m.month] += (m.totalSales || 0);
      });
    } catch (e) {
      console.log('シート読み取りエラー:', name, e.message);
    }
  });

  // 月一覧を並べて比較
  var allMonths = Object.keys(dashMap).sort(function(a, b) { return a < b ? -1 : 1; });
  console.log('=== DH 月別合計売上 比較 ===');
  console.log('除外後スタッフシート数:', sheets.length);
  allMonths.forEach(function(month) {
    var dashTotal = dashMap[month].reduce(function(s, d) { return s + d.val; }, 0);
    var sumTotal  = Math.round(sumMap[month]);
    var diff      = dashTotal - sumTotal;
    console.log(month + ' | dashboard=' + dashTotal + ' | summary=' + sumTotal + ' | 差=' + diff);
    if (diff !== 0) {
      console.log('  内訳:', JSON.stringify(dashMap[month]));
    }
  });
  console.log('対象シート:', sheets.map(function(s) { return s.getName(); }).join(', '));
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
