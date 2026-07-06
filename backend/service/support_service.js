const supportRepository = require('../repository/support_repository');
const userRepository = require('../repository/user_repository');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

function validateContent(content) {
    const text = String(content || '').trim();
    if (!text) throw new ServiceError('Nội dung tin nhắn không được để trống', 400);
    if (text.length > 2000) throw new ServiceError('Tin nhắn tối đa 2000 ký tự', 400);
    return text;
}

// Người dùng gửi tin cho admin
async function userSend(userId, content) {
    const text = validateContent(content);
    return supportRepository.create({
        userId: String(userId),
        sender: 'user',
        content: text,
        readByAdmin: false,
        readByUser: true,
        createdAt: new Date(),
    });
}

// Admin trả lời trong thread của một user
async function adminSend(targetUserId, content) {
    const text = validateContent(content);
    const user = await userRepository.findById(targetUserId);
    if (!user) throw new ServiceError('Không tìm thấy người dùng', 404);

    return supportRepository.create({
        userId: String(targetUserId),
        sender: 'admin',
        content: text,
        readByAdmin: true,
        readByUser: false,
        createdAt: new Date(),
    });
}

// Lấy hội thoại; reader = 'user' | 'admin' để đánh dấu đã đọc phía tương ứng
async function getMessages(userId, reader) {
    const messages = await supportRepository.findByUser(userId);
    await supportRepository.markRead(userId, reader);
    return messages;
}

// Danh sách thread cho admin, gắn kèm tên/email người dùng
async function getThreads() {
    const threads = await supportRepository.findThreads();
    const result = [];
    for (const thread of threads) {
        const user = await userRepository.findById(thread._id).catch(() => null);
        result.push({
            userId: thread._id,
            userName: user?.name || 'Không rõ',
            userEmail: user?.email || '',
            lastMessage: thread.lastMessage,
            lastSender: thread.lastSender,
            lastAt: thread.lastAt,
            unreadByAdmin: thread.unreadByAdmin,
        });
    }
    return result;
}

async function getUnreadCount(userId) {
    return supportRepository.countUnreadForUser(userId);
}

module.exports = { userSend, adminSend, getMessages, getThreads, getUnreadCount, ServiceError };
