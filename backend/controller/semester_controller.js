const express = require('express');
const semesterService = require('../service/semester_service');

const router = express.Router();

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// GET /semesters - Lấy danh sách học kỳ
router.get('/', async (req, res) => {
    try {
        const semesters = await semesterService.getAll(req.user.userId);
        res.json({ success: true, data: semesters });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /semesters/current - Lấy học kỳ hiện tại (hiển thị mặc định trên Trang chủ)
router.get('/current', async (req, res) => {
    try {
        const current = await semesterService.getCurrent(req.user.userId);
        res.json({ success: true, data: current });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /semesters/:id - Lấy chi tiết một học kỳ
router.get('/:id', async (req, res) => {
    try {
        const semester = await semesterService.getById(req.params.id, req.user.userId);
        res.json({ success: true, data: semester });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /semesters - Tạo học kỳ mới
router.post('/', async (req, res) => {
    try {
        const created = await semesterService.create(req.body, req.user.userId);
        res.status(201).json({ success: true, data: created });
    } catch (err) {
        handleError(res, err);
    }
});

// PUT /semesters/:id - Cập nhật học kỳ
router.put('/:id', async (req, res) => {
    try {
        const updated = await semesterService.update(req.params.id, req.body, req.user.userId);
        res.json({ success: true, data: updated });
    } catch (err) {
        handleError(res, err);
    }
});

// DELETE /semesters/:id - Xoá học kỳ
router.delete('/:id', async (req, res) => {
    try {
        await semesterService.remove(req.params.id, req.user.userId);
        res.json({ success: true, message: 'Đã xoá học kỳ' });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
