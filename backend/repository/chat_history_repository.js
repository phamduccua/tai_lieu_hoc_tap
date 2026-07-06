const { getDB } = require('../config/db_config');
const { ObjectId } = require('mongodb');

const COLLECTION = 'chat_conversations';

function collection() {
    return getDB().collection(COLLECTION);
}

async function ensureIndexes() {
    await collection().createIndex({ userId: 1, updatedAt: -1 });
}

// Tạo cuộc hội thoại mới, trả về conversationId
async function createConversation(userId, docId = null) {
    const doc = {
        userId: String(userId),
        docId: docId || null,
        title: '',
        summary: null,
        messages: [],
        messageCount: 0,
        lastSummarizedAt: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
    };
    const result = await collection().insertOne(doc);
    return result.insertedId.toString();
}

// Thêm tin nhắn vào cuộc hội thoại; cập nhật title nếu là tin đầu tiên
async function addMessage(conversationId, message) {
    const msg = {
        role: message.role,
        content: message.content,
        sources: message.sources || [],
        createdAt: new Date(),
    };

    const update = {
        $push: { messages: msg },
        $inc: { messageCount: 1 },
        $set: { updatedAt: new Date() },
    };

    // Lấy conversation để kiểm tra title
    const conv = await collection().findOne({ _id: new ObjectId(conversationId) });
    if (conv && !conv.title && message.role === 'user') {
        // Tự đặt title từ tin nhắn đầu tiên (cắt 80 ký tự)
        update.$set.title = message.content.slice(0, 80);
    }

    await collection().updateOne(
        { _id: new ObjectId(conversationId) },
        update,
    );
}

// Lấy cuộc hội thoại đầy đủ (kiểm tra userId để bảo mật)
async function getConversation(conversationId, userId) {
    return collection().findOne({
        _id: new ObjectId(conversationId),
        userId: String(userId),
    });
}

// Lấy cuộc hội thoại theo ID (không kiểm tra userId — dùng nội bộ cho tóm tắt)
async function getConversationById(conversationId) {
    return collection().findOne({ _id: new ObjectId(conversationId) });
}

// Danh sách cuộc hội thoại (phân trang), không trả messages để nhẹ
async function listConversations(userId, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const items = await collection()
        .find(
            { userId: String(userId) },
            { projection: { messages: 0, summary: 0 } },
        )
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray();

    const total = await collection().countDocuments({ userId: String(userId) });
    return { items, total, page, limit };
}

// Cập nhật tóm tắt hội thoại
async function updateSummary(conversationId, summary, lastIndex) {
    await collection().updateOne(
        { _id: new ObjectId(conversationId) },
        { $set: { summary, lastSummarizedAt: lastIndex, updatedAt: new Date() } },
    );
}

// Xoá cuộc hội thoại (kiểm tra userId)
async function deleteConversation(conversationId, userId) {
    const result = await collection().deleteOne({
        _id: new ObjectId(conversationId),
        userId: String(userId),
    });
    return result.deletedCount > 0;
}

module.exports = {
    ensureIndexes,
    createConversation,
    addMessage,
    getConversation,
    getConversationById,
    listConversations,
    updateSummary,
    deleteConversation,
};
