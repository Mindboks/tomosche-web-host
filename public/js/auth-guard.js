// ================================================================
// 認証ガード（全ページ共通）
// 1. LIFF 初期化・LINE ログイン確認
// 2. Firebase にサインイン済みで、同じ LINE ユーザーなら Cloud Functions を呼ばない
// 3. まだなら LINE IDトークンを /api/verifyLineToken に送ってサインイン
//
// 各ページでは次のように使う：
//   const api = await window.appReady;   // js/api.js（失敗時は null）
//   if (!api) return;
// ================================================================

window.currentUser = null;
document.documentElement.style.visibility = 'hidden';

const AUTH_RETRY_KEY = 'tomosche_auth_retry_count';

function authRetryCount() {
    return parseInt(sessionStorage.getItem(AUTH_RETRY_KEY) || '0', 10);
}

function showPage() {
    document.documentElement.style.visibility = 'visible';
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
    showPage();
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

    // ---------------------------------------------------------
    // ステップ2：Firebase（サインイン済みなら Cloud Functions を省略）
    // ---------------------------------------------------------
    try {
        const api = await import('/js/api.js');
        const fbUser = await api.waitForAuth();
        // 名前・アイコンの更新のため、Cloud Functions は1日1回は通す
        const syncKey = 'tomosche_profile_synced_' + window.currentUser.userId;
        const syncedRecently = Date.now() - parseInt(localStorage.getItem(syncKey) || '0', 10) < 24 * 60 * 60 * 1000;
        if (fbUser && fbUser.uid === window.currentUser.userId && syncedRecently) {
            sessionStorage.removeItem(AUTH_RETRY_KEY);
            showPage();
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
        showPage();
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
