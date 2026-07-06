const { getDB } = require('../config/db_config');

const COLLECTION = 'activity_logs';

function collection() {
    return getDB().collection(COLLECTION);
}

async function ensureIndexes() {
    await collection().createIndex({ createdAt: -1 });
    await collection().createIndex({ userId: 1, createdAt: -1 });
    await collection().createIndex({ action: 1, createdAt: -1 });
}

async function create(log) {
    await collection().insertOne(log);
}

// Danh sách log mới nhất, lọc theo action / userId nếu có
async function findAll({ action, userId, limit = 100 } = {}) {
    const filter = {};
    if (action) filter.action = action;
    if (userId) filter.userId = String(userId);
    return collection()
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(Math.min(limit, 500))
        .toArray();
}

// Đếm log theo ngày + action trong N ngày gần nhất (cho biểu đồ thống kê)
async function countByDaySince(since) {
    return collection().aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
            $group: {
                _id: {
                    date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                    action: '$action',
                },
                count: { $sum: 1 },
            },
        },
        { $sort: { '_id.date': 1 } },
    ]).toArray();
}

async function countSince(action, since) {
    return collection().countDocuments({ action, createdAt: { $gte: since } });
}

module.exports = { ensureIndexes, create, findAll, countByDaySince, countSince };
