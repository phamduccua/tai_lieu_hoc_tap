const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'users';

function collection() {
    return getDB().collection(COLLECTION);
}

// Gọi một lần khi khởi động server
async function ensureIndexes() {
    await collection().createIndex({ email: 1 }, { unique: true });
}

async function findByEmail(email) {
    return collection().findOne({ email: String(email).toLowerCase().trim() });
}

async function findById(id) {
    return collection().findOne({ _id: new ObjectId(id) });
}

async function create(user) {
    const result = await collection().insertOne(user);
    return { _id: result.insertedId, ...user };
}

async function update(id, data) {
    const result = await collection().findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: data },
        { returnDocument: 'after' }
    );
    return result;
}

async function removeById(id) {
    const result = await collection().deleteOne({ _id: new ObjectId(id) });
    return result.deletedCount > 0;
}

// Danh sách người dùng (cho admin), không trả các trường nhạy cảm
async function findAll({ search = '' } = {}) {
    const filter = search
        ? {
            $or: [
                { email: { $regex: search, $options: 'i' } },
                { name: { $regex: search, $options: 'i' } },
            ],
        }
        : {};
    return collection()
        .find(filter, { projection: { passwordHash: 0, verifyCodeHash: 0 } })
        .sort({ createdAt: -1 })
        .toArray();
}

module.exports = { ensureIndexes, findByEmail, findById, findAll, create, update, removeById };
