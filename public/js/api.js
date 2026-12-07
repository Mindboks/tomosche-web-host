// ================================================================
// Tomosche データ操作（Firebase の初期化と Firestore の読み書きを一元化）
// auth-guard.js が読み込み、各ページには window.appReady で渡される。
//   const api = await window.appReady;  if (!api) return;
// ================================================================

import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-app.js';
import { getAuth, signInWithCustomToken, signOut } from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-auth.js';
import {
    getFirestore, collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc,
    query, where, limit, writeBatch, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.17.1/firebase-firestore.js';

const firebaseConfig = {
    apiKey: 'AIzaSyAutsnScMxkcm6UXv0vhLs6hVDY_rxhLP0',
    authDomain: 'tomoche.firebaseapp.com',
    projectId: 'tomoche',
    storageBucket: 'tomoche.firebasestorage.app',
    messagingSenderId: '687415158427',
    appId: '1:687415158427:web:1efc4417146176da74c83e'
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// ------------------------------------------------------------
// ログイン
// ------------------------------------------------------------
export async function waitForAuth() {
    await auth.authStateReady();
    return auth.currentUser;
}

export function signInWithToken(token) {
    return signInWithCustomToken(auth, token);
}

export function signOutFirebase() {
    return signOut(auth);
}

export function uid() {
    return auth.currentUser ? auth.currentUser.uid : null;
}

function me() {
    const u = uid();
    if (!u) throw new Error('Not signed in');
    return u;
}

function pairId(a, b) {
    return a < b ? `${a}_${b}` : `${b}_${a}`;
}

// ------------------------------------------------------------
// ユーザー情報（本人と友達だけ読める）
// ------------------------------------------------------------
async function getProfile(userId) {
    try {
        const snap = await getDoc(doc(db, 'users', userId));
        if (!snap.exists()) return null;
        const d = snap.data();
        return { uid: userId, displayName: d.displayName || 'Friend', pictureUrl: d.pictureUrl ?? null };
    } catch (e) {
        return null;
    }
}

export async function getMyProfile() {
    const p = await getProfile(me());
    if (!p) throw new Error('Profile not found. Please reopen the app.');
    return p;
}

// ------------------------------------------------------------
// 友達
// ------------------------------------------------------------
export async function listFriends() {
    const myUid = me();
    const snap = await getDocs(query(collection(db, 'friendships'), where('users', 'array-contains', myUid)));
    const others = snap.docs.map(d => d.data().users.find(u => u !== myUid)).filter(Boolean);
    const friends = await Promise.all(others.map(async u =>
        (await getProfile(u)) || { uid: u, displayName: 'Friend', pictureUrl: null }
    ));
    friends.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return friends;
}

// 友達解除：友達関係と、2人の間の友達申請をまとめて削除する
// （申請が残っていると、再び友達になるときに申請を送り直せないため）
export async function unfriend(friendUid) {
    const myUid = me();
    const batch = writeBatch(db);
    batch.delete(doc(db, 'friendships', pairId(myUid, friendUid)));
    batch.delete(doc(db, 'friendRequests', `${myUid}_${friendUid}`));
    batch.delete(doc(db, 'friendRequests', `${friendUid}_${myUid}`));
    await batch.commit();
}

// ------------------------------------------------------------
// 招待コード（QR / 招待リンク）
// ------------------------------------------------------------
function randomCode() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function isValidInviteCode(code) {
    return typeof code === 'string' && /^[0-9a-f]{32}$/.test(code);
}

export async function getOrCreateMyInvite() {
    const myUid = me();
    const profile = await getMyProfile();
    const snap = await getDocs(query(collection(db, 'invites'), where('ownerId', '==', myUid), limit(1)));
    if (!snap.empty) {
        const d = snap.docs[0];
        const data = d.data();
        if (data.ownerName !== profile.displayName || data.ownerPicture !== profile.pictureUrl) {
            await updateDoc(d.ref, { ownerName: profile.displayName, ownerPicture: profile.pictureUrl });
        }
        return d.id;
    }
    const code = randomCode();
    await setDoc(doc(db, 'invites', code), {
        ownerId: myUid,
        ownerName: profile.displayName,
        ownerPicture: profile.pictureUrl,
        createdAt: serverTimestamp()
    });
    return code;
}

// QRコードを作り直す（古いQR・リンクは使えなくなる）
export async function resetMyInvite() {
    const snap = await getDocs(query(collection(db, 'invites'), where('ownerId', '==', me())));
    await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
    return getOrCreateMyInvite();
}

export async function getInvite(code) {
    if (!isValidInviteCode(code)) return null;
    const snap = await getDoc(doc(db, 'invites', code));
    return snap.exists() ? { code, ...snap.data() } : null;
}

// ------------------------------------------------------------
// 友達申請（friendRequests）
// ------------------------------------------------------------
// 戻り値 result: 'sent' | 'pending' | 'already' | 'approved' | 'self'
export async function sendFriendRequest(invite) {
    const myUid = me();
    const to = invite.ownerId;
    if (to === myUid) return { result: 'self' };

    const friendship = await getDoc(doc(db, 'friendships', pairId(myUid, to)));
    if (friendship.exists()) return { result: 'already' };

    // 相手からの申請がすでに届いていれば、それを承認して友達になる
    const reverse = await getDoc(doc(db, 'friendRequests', `${to}_${myUid}`));
    if (reverse.exists() && reverse.data().status === 'pending') {
        await respondFriendRequest(to, true);
        return { result: 'approved' };
    }

    const ref = doc(db, 'friendRequests', `${myUid}_${to}`);
    const mine = await getDoc(ref);
    if (mine.exists()) {
        if (mine.data().status === 'pending') return { result: 'pending' };
        await deleteDoc(ref); // 断られた・解除済みの古い申請は消してから送り直す
    }

    const profile = await getMyProfile();
    await setDoc(ref, {
        fromUserId: myUid,
        toUserId: to,
        fromName: profile.displayName,
        fromPicture: profile.pictureUrl,
        inviteCode: invite.code,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
    return { result: 'sent' };
}

export async function listIncomingFriendRequests() {
    const snap = await getDocs(query(collection(db, 'friendRequests'),
        where('toUserId', '==', me()), where('status', '==', 'pending')));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function listOutgoingFriendRequests() {
    const snap = await getDocs(query(collection(db, 'friendRequests'),
        where('fromUserId', '==', me()), where('status', '==', 'pending')));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// 承認：申請の更新と友達関係の作成を1回でまとめて行う
export async function respondFriendRequest(fromUid, approve) {
    const myUid = me();
    const batch = writeBatch(db);
    batch.update(doc(db, 'friendRequests', `${fromUid}_${myUid}`), {
        status: approve ? 'approved' : 'rejected',
        updatedAt: serverTimestamp()
    });
    if (approve) {
        const users = [myUid, fromUid].sort();
        batch.set(doc(db, 'friendships', users.join('_')), { users, createdAt: serverTimestamp() });
    }
    await batch.commit();
}

export async function withdrawFriendRequest(toUid) {
    await deleteDoc(doc(db, 'friendRequests', `${me()}_${toUid}`));
}

// ------------------------------------------------------------
// 友達との約束（friendEvents）
// ------------------------------------------------------------
function toFriendEvent(d, myUid) {
    const data = d.data();
    const isMine = data.fromUserId === myUid;
    return {
        id: d.id,
        kind: 'friend',
        ...data,
        isMine,
        partnerUid: isMine ? data.toUserId : data.fromUserId,
        partnerName: isMine ? data.toName : data.fromName
    };
}

export async function sendFriendEvent({ friendUid, date, time, title, note }) {
    const myUid = me();
    const [profile, friend] = await Promise.all([getMyProfile(), getProfile(friendUid)]);
    if (!friend) throw new Error('Friend not found');
    await addDoc(collection(db, 'friendEvents'), {
        fromUserId: myUid,
        toUserId: friendUid,
        users: [myUid, friendUid],
        fromName: profile.displayName,
        toName: friend.displayName,
        date,
        time,
        title,
        note: note || '',
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
}

// 自分が関わる約束（期間指定は任意。'YYYY-MM-DD' 形式）
export async function listFriendEvents({ from, to } = {}) {
    const myUid = me();
    const conds = [where('users', 'array-contains', myUid)];
    if (from) conds.push(where('date', '>=', from));
    if (to) conds.push(where('date', '<=', to));
    const snap = await getDocs(query(collection(db, 'friendEvents'), ...conds));
    return snap.docs.map(d => toFriendEvent(d, myUid));
}

export async function listIncomingEventRequests() {
    const myUid = me();
    const snap = await getDocs(query(collection(db, 'friendEvents'),
        where('toUserId', '==', myUid), where('status', '==', 'pending')));
    return snap.docs.map(d => toFriendEvent(d, myUid));
}

export function respondFriendEvent(id, approve) {
    return updateDoc(doc(db, 'friendEvents', id), {
        status: approve ? 'approved' : 'rejected',
        updatedAt: serverTimestamp()
    });
}

export function cancelFriendEvent(id) {
    return updateDoc(doc(db, 'friendEvents', id), {
        status: 'cancelled',
        cancelledBy: me(),
        updatedAt: serverTimestamp()
    });
}

// 返事が来る前の申請を取り消す
export function withdrawFriendEvent(id) {
    return deleteDoc(doc(db, 'friendEvents', id));
}

// ------------------------------------------------------------
// 自分だけの予定（events）
// ------------------------------------------------------------
export async function listMyEvents({ from, to } = {}) {
    const conds = [where('userId', '==', me())];
    if (from) conds.push(where('date', '>=', from));
    if (to) conds.push(where('date', '<=', to));
    const snap = await getDocs(query(collection(db, 'events'), ...conds));
    return snap.docs.map(d => ({ id: d.id, kind: 'own', ...d.data() }));
}

// 予定を追加する（その日の既存の予定は消さない）
export async function addMyEvents(date, items) {
    const myUid = me();
    const batch = writeBatch(db);
    for (const item of items) {
        batch.set(doc(collection(db, 'events')), {
            userId: myUid,
            date,
            time: item.time,
            title: item.title,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    }
    await batch.commit();
}

export function deleteMyEvent(id) {
    return deleteDoc(doc(db, 'events', id));
}

// ------------------------------------------------------------
// フィードバック（1日1件。日付は日本時間）
// ------------------------------------------------------------
export async function sendFeedback(message) {
    const myUid = me();
    const t = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const key = `${t.getUTCFullYear()}-${t.getUTCMonth() + 1}-${t.getUTCDate()}`;
    try {
        await setDoc(doc(db, 'feedback', `${myUid}_${key}`), {
            userId: myUid,
            message,
            createdAt: serverTimestamp()
        });
    } catch (e) {
        if (e && e.code === 'permission-denied') {
            const err = new Error('You have already sent feedback today.');
            err.code = 'already-sent';
            throw err;
        }
        throw e;
    }
}
