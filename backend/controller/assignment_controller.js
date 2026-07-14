const express = require('express');
const assignmentService = require('../service/assignment_service');

const router = express.Router();

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// GET /assignments?subjectId=...&completed=... - Danh sách bài tập
router.get('/', async (req, res) => {
    try {
        const { items, pagination } = await assignmentService.getAll(req.query, req.user.userId);
        res.json({ success: true, data: items, pagination });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /assignments/:id - Chi tiết một bài tập
router.get('/:id', async (req, res) => {
    try {
        const assignment = await assignmentService.getById(req.params.id, req.user.userId);
        res.json({ success: true, data: assignment });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /assignments - Tạo bài tập mới
router.post('/', async (req, res) => {
    try {
        const created = await assignmentService.create(req.body, req.user.userId);
        res.status(201).json({ success: true, data: created });
    } catch (err) {
        handleError(res, err);
    }
});

// PUT/PATCH /assignments/:id - Cập nhật bài tập (kể cả đánh dấu Xong / Chưa làm qua { status })
async function handleUpdate(req, res) {
    try {
        const updated = await assignmentService.update(req.params.id, req.body, req.user.userId);
        res.json({ success: true, data: updated });
    } catch (err) {
        handleError(res, err);
    }
}

router.put('/:id', handleUpdate);
router.patch('/:id', handleUpdate);

// DELETE /assignments/:id - Xoá bài tập
router.delete('/:id', async (req, res) => {
    try {
        await assignmentService.remove(req.params.id, req.user.userId);
        res.json({ success: true, message: 'Đã xoá bài tập' });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
