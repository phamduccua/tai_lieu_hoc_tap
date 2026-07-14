const express = require('express');
const scheduleService = require('../service/schedule_service');

const router = express.Router();

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// GET /schedule/week?date=...&semesterId=... - Lịch tuần (buổi học + deadline bài tập)
router.get('/week', async (req, res) => {
    try {
        const schedule = await scheduleService.getWeekly(req.query, req.user.userId);
        res.json({ success: true, ...schedule });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /schedule/month?month=YYYY-MM&semesterId=... - Lịch tháng (buổi học + deadline bài tập)
router.get('/month', async (req, res) => {
    try {
        const schedule = await scheduleService.getMonthly(req.query, req.user.userId);
        res.json({ success: true, ...schedule });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
