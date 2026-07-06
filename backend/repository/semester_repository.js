const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'semesters';

function collection() {
    return getDB().collection(COLLECTION);
}

async function findAll(filter = {}) {
    return collection().find(filter).sort({ createdAt: -1 }).toArray();
}

async function findById(id) {
    return collection().findOne({ _id: new ObjectId(id) });
}

async function create(semester) {
    const result = await collection().insertOne(semester);
    return { _id: result.insertedId, ...semester };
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

// Bỏ cờ "kỳ hiện tại" ở tất cả học kỳ (trừ exceptId nếu có).
// Dùng để đảm bảo chỉ có duy nhất một học kỳ là kỳ hiện tại.
async function clearCurrent(exceptId = null) {
    const filter = { isCurrent: true };
    if (exceptId) filter._id = { $ne: new ObjectId(exceptId) };
    await collection().updateMany(filter, { $set: { isCurrent: false } });
}

async function findCurrent() {
    return collection().findOne({ isCurrent: true });
}

module.exports = { findAll, findById, create, update, remove, clearCurrent, findCurrent };
