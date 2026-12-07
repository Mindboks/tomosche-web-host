// ================================================================
// Tomosche Cloud Functions
// ログイン（LINE IDトークン → Firebase カスタムトークン）だけを担当する。
// 友達申請・約束・予定・フィードバックはブラウザから直接 Firestore に書き、
// firestore.rules で守る。
// ================================================================

const { onRequest } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const admin = require('firebase-admin');

admin.initializeApp();
setGlobalOptions({ region: 'asia-northeast1', maxInstances: 10 });

// Firebase Hosting の /api/verifyLineToken から呼ばれる（同じドメインなので CORS 不要）
exports.verifyLineTokenV2 = onRequest(async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method Not Allowed' });
        return;
    }

    const idToken = req.body && req.body.idToken;
    if (!idToken || typeof idToken !== 'string') {
        res.status(400).json({ error: 'idToken is required' });
        return;
    }

    let lineUser;
    try {
        const response = await fetch('https://api.line.me/oauth2/v2.1/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                id_token: idToken,
                client_id: process.env.LINE_CHANNEL_ID
            })
        });
        lineUser = await response.json();
        if (!response.ok || !lineUser.sub) {
            const reason = lineUser.error_description || lineUser.error || `HTTP ${response.status}`;
            console.warn('LINE token verification failed:', reason);
            res.status(401).json({ error: 'LINE ID Token verification failed: ' + reason });
            return;
        }
    } catch (error) {
        console.error('LINE verify request error:', error);
        res.status(502).json({ error: 'Could not reach LINE' });
        return;
    }

    try {
        const uid = lineUser.sub;
        const displayName = String(lineUser.name || 'LINE User').slice(0, 100);
        const pictureUrl = typeof lineUser.picture === 'string' && lineUser.picture.startsWith('https://')
            ? lineUser.picture
            : null;

        // 名前・アイコンはログインのたびに LINE の最新の値に更新する
        const userRef = admin.firestore().collection('users').doc(uid);
        const now = admin.firestore.FieldValue.serverTimestamp();
        const snap = await userRef.get();
        const profile = { displayName, pictureUrl, updatedAt: now };
        if (!snap.exists) profile.createdAt = now;
        await userRef.set(profile, { merge: true });

        const customToken = await admin.auth().createCustomToken(uid);
        res.status(200).json({ firebaseToken: customToken });
    } catch (error) {
        console.error('Sign-in error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});
