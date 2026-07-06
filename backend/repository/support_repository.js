const { ObjectId } = require('mongodb');
const { getDB } = require('../config/db_config');

const COLLECTION = 'support_messages';

function collection() {
    return getDB().collection(COLLECTION);
}

async function create(message) {
    const result = await collection().insertOne(message);
    return { _id: result.insertedId, ...message };
}

// Tin nhắn của một người dùng (một thread hỗ trợ = một userId)
async function findByUser(userId, { limit = 100 } = {}) {
    return collection()
        .find({ userId: String(userId) })
        .sort({ createdAt: 1 })
        .limit(limit)
        .toArray();
}

// Danh sách thread cho admin: mỗi user một dòng, kèm tin nhắn cuối và số tin chưa đọc
async function findThreads() {
    return collection().aggregate([
        { $sort: { createdAt: -1 } },
        {
            $group: {
                _id: '$userId',
                lastMessage: { $first: '$content' },
                lastSender: { $first: '$sender' },
                lastAt: { $first: '$createdAt' },
                unreadByAdmin: {
                    $sum: {
                        $cond: [
                            { $and: [{ $eq: ['$sender', 'user'] }, { $ne: ['$readByAdmin', true] }] },
                            1,
                            0,
                        ],
                    },
                },
            },
        },
        { $sort: { lastAt: -1 } },
    ]).toArray();
}

// Đánh dấu đã đọc: admin đọc tin của user hoặc ngược lại
async function markRead(userId, reader) {
    const field = reader === 'admin' ? 'readByAdmin' : 'readByUser';
    const sender = reader === 'admin' ? 'user' : 'admin';
    await collection().updateMany(
        { userId: String(userId), sender, [field]: { $ne: true } },
        { $set: { [field]: true } }
    );
}

// Số tin nhắn admin gửi mà user chưa đọc (hiện badge phía user)
async function countUnreadForUser(userId) {
    return collection().countDocuments({
        userId: String(userId),
        sender: 'admin',
        readByUser: { $ne: true },
    });
}

module.exports = { create, findByUser, findThreads, markRead, countUnreadForUser };
