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

async function findById(id) {
    return collection().findOne({ _id: new ObjectId(id) });
}

async function create(subject) {
    const result = await collection().insertOne(subject);
    return { _id: result.insertedId, ...subject };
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

module.exports = { findAll, findById, create, update, remove };
