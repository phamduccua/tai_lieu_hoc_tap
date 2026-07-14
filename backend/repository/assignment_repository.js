const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'assignments';

function collection() {
    return getDB().collection(COLLECTION);
}

async function findAll(filter = {}, { skip = 0, limit = 0 } = {}) {
    const cursor = collection().find(filter).sort({ dueDate: 1 });
    if (skip) cursor.skip(skip);
    if (limit) cursor.limit(limit);
    return cursor.toArray();
}

async function count(filter = {}) {
    return collection().countDocuments(filter);
}

// Query theo _id có gắn userId để không truy cập được bài tập của người khác
function scopedQuery(id, userId) {
    const query = { _id: new ObjectId(id) };
    if (userId) query.userId = String(userId);
    return query;
}

async function findById(id, userId) {
    return collection().findOne(scopedQuery(id, userId));
}

async function create(assignment) {
    const result = await collection().insertOne(assignment);
    return { _id: result.insertedId, ...assignment };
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

module.exports = { findAll, count, findById, create, update, remove };
