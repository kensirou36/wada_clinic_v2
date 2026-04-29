// ============================================================
// ChatService.gs - スプシデータを参照するチャットボット
//   Gemini Function Calling + Google Workspace サービスアカウント
// ============================================================

// Script Properties キー
const SA_EMAIL_KEY = 'SERVICE_ACCOUNT_EMAIL';
const SA_KEY_KEY   = 'SERVICE_ACCOUNT_PRIVATE_KEY';

// ============================================================
// 公開関数（フロントエンドから呼び出し）
// ============================================================

/**
 * チャットメッセージを処理してAIの回答を返す
 * @param {string} userMessage
 * @param {string} historyJson  [{role:'user'|'model', text:'...'}]
 * @returns {string} AIの回答テキスト
 */
function chatWithBot(userMessage, historyJson) {
  var apiKey = PropertiesService.getScriptProperties().getProperty(GEMINI_PROP_KEY);
  if (!apiKey) {
    throw new Error('Gemini APIキーが未設定です（スクリプトプロパティ: GEMINI_API_KEY）');
  }

  // userMessage の検証
  if (!userMessage || typeof userMessage !== 'string' || userMessage.trim() === '') {
    throw new Error('メッセージが空または無効です');
  }

  // 表示用履歴 → Gemini用フォーマットに変換（テキストターンのみ）
  // text が null/undefined/空 の場合は JSON.stringify で {} になりAPIエラーになるためフィルタする
  var displayHistory = historyJson ? JSON.parse(historyJson) : [];
  var contents = displayHistory
    .filter(function(m) {
      return m.text != null && String(m.text).trim().length > 0 &&
             (m.role === 'user' || m.role === 'model');
    })
    .map(function(m) {
      return { role: m.role, parts: [{ text: String(m.text) }] };
    });
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  var tools             = [buildToolDefinitions_()];
  var systemInstruction = buildSystemInstruction_();

  // Gemini とのやり取りループ（Function Calling 対応）
  for (var i = 0; i < 6; i++) {
    var response = UrlFetchApp.fetch(GEMINI_API_URL + '?key=' + apiKey, {
      method:      'POST',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        system_instruction: systemInstruction,
        contents:           contents,
        tools:              tools,
        generationConfig:   { temperature: 0.2, maxOutputTokens: 2048 }
      })
    });

    var result = JSON.parse(response.getContentText());
    if (result.error) {
      var debugInfo = ' [contents=' + contents.length + '件, contents[0].parts[0]=' +
        JSON.stringify(contents[0] && contents[0].parts && contents[0].parts[0]).slice(0, 80) + ']';
      throw new Error('Gemini APIエラー: ' + result.error.message + debugInfo);
    }

    var parts     = result.candidates[0].content.parts;
    var funcCalls = parts.filter(function(p) { return !!p.functionCall; });

    // function call なし → 最終テキスト回答
    if (!funcCalls.length) {
      var textPart = parts.find(function(p) { return !!p.text; });
      return textPart ? textPart.text : '回答を生成できませんでした。';
    }

    // モデルの応答をコンテキストに追加
    contents.push({ role: 'model', parts: parts });

    // 各ツールを実行して結果を返す
    var toolParts = funcCalls.map(function(p) {
      var toolResult;
      try {
        toolResult = dispatchTool_(p.functionCall.name, p.functionCall.args);
      } catch (e) {
        toolResult = { error: e.message };
      }
      return {
        functionResponse: {
          name:     p.functionCall.name,
          response: toolResult
        }
      };
    });

    contents.push({ role: 'user', parts: toolParts });
  }

  return 'ツール呼び出しが上限に達しました。別の質問をお試しください。';
}

// ============================================================
// ツール定義
// ============================================================

function buildToolDefinitions_() {
  return {
    functionDeclarations: [
      {
        name: 'get_staff_list',
        description: 'Dr（歯科医師）またはDH（歯科衛生士）の全スタッフ名一覧を取得する',
        parameters: {
          type: 'OBJECT',
          properties: {
            staff_type: {
              type: 'STRING',
              description: '"dr"（歯科医師）または"dh"（歯科衛生士）'
            }
          },
          required: ['staff_type']
        }
      },
      {
        name: 'get_staff_sheet_data',
        description: '特定スタッフのスプレッドシートをサービスアカウントでGoogle Sheets APIに直接アクセスして取得する。月次の売上・自費率・中断率・各種自費内訳などが含まれる。1人分の詳細データが必要なときに使う',
        parameters: {
          type: 'OBJECT',
          properties: {
            staff_name: { type: 'STRING', description: 'スタッフ名（シート名と一致）' },
            staff_type: { type: 'STRING', description: '"dr"または"dh"' }
          },
          required: ['staff_name', 'staff_type']
        }
      },
      {
        name: 'get_all_latest_data',
        description: '全スタッフの最新月の実績データを一括取得する。複数人の比較・ランキングなどに使う',
        parameters: {
          type: 'OBJECT',
          properties: {
            staff_type: { type: 'STRING', description: '"dr"または"dh"' }
          },
          required: ['staff_type']
        }
      },
      {
        name: 'get_clinic_monthly_summary',
        description: '院全体の月別集計データ（合計売上・平均自費率・平均中断率の推移）を取得する。月次トレンドや全体動向の把握に使う',
        parameters: {
          type: 'OBJECT',
          properties: {
            staff_type: { type: 'STRING', description: '"dr"または"dh"' }
          },
          required: ['staff_type']
        }
      }
    ]
  };
}

