// ================================================================
// Tomosche 設定
// auth-guard.js より前に読み込むこと
// ================================================================
const APP_VERSION = '1.2.0.0';
const APP_NAME = 'Tomosche';

// LIFF ID はドメインごとに切り替える
//   本番（tomosche.com）    : 本番用 LIFF アプリ
//   それ以外（web.app / プレビュー）: テスト用 LIFF アプリ
const LIFF_IDS = {
    'tomosche.com': '2010384200-BS1cr2CR',
    'www.tomosche.com': '2010384200-BS1cr2CR'
};
const TEST_LIFF_ID = 'ここにテスト用LIFFアプリのLIFF IDを入れる';

function getLiffId() {
    return LIFF_IDS[location.hostname] || TEST_LIFF_ID;
}

function getVersion() { return APP_VERSION; }
function getFullVersion() { return APP_NAME + ' v' + APP_VERSION; }
