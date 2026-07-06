const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'documents';

function collection() {
    return getDB().collection(COLLECTION);
}

async function findAll(filter = {}, { limit = 0 } = {}) {
    const cursor = collection().find(filter).sort({ createdAt: -1 });
    if (limit) cursor.limit(limit);
    return cursor.toArray();
}

async function findById(id) {
    return collection().findOne({ _id: new ObjectId(id) });
}

async function create(document) {
    const result = await collection().insertOne(document);
    return { _id: result.insertedId, ...document };
}

async function remove(id) {
    const result = await collection().deleteOne({ _id: new ObjectId(id) });
    return result.deletedCount > 0;
}

// Tổng dung lượng (bytes) người dùng đã sử dụng
async function totalSizeByUser(userId) {
    const result = await collection().aggregate([
        { $match: { userId: String(userId) } },
        { $group: { _id: null, total: { $sum: '$size' } } },
    ]).toArray();
    return result.length > 0 ? result[0].total : 0;
}

module.exports = { findAll, findById, create, remove, totalSizeByUser };
