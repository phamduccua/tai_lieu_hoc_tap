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

async function findById(id) {
    return collection().findOne({ _id: new ObjectId(id) });
}

async function create(assignment) {
    const result = await collection().insertOne(assignment);
    return { _id: result.insertedId, ...assignment };
}

async function update(id, data) {
    const result = await collection().findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: data },
        { returnDocument: 'after' }
    );
    return result;
}

async function remove(id) {
    const result = await collection().deleteOne({ _id: new ObjectId(id) });
    return result.deletedCount > 0;
}

module.exports = { findAll, count, findById, create, update, remove };
