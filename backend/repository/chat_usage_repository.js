const { getDB } = require('../config/db_config');

const COLLECTION = 'chat_usage';

function collection() {
    return getDB().collection(COLLECTION);
}

async function ensureIndexes() {
    await collection().createIndex({ userId: 1, date: 1 }, { unique: true });
}

// Ngày theo giờ máy chủ, dạng YYYY-MM-DD
function todayKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

// Số lượt đã dùng hôm nay
async function getTodayCount(userId) {
    const doc = await collection().findOne({ userId: String(userId), date: todayKey() });
    return doc ? doc.count : 0;
}

// Cộng 1 lượt cho hôm nay (tạo mới nếu chưa có)
async function incrementToday(userId) {
    await collection().updateOne(
        { userId: String(userId), date: todayKey() },
        { $inc: { count: 1 }, $setOnInsert: { createdAt: new Date() } },
        { upsert: true }
    );
}

module.exports = { ensureIndexes, getTodayCount, incrementToday };
