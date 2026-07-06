const activityLogRepository = require('../repository/activity_log_repository');

// Ghi log hoạt động (fire-and-forget: lỗi ghi log không được làm hỏng request chính).
// action theo dạng "nhóm.hành_động", ví dụ: auth.login, document.upload, chat.message
function logActivity(userId, action, detail = '', metadata = null) {
    activityLogRepository
        .create({
            userId: userId ? String(userId) : null,
            action,
            detail: String(detail || ''),
            metadata: metadata || null,
            createdAt: new Date(),
        })
        .catch((err) => console.error('Ghi log thất bại:', err.message));
}

module.exports = { logActivity };
