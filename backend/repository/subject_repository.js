const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'subjects';

function collection() {
    return getDB().collection(COLLECTION);
}

async function findAll(filter = {}, { limit = 0 } = {}) {
    const cursor = collection().find(filter).sort({ createdAt: -1 });
    if (limit) cursor.limit(limit);
    return cursor.toArray();
}

// Query theo _id có gắn userId để không truy cập được môn của người khác
function scopedQuery(id, userId) {
    const query = { _id: new ObjectId(id) };
    if (userId) query.userId = String(userId);
    return query;
}

async function findById(id, userId) {
    return collection().findOne(scopedQuery(id, userId));
}

async function create(subject) {
    const result = await collection().insertOne(subject);
    return { _id: result.insertedId, ...subject };
}

async function update(id, data, userId) {
    const result = await collection().findOneAndUpdate(
        scopedQuery(id, userId),
        { $set: data },
        { returnDocument: 'after' }
    );
    return result;
}

async function remove(id, userId) {
    const result = await collection().deleteOne(scopedQuery(id, userId));
    return result.deletedCount > 0;
}

module.exports = { findAll, findById, create, update, remove };
