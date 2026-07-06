const crypto = require('crypto');
const { getDB } = require('../config/db_config');

const COLLECTION = 'token_blacklist';

function collection() {
    return getDB().collection(COLLECTION);
}

// TTL index: MongoDB tự xoá bản ghi khi token hết hạn, blacklist không phình to
async function ensureIndexes() {
    await collection().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await collection().createIndex({ tokenHash: 1 }, { unique: true });
}

// Lưu hash thay vì token gốc để lộ DB cũng không lộ token
function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

async function add(token, expiresAt) {
    try {
        await collection().insertOne({
            tokenHash: hashToken(token),
            expiresAt,
            createdAt: new Date(),
        });
    } catch (err) {
        if (err.code !== 11000) throw err; // logout 2 lần cùng token thì bỏ qua
    }
}

async function isBlacklisted(token) {
    const found = await collection().findOne({ tokenHash: hashToken(token) });
    return !!found;
}

module.exports = { ensureIndexes, add, isBlacklisted };