function buildSystemInstruction_() {
  return {
    parts: [{
      text: [
        'あなたは歯科クリニックの実績データを分析するアシスタントです。',
        'GoogleスプレッドシートにはDr（歯科医師）とDH（歯科衛生士）の月次実績が記録されています。',
        '必ずツールを呼び出してデータを取得してから回答してください。記憶や推測でデータを答えないでください。',
        '売上は円単位（例: 1,200,000円）、率はパーセント（例: 25.3%）で表示してください。',
        '回答は日本語で丁寧かつ簡潔にまとめてください。',
        '表やリスト形式を活用して見やすく整理してください。',
        '',
        '【スプレッドシートの構造に関する知識】',
        '保険適正割合・自費適正割合の場所について質問された場合は、以下を案内してください:',
        '「Dr 実績集計のスプレッドシートに記載されています。院長・副院長はV列・W列の行、その他のDrはAA列〜AC列の行を参照してください。」',
        '',
        '【売上データの更新タイミング】',
        '「売上データがわかる時は？」「いつデータが反映される？」など、データの確認タイミングを聞かれた場合は、以下のように説明してください:',
        '「Dr実績集計・DH実績集計スプレットシートに20日にデータが集まり、ひと月前の１日から売り上げデータが表記されます。（例　４月２０日に３月１日～３月３１日の売り上げが明記）」'
      ].join('\n')
    }]
  };
}

// ============================================================
// ツール実装
// ============================================================

function dispatchTool_(name, args) {
  switch (name) {
    case 'get_staff_list':
      return { names: getAllStaffNames(args.staff_type) };

    case 'get_staff_sheet_data':
      return readStaffSheetViaServiceAccount_(args.staff_name, args.staff_type);

    case 'get_all_latest_data':
      // functionResponse.response はオブジェクト(Struct)のみ対応、配列不可のためラップする
      return { data: JSON.parse(getLatestMonthAllStaff(args.staff_type)) };

    case 'get_clinic_monthly_summary':
      return { data: JSON.parse(getSummaryData(args.staff_type)) };

    default:
      throw new Error('不明なツール: ' + name);
  }
}

/**
 * サービスアカウントで Google Sheets API を直接呼び出してシートデータを取得する
 */
function readStaffSheetViaServiceAccount_(staffName, staffType) {
  var spreadsheetId = staffType === 'dr' ? DR_SPREADSHEET_ID : DH_SPREADSHEET_ID;
  var token         = getServiceAccountToken_();

  var range = encodeURIComponent(staffName + '!A1:Z200');
  var url   = 'https://sheets.googleapis.com/v4/spreadsheets/' + spreadsheetId
            + '/values/' + range;

  var resp = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });

  var data = JSON.parse(resp.getContentText());
  if (data.error) {
    throw new Error('Sheets APIエラー: ' + (data.error.message || JSON.stringify(data.error)));
  }

  var values = data.values || [];
  if (!values.length) return { staff_name: staffName, headers: [], rows: [] };

  return {
    staff_name: staffName,
    headers:    values[0],
    rows:       values.slice(1)
  };
}

// ============================================================
// サービスアカウント認証
// ============================================================

/**
 * サービスアカウントJWTでGoogleのOAuthアクセストークンを取得する。
 *
 * Script Properties に以下を設定してください:
 *   SERVICE_ACCOUNT_EMAIL       : サービスアカウントのメールアドレス
 *   SERVICE_ACCOUNT_PRIVATE_KEY : 秘密鍵（PEM形式、-----BEGIN PRIVATE KEY----- ヘッダー含む）
 *
 * 未設定の場合はスクリプト自身のOAuthトークンにフォールバックします（開発・テスト用）。
 */
function getServiceAccountToken_() {
  var props  = PropertiesService.getScriptProperties();
  var email  = props.getProperty(SA_EMAIL_KEY);
  var rawKey = props.getProperty(SA_KEY_KEY);

  if (!email || !rawKey) {
    return ScriptApp.getOAuthToken();
  }

  var now = Math.floor(Date.now() / 1000);

  var jwtHeader = Utilities.base64EncodeWebSafe(
    JSON.stringify({ alg: 'RS256', typ: 'JWT' })
  ).replace(/=+$/, '');

  var jwtPayload = Utilities.base64EncodeWebSafe(
    JSON.stringify({
      iss:   email,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud:   'https://oauth2.googleapis.com/token',
      exp:   now + 3600,
      iat:   now
    })
  ).replace(/=+$/, '');

  var signingInput = jwtHeader + '.' + jwtPayload;
  var signature    = Utilities.computeRsaSha256Signature(signingInput, rawKey);
  var jwt          = signingInput + '.' + Utilities.base64EncodeWebSafe(signature).replace(/=+$/, '');

  var tokenResp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method:      'POST',
    contentType: 'application/x-www-form-urlencoded',
    payload:     'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt,
    muteHttpExceptions: true
  });

  var tokenData = JSON.parse(tokenResp.getContentText());
  if (tokenData.error) {
    throw new Error(
      'サービスアカウント認証失敗: ' + (tokenData.error_description || tokenData.error)
    );
  }

  return tokenData.access_token;
}