const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'semesters';

function collection() {
    return getDB().collection(COLLECTION);
}

async function findAll(filter = {}) {
    return collection().find(filter).sort({ createdAt: -1 }).toArray();
}

// Tạo query theo _id, gắn kèm userId để không truy cập được dữ liệu người khác
function scopedQuery(id, userId) {
    const query = { _id: new ObjectId(id) };
    if (userId) query.userId = String(userId);
    return query;
}

async function findById(id, userId) {
    return collection().findOne(scopedQuery(id, userId));
}

async function create(semester) {
    const result = await collection().insertOne(semester);
    return { _id: result.insertedId, ...semester };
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

// Bỏ cờ "kỳ hiện tại" ở tất cả học kỳ của user (trừ exceptId nếu có).
// Dùng để đảm bảo chỉ có duy nhất một học kỳ là kỳ hiện tại.
async function clearCurrent(userId, exceptId = null) {
    const filter = { isCurrent: true };
    if (userId) filter.userId = String(userId);
    if (exceptId) filter._id = { $ne: new ObjectId(exceptId) };
    await collection().updateMany(filter, { $set: { isCurrent: false } });
}

async function findCurrent(userId) {
    const filter = { isCurrent: true };
    if (userId) filter.userId = String(userId);
    return collection().findOne(filter);
}

module.exports = { findAll, findById, create, update, remove, clearCurrent, findCurrent };
