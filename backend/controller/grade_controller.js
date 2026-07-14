const express = require('express');
const gradeService = require('../service/grade_service');

const router = express.Router();

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// GET /grades/summary - Tổng hợp trang Điểm số (CPA tích lũy + điểm theo từng kỳ)
router.get('/summary', async (req, res) => {
    try {
        const summary = await gradeService.getSummary(req.user.userId);
        res.json({ success: true, data: summary });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
