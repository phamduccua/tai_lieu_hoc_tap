const express = require('express');
const subjectService = require('../service/subject_service');

const router = express.Router();

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// GET /subjects?semesterId=... - Danh sách môn học (lọc theo học kỳ nếu có)
router.get('/', async (req, res) => {
    try {
        const subjects = await subjectService.getAll(req.query, req.user.userId);
        res.json({ success: true, data: subjects });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /subjects/recent?limit=2&semesterId=... - Môn học mới nhất (Trang chủ)
router.get('/recent', async (req, res) => {
    try {
        const subjects = await subjectService.getRecent(req.query, req.user.userId);
        res.json({ success: true, data: subjects });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /subjects/:id - Chi tiết một môn học
router.get('/:id', async (req, res) => {
    try {
        const subject = await subjectService.getById(req.params.id, req.user.userId);
        res.json({ success: true, data: subject });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /subjects/:id/detail - Chi tiết môn học (thông tin + thống kê + bài tập)
router.get('/:id/detail', async (req, res) => {
    try {
        const detail = await subjectService.getDetail(req.params.id, req.user.userId);
        res.json({ success: true, data: detail });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /subjects - Tạo môn học mới
router.post('/', async (req, res) => {
    try {
        const created = await subjectService.create(req.body, req.user.userId);
        res.status(201).json({ success: true, data: created });
    } catch (err) {
        handleError(res, err);
    }
});

// PUT /subjects/:id - Cập nhật môn học
router.put('/:id', async (req, res) => {
    try {
        const updated = await subjectService.update(req.params.id, req.body, req.user.userId);
        res.json({ success: true, data: updated });
    } catch (err) {
        handleError(res, err);
    }
});

// DELETE /subjects/:id - Xoá môn học
router.delete('/:id', async (req, res) => {
    try {
        await subjectService.remove(req.params.id, req.user.userId);
        res.json({ success: true, message: 'Đã xoá môn học' });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
