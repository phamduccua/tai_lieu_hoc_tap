const express = require('express');
const multer = require('multer');
const documentService = require('../service/document_service');
const { logActivity } = require('../service/log_service');

const router = express.Router();

// Giữ file trong memory để forward xuống Spring, giới hạn 30MB/file (khớp Spring)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 30 * 1024 * 1024 },
});

function handleError(res, err) {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ success: false, message: 'File vượt quá 30MB' });
    }
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// POST /documents/upload - Upload tài liệu (form-data: file, subjectId?), userId lấy từ JWT
router.post('/upload', (req, res) => {
    upload.single('file')(req, res, async (err) => {
        if (err) return handleError(res, err);
        try {
            const document = await documentService.upload({
                file: req.file,
                userId: req.user.userId,
                subjectId: req.body.subjectId,
            });
            logActivity(req.user.userId, 'document.upload', `Upload: ${document.fileName}`, {
                docId: String(document._id),
                size: document.size,
            });
            res.status(201).json({ success: true, data: document });
        } catch (e) {
            handleError(res, e);
        }
    });
});

// POST /documents/link - Thêm tài liệu dạng liên kết (body: url, title?, subjectId?)
router.post('/link', async (req, res) => {
    try {
        const document = await documentService.addLink({
            url: req.body.url,
            title: req.body.title,
            userId: req.user.userId,
            subjectId: req.body.subjectId,
        });
        logActivity(req.user.userId, 'document.link', `Thêm link: ${document.fileName}`, {
            docId: String(document._id),
            url: document.url,
        });
        res.status(201).json({ success: true, data: document });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /documents?subjectId=... - Danh sách tài liệu của người dùng hiện tại
router.get('/', async (req, res) => {
    try {
        const documents = await documentService.getAll(req.query, req.user.userId);
        res.json({ success: true, data: documents });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /documents/quota - Dung lượng đã dùng / giới hạn của người dùng hiện tại
router.get('/quota', async (req, res) => {
    try {
        const quota = await documentService.getQuota(req.user.userId);
        res.json({ success: true, data: quota });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /documents/:id - Chi tiết tài liệu
router.get('/:id', async (req, res) => {
    try {
        const document = await documentService.getById(req.params.id, req.user.userId);
        res.json({ success: true, data: document });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /documents/:id/download - Tải file về
router.get('/:id/download', async (req, res) => {
    try {
        const { document, stream } = await documentService.download(req.params.id, req.user.userId);
        logActivity(req.user.userId, 'document.download', `Tải về: ${document.fileName}`, {
            docId: String(document._id),
        });
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="${encodeURIComponent(document.fileName)}"`
        );
        res.setHeader('Content-Type', document.contentType || 'application/octet-stream');

        const { Readable } = require('stream');
        Readable.fromWeb(stream).pipe(res);
    } catch (err) {
        handleError(res, err);
    }
});

// DELETE /documents/:id - Xoá tài liệu (MinIO + DB + vector trong RAG)
router.delete('/:id', async (req, res) => {
    try {
        await documentService.remove(req.params.id, req.user.userId);
        logActivity(req.user.userId, 'document.delete', `Xoá tài liệu`, { docId: req.params.id });
        res.json({ success: true, message: 'Đã xoá tài liệu' });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
