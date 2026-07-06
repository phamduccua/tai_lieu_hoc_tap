const express = require('express');
const supportService = require('../service/support_service');
const { emitSupportMessage } = require('../config/socket_config');
const { logActivity } = require('../service/log_service');
const { requireAuth, requireAdmin } = require('../middleware/auth_middleware');

const router = express.Router();

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// ===== Phía người dùng =====

// GET /support/messages - Hội thoại hỗ trợ của chính mình (đánh dấu đã đọc)
router.get('/messages', requireAuth, async (req, res) => {
    try {
        const messages = await supportService.getMessages(req.user.userId, 'user');
        res.json({ success: true, data: messages });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /support/messages - Gửi tin nhắn cho admin (body: content)
router.post('/messages', requireAuth, async (req, res) => {
    try {
        const message = await supportService.userSend(req.user.userId, req.body.content);
        emitSupportMessage(message); // đẩy realtime tới admin đang online
        logActivity(req.user.userId, 'support.message', 'Gửi tin nhắn hỗ trợ');
        res.status(201).json({ success: true, data: message });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /support/unread - Số tin admin gửi mà mình chưa đọc (hiện badge)
router.get('/unread', requireAuth, async (req, res) => {
    try {
        const count = await supportService.getUnreadCount(req.user.userId);
        res.json({ success: true, data: { count } });
    } catch (err) {
        handleError(res, err);
    }
});

// ===== Phía admin =====

// GET /support/admin/threads - Danh sách các cuộc hỗ trợ
router.get('/admin/threads', requireAuth, requireAdmin, async (req, res) => {
    try {
        const threads = await supportService.getThreads();
        res.json({ success: true, data: threads });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /support/admin/:userId/messages - Hội thoại với một người dùng
router.get('/admin/:userId/messages', requireAuth, requireAdmin, async (req, res) => {
    try {
        const messages = await supportService.getMessages(req.params.userId, 'admin');
        res.json({ success: true, data: messages });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /support/admin/:userId/messages - Admin trả lời (body: content)
router.post('/admin/:userId/messages', requireAuth, requireAdmin, async (req, res) => {
    try {
        const message = await supportService.adminSend(req.params.userId, req.body.content);
        emitSupportMessage(message); // đẩy realtime tới user đang online
        res.status(201).json({ success: true, data: message });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
