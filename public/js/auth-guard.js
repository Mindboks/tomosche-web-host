// ================================================================
// 認証ガード（全ページ共通）
// 1. LIFF 初期化・LINE ログイン確認
// 2. Firebase にサインイン済みで、同じ LINE ユーザーなら Cloud Functions を呼ばない
// 3. まだなら LINE IDトークンを /api/verifyLineToken に送ってサインイン
//
// 各ページでは次のように使う：
//   const api = await window.appReady;   // js/api.js（失敗時は null）
//   if (!api) return;
//
// 速く表示するための工夫
//   - ページは隠さずにすぐ表示し、前回のデータ（端末に保存した分）を先に出す
//   - LINE の初期化と Firebase の読み込みを同時に進める
// ================================================================

const AUTH_RETRY_KEY = 'tomosche_auth_retry_count';
const LAST_UID_KEY = 'tomosche_last_uid';
const CACHE_PREFIX = 'tomosche_cache_';

// ------------------------------------------------------------
// 端末に保存する前回のデータ（ログイン中のユーザーごと）
// ------------------------------------------------------------
function cacheStorageKey(key) {
    const u = localStorage.getItem(LAST_UID_KEY);
    return u ? CACHE_PREFIX + u + '_' + key : null;
}
function readCache(key) {
    try {
        const k = cacheStorageKey(key);
        const v = k && localStorage.getItem(k);
        return v ? JSON.parse(v) : null;
    } catch (e) {
        return null;
    }
}
function writeCache(key, data) {
    try {
        const k = cacheStorageKey(key);
        if (k) localStorage.setItem(k, JSON.stringify(data));
    } catch (e) {
        // 容量オーバーなどは無視（次回また取得するだけ）
    }
}
function clearAppCache() {
    Object.keys(localStorage)
        .filter(k => k.startsWith(CACHE_PREFIX) || k === LAST_UID_KEY)
        .forEach(k => localStorage.removeItem(k));
}

// LINE から招待リンクなどで開いたときは、まずトップを経由して目的のページへ移る。
// その途中のトップ画面は見せない
if (new URLSearchParams(location.search).has('liff.state')) {
    document.documentElement.style.visibility = 'hidden';
}

// 前回のプロフィールで仮表示（LINE の確認が終わったら置き換える）
window.currentUser = readCache('me');

// 通信先へ先につないでおく
['https://www.gstatic.com', 'https://firestore.googleapis.com', 'https://api.line.me'].forEach(href => {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    link.crossOrigin = '';
    document.head.appendChild(link);
});

// Firebase の部品は LINE の初期化を待たずに読み込み始める
const apiModulePromise = import('/js/api.js');
const firebaseUserPromise = apiModulePromise.then(api => api.waitForAuth());
// 失敗は requireAuth の中で扱う（ここでは未処理エラーにしない）
firebaseUserPromise.catch(() => {});

function authRetryCount() {
    return parseInt(sessionStorage.getItem(AUTH_RETRY_KEY) || '0', 10);
}

function whenDomReady() {
    if (document.readyState !== 'loading') return Promise.resolve();
    return new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
}

async function showAuthError(message) {
    await whenDomReady();
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:20000;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;font-family:sans-serif;';
    const title = document.createElement('p');
    title.style.cssText = 'font-weight:700;font-size:16px;margin-bottom:8px;';
    title.textContent = 'Could not sign in';
    const detail = document.createElement('p');
    detail.style.cssText = 'font-size:13px;color:#888;margin-bottom:20px;';
    detail.textContent = message;
    const btn = document.createElement('button');
    btn.textContent = 'Try again';
    btn.style.cssText = 'background:#06C755;color:#fff;border:none;border-radius:999px;padding:10px 32px;font-weight:600;';
    btn.onclick = () => location.reload();
    box.append(title, detail, btn);
    document.body.appendChild(box);
    document.documentElement.style.visibility = 'visible';
}

async function requireAuth() {
    // ---------------------------------------------------------
    // ステップ1：LINE ログイン
    // ---------------------------------------------------------
    try {
        await liff.init({ liffId: getLiffId() });
    } catch (err) {
        console.error('LIFF init error:', err);
        await showAuthError('LINE login is not available. Please open Tomosche from LINE.');
        return null;
    }
    // 移動先が同じページだった場合などに備え、少し待っても移動しなければ表示する
    if (document.documentElement.style.visibility === 'hidden') {
        setTimeout(() => { document.documentElement.style.visibility = 'visible'; }, 1000);
    }

    if (!liff.isLoggedIn()) {
        liff.login({ redirectUri: location.href });
        return null;
    }

    const decoded = liff.getDecodedIDToken();
    if (decoded) {
        window.currentUser = { userId: decoded.sub, displayName: decoded.name || 'LINE User', pictureUrl: decoded.picture || null };
    } else {
        const profile = await liff.getProfile();
        window.currentUser = { userId: profile.userId, displayName: profile.displayName, pictureUrl: profile.pictureUrl || null };
    }
    // 別の LINE アカウントに変わっていたら、前のアカウントの保存データを消す
    if (localStorage.getItem(LAST_UID_KEY) !== window.currentUser.userId) {
        clearAppCache();
        localStorage.setItem(LAST_UID_KEY, window.currentUser.userId);
    }
    writeCache('me', window.currentUser);

    // ---------------------------------------------------------
    // ステップ2：Firebase（サインイン済みなら Cloud Functions を省略）
    // ---------------------------------------------------------
    try {
        const api = await apiModulePromise;
        const fbUser = await firebaseUserPromise;
        // 名前・アイコンの更新のため、Cloud Functions は1日1回は通す
        const syncKey = 'tomosche_profile_synced_' + window.currentUser.userId;
        const syncedRecently = Date.now() - parseInt(localStorage.getItem(syncKey) || '0', 10) < 24 * 60 * 60 * 1000;
        if (fbUser && fbUser.uid === window.currentUser.userId && syncedRecently) {
            sessionStorage.removeItem(AUTH_RETRY_KEY);
            return api;
        }

        const idToken = liff.getIDToken();
        if (!idToken) throw new Error('LINE ID token is missing');

        const res = await fetch('/api/verifyLineToken', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken })
        });

        if (!res.ok) {
            const text = await res.text().catch(() => '');
            // LINE のトークン期限切れ → ログインし直す（3回まで）
            if (res.status === 401 && text.includes('expired') && authRetryCount() < 3) {
                sessionStorage.setItem(AUTH_RETRY_KEY, String(authRetryCount() + 1));
                liff.logout();
                liff.login({ redirectUri: location.href });
                return null;
            }
            throw new Error(`Sign-in failed (${res.status})`);
        }

        const { firebaseToken } = await res.json();
        await api.signInWithToken(firebaseToken);
        localStorage.setItem(syncKey, String(Date.now()));
        sessionStorage.removeItem(AUTH_RETRY_KEY);
        return api;
    } catch (err) {
        console.error('Firebase sign-in error:', err);
        await showAuthError(err.message || 'Unknown error');
        return null;
    }
}

window.appReady = requireAuth();
// 旧コードとの互換（true / false）
window.liffReadyPromise = window.appReady.then(api => !!api);
