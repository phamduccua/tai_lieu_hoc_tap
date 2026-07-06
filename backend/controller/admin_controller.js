const express = require('express');
const userRepository = require('../repository/user_repository');
const documentRepository = require('../repository/document_repository');
const chatUsageRepository = require('../repository/chat_usage_repository');
const activityLogRepository = require('../repository/activity_log_repository');
const { logActivity } = require('../service/log_service');
const { requireAuth, requireAdmin } = require('../middleware/auth_middleware');

const router = express.Router();

router.use(requireAuth, requireAdmin);

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

const DEFAULT_STORAGE_LIMIT_MB = Number(process.env.USER_STORAGE_LIMIT_MB) || 200;
const DEFAULT_CHAT_DAILY_LIMIT = Number(process.env.CHAT_DAILY_LIMIT) || 20;

// GET /admin/users?search= - Danh sách người dùng kèm dung lượng đã dùng
router.get('/users', async (req, res) => {
    try {
        const users = await userRepository.findAll({ search: req.query.search || '' });
        const result = [];
        for (const user of users) {
            const usedBytes = await documentRepository.totalSizeByUser(String(user._id));
            const chatUsedToday = await chatUsageRepository.getTodayCount(String(user._id));
            result.push({
                _id: user._id,
                email: user.email,
                name: user.name,
                role: user.role || 'user',
                provider: user.provider,
                storageLimitMB: user.storageLimitMB || DEFAULT_STORAGE_LIMIT_MB,
                usedBytes,
                chatDailyLimit: user.chatDailyLimit || DEFAULT_CHAT_DAILY_LIMIT,
                chatUsedToday,
                createdAt: user.createdAt,
            });
        }
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
});

// PUT /admin/users/:id/quota - Tăng/giảm giới hạn lưu trữ của một người dùng (body: limitMB)
router.put('/users/:id/quota', async (req, res) => {
    try {
        const limitMB = Number(req.body.limitMB);
        if (!Number.isFinite(limitMB) || limitMB < 1 || limitMB > 100000) {
            return res.status(400).json({ success: false, message: 'Giới hạn phải từ 1 đến 100000 MB' });
        }

        const updated = await userRepository.update(req.params.id, {
            storageLimitMB: limitMB,
            updatedAt: new Date(),
        });
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
        }

        logActivity(req.user.userId, 'admin.quota_update', `Đổi quota ${updated.email} → ${limitMB}MB`);
        res.json({
            success: true,
            data: { _id: updated._id, email: updated.email, storageLimitMB: updated.storageLimitMB },
        });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /admin/stats - Số liệu tổng quan + chuỗi hoạt động 7 ngày cho biểu đồ
router.get('/stats', async (req, res) => {
    try {
        const now = new Date();
        const since7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

        const db = require('../config/db_config').getDB();

        const [userCount, newUsers7d, docAgg, uploads7d, chatAgg, logsByDay] = await Promise.all([
            db.collection('users').countDocuments({}),
            db.collection('users').countDocuments({ createdAt: { $gte: since7d } }),
            db.collection('documents').aggregate([
                { $group: { _id: null, count: { $sum: 1 }, totalBytes: { $sum: '$size' } } },
            ]).toArray(),
            db.collection('documents').countDocuments({ createdAt: { $gte: since7d } }),
            db.collection('chat_usage').aggregate([
                { $group: { _id: null, total: { $sum: '$count' } } },
            ]).toArray(),
            activityLogRepository.countByDaySince(since7d),
        ]);

        // Gom chuỗi theo ngày: { date, total, byAction: {action: count} }
        const dayMap = {};
        for (let i = 6; i >= 0; i--) {
            const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            dayMap[key] = { date: key, total: 0, byAction: {} };
        }
        for (const row of logsByDay) {
            const day = dayMap[row._id.date];
            if (!day) continue;
            day.total += row.count;
            day.byAction[row._id.action] = row.count;
        }

        res.json({
            success: true,
            data: {
                users: { total: userCount, newLast7d: newUsers7d },
                documents: {
                    total: docAgg[0]?.count || 0,
                    totalBytes: docAgg[0]?.totalBytes || 0,
                    uploadsLast7d: uploads7d,
                },
                chat: { totalMessages: chatAgg[0]?.total || 0 },
                activityByDay: Object.values(dayMap),
            },
        });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /admin/logs?action=&userId=&limit= - Nhật ký hoạt động mới nhất
router.get('/logs', async (req, res) => {
    try {
        const logs = await activityLogRepository.findAll({
            action: req.query.action || undefined,
            userId: req.query.userId || undefined,
            limit: Number(req.query.limit) || 100,
        });

        // Gắn kèm email người dùng cho dễ đọc
        const userIds = [...new Set(logs.map((l) => l.userId).filter(Boolean))];
        const emailMap = {};
        for (const id of userIds) {
            const user = await userRepository.findById(id).catch(() => null);
            if (user) emailMap[id] = user.email;
        }

        res.json({
            success: true,
            data: logs.map((log) => ({ ...log, userEmail: emailMap[log.userId] || null })),
        });
    } catch (err) {
        handleError(res, err);
    }
});

// PUT /admin/users/:id/chat-limit - Đổi số lượt chat AI mỗi ngày của một người dùng (body: limit)
router.put('/users/:id/chat-limit', async (req, res) => {
    try {
        const limit = Number(req.body.limit);
        if (!Number.isFinite(limit) || limit < 0 || limit > 10000) {
            return res.status(400).json({ success: false, message: 'Giới hạn phải từ 0 đến 10000 lượt/ngày' });
        }

        const updated = await userRepository.update(req.params.id, {
            chatDailyLimit: limit,
            updatedAt: new Date(),
        });
        if (!updated) {
            return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng' });
        }

        logActivity(req.user.userId, 'admin.chat_limit_update', `Đổi lượt chat ${updated.email} → ${limit}/ngày`);
        res.json({
            success: true,
            data: { _id: updated._id, email: updated.email, chatDailyLimit: updated.chatDailyLimit },
        });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
