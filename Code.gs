// ============================================================
// Code.gs - エントリーポイント
// ============================================================

function doGet(e) {
  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('歯科クリニック実績分析システム')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// HTMLファイルのインクルード用
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
