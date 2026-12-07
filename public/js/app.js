// ================================================================
// Tomosche 共通の表示用ヘルパー
// escape.js より後に読み込むこと
// ================================================================

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 端末の日付で 'YYYY-MM-DD'
function localDateStr(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// '14:05' → '2:05 PM'
function formatTime12(timeStr) {
    if (!timeStr) return '--:--';
    const [h, m] = timeStr.split(':');
    let hour = parseInt(h, 10);
    if (isNaN(hour)) return '--:--';
    const ampm = hour >= 12 ? 'PM' : 'AM';
    hour = hour % 12 || 12;
    return `${hour}:${m || '00'} ${ampm}`;
}

// 12時間表記の選択値 → '14:05'
function to24h(hour, minute, ampm) {
    let h = parseInt(hour, 10);
    if (isNaN(h)) h = 9;
    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// https の画像URLだけを許可する
function safeImageUrl(url) {
    return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

// アイコン（画像があれば画像、なければ頭文字）の HTML
function avatarHtml(name, pictureUrl) {
    const url = safeImageUrl(pictureUrl);
    if (url) return `<img src="${escapeHtml(url)}" alt="" />`;
    const initial = (String(name || '?').charAt(0) || '?').toUpperCase();
    return `<span>${escapeHtml(initial)}</span>`;
}

// 約束（friendEvents）の状態表示
//   ev は api.listFriendEvents() などが返す値（isMine / partnerName を含む）
function friendEventStatus(ev) {
    switch (ev.status) {
        case 'approved': return { label: 'Confirmed', cls: 'confirmed' };
        case 'pending': return ev.isMine
            ? { label: 'Waiting for reply', cls: 'pending' }
            : { label: 'Needs your reply', cls: 'pending' };
        case 'rejected': return { label: 'Declined', cls: 'muted' };
        case 'cancelled': return { label: 'Cancelled', cls: 'muted' };
        default: return { label: ev.status || '', cls: 'muted' };
    }
}

// 約束に対してできる操作（ボタン）の一覧
//   past: 日付が過ぎているか
function friendEventActions(ev, past) {
    if (ev.status === 'pending') {
        if (ev.isMine) return [{ action: 'withdraw', label: 'Withdraw', color: '#999' }];
        if (past) return [{ action: 'decline', label: 'Decline', color: '#e53935' }];
        return [
            { action: 'accept', label: 'Accept', color: '#06C755' },
            { action: 'decline', label: 'Decline', color: '#e53935' }
        ];
    }
    if (ev.status === 'approved' && !past) {
        return [{ action: 'cancel', label: 'Cancel', color: '#ff9800' }];
    }
    return [];
}

function friendEventActionButtons(ev, past) {
    return friendEventActions(ev, past).map(a =>
        `<button type="button" class="fe-action" data-fe-action="${a.action}" data-fe-id="${escapeHtml(ev.id)}"
            style="padding:4px 12px;border:none;border-radius:999px;background:${a.color};color:#fff;font-size:12px;font-weight:600;cursor:pointer;">${a.label}</button>`
    ).join('');
}

// ボタンが押されたときの処理（確認ダイアログ付き）。実行したら true を返す
async function runFriendEventAction(api, action, id, title) {
    const name = title ? `"${title}"` : 'this plan';
    const steps = {
        accept: { ask: `Accept ${name}?`, run: () => api.respondFriendEvent(id, true) },
        decline: { ask: `Decline ${name}?`, run: () => api.respondFriendEvent(id, false) },
        cancel: { ask: `Cancel ${name}?\nYour friend will see it as cancelled.`, run: () => api.cancelFriendEvent(id) },
        withdraw: { ask: `Withdraw your request ${name}?`, run: () => api.withdrawFriendEvent(id) }
    };
    const step = steps[action];
    if (!step || !confirm(step.ask)) return false;
    try {
        await step.run();
        return true;
    } catch (e) {
        console.error('Friend event action error:', e);
        alert('Failed. Please reload and try again.');
        return false;
    }
}

// ログアウト：LINE と Firebase の両方からログアウトして専用ページへ
async function logout() {
    try {
        const api = await window.appReady;
        if (api) await api.signOutFirebase();
    } catch (e) {
        console.warn('Firebase sign-out error:', e);
    }
    clearAppCache();
    if (typeof liff !== 'undefined' && liff.isLoggedIn()) liff.logout();
    window.location.href = '/logout.html';
}
