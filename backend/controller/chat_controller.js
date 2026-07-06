const express = require('express');
const chatService = require('../service/chat_service');
const { logActivity } = require('../service/log_service');
const { requireAuth } = require('../middleware/auth_middleware');

const router = express.Router();

// POST /chat/stream - Chat với AI, trả lời dạng SSE stream
// Body: { message, docId?, conversationId? }
// Response (text/event-stream):
//   event: sources  → danh sách nguồn trích dẫn (đã gộp trùng) + conversationId
//   data: {"delta": "..."} → từng đoạn text (Markdown)
//   data: [DONE] → kết thúc
router.post('/stream', requireAuth, async (req, res) => {
    let started = false;
    try {
        const { sources, conversationId, stream } = await chatService.chatStream({
            userId: req.user.userId,
            query: req.body.message,
            docId: req.body.docId,
            conversationId: req.body.conversationId,
        });

        logActivity(req.user.userId, 'chat.message', `Chat AI: ${String(req.body.message).slice(0, 100)}`, {
            docId: req.body.docId || null,
        });

        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();
        started = true;

        // Gửi sources + conversationId cho client
        res.write(`event: sources\ndata: ${JSON.stringify({ sources, conversationId })}\n\n`);

        for await (const delta of stream) {
            // Client đóng kết nối thì dừng stream
            if (res.writableEnded || res.destroyed) return;
            res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        }

        res.write('data: [DONE]\n\n');
        res.end();
    } catch (err) {
        if (!started) {
            const status = err.status || 500;
            if (status === 500) console.error(err);
            return res.status(status).json({ success: false, message: err.message });
        }
        // Lỗi giữa chừng khi đã stream: báo qua SSE rồi đóng
        console.error('Lỗi khi đang stream chat:', err);
        res.write(`event: error\ndata: ${JSON.stringify({ message: 'Có lỗi khi tạo câu trả lời' })}\n\n`);
        res.end();
    }
});

// GET /chat/conversations — Danh sách cuộc hội thoại (phân trang)
router.get('/conversations', requireAuth, async (req, res) => {
    try {
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
        const data = await chatService.getConversations(req.user.userId, page, limit);
        res.json({ success: true, data });
    } catch (err) {
        const status = err.status || 500;
        if (status === 500) console.error(err);
        res.status(status).json({ success: false, message: err.message });
    }
});

// GET /chat/conversations/:id — Chi tiết cuộc hội thoại
router.get('/conversations/:id', requireAuth, async (req, res) => {
    try {
        const data = await chatService.getConversationDetail(req.params.id, req.user.userId);
        res.json({ success: true, data });
    } catch (err) {
        const status = err.status || 500;
        if (status === 500) console.error(err);
        res.status(status).json({ success: false, message: err.message });
    }
});

// DELETE /chat/conversations/:id — Xoá cuộc hội thoại
router.delete('/conversations/:id', requireAuth, async (req, res) => {
    try {
        await chatService.deleteConversation(req.params.id, req.user.userId);
        res.json({ success: true, message: 'Đã xoá cuộc hội thoại' });
    } catch (err) {
        const status = err.status || 500;
        if (status === 500) console.error(err);
        res.status(status).json({ success: false, message: err.message });
    }
});

module.exports = router;
