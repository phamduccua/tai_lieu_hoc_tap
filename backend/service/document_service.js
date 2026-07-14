const { ObjectId } = require('mongodb');
const path = require('path');
const documentRepository = require('../repository/document_repository');
const subjectRepository = require('../repository/subject_repository');
const userRepository = require('../repository/user_repository');
const { publishToRag } = require('../config/rabbitmq_config');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const SPRING_UPLOAD_URL = process.env.SPRING_UPLOAD_URL || 'http://localhost:8080';
const MINIO_BUCKET = process.env.MINIO_BUCKET || 'storage';

// Giới hạn mặc định (MB); từng user có thể được admin tăng riêng qua users.storageLimitMB
const DEFAULT_STORAGE_LIMIT_MB = Number(process.env.USER_STORAGE_LIMIT_MB) || 200;

// Quota hiện tại của user: đã dùng bao nhiêu / giới hạn bao nhiêu (đọc từ DB)
async function getQuota(userId) {
    const user = await userRepository.findById(userId);
    const limitMB = user?.storageLimitMB || DEFAULT_STORAGE_LIMIT_MB;
    const usedBytes = await documentRepository.totalSizeByUser(userId);
    return {
        usedBytes,
        limitBytes: limitMB * 1024 * 1024,
        limitMB,
    };
}

// Các loại file được phép upload (ảnh, pdf, docs, markdown)
const ALLOWED_EXTENSIONS = new Set([
    '.jpg', '.jpeg', '.png', '.gif', '.webp',
    '.pdf', '.doc', '.docx', '.md', '.markdown',
]);

// Các loại file cần đưa vào RAG để chunk + embed
const RAG_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.md', '.markdown']);

function isValidId(id) {
    return ObjectId.isValid(id);
}

function getExtension(fileName) {
    return path.extname(fileName || '').toLowerCase();
}

// Tài liệu bắt buộc phải thuộc một môn học của chính người dùng
async function requireSubject(subjectId, userId) {
    if (subjectId === undefined || subjectId === null || String(subjectId).trim() === '') {
        throw new ServiceError('Tài liệu phải thuộc một môn học', 400);
    }
    if (!isValidId(subjectId)) throw new ServiceError('Môn học không hợp lệ', 400);
    const subject = await subjectRepository.findById(subjectId, userId);
    if (!subject) throw new ServiceError('Môn học không tồn tại', 404);
    return subject;
}

// Forward file xuống Spring upload_service để lưu vào MinIO
async function forwardToSpring(file) {
    const form = new FormData();
    form.append(
        'file',
        new Blob([file.buffer], { type: file.mimetype }),
        file.originalname
    );

    let response;
    try {
        response = await fetch(`${SPRING_UPLOAD_URL}/file/upload`, {
            method: 'PUT',
            body: form,
        });
    } catch (err) {
        throw new ServiceError('Không kết nối được dịch vụ lưu trữ file', 502);
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new ServiceError(`Upload file thất bại: ${text || response.status}`, 502);
    }

    return response.json(); // { fileName, objectName, size }
}

async function upload({ file, userId, subjectId }) {
    if (!file) throw new ServiceError('Chưa chọn file để upload', 400);
    if (!userId || String(userId).trim() === '') {
        throw new ServiceError('userId là bắt buộc', 400);
    }

    const ext = getExtension(file.originalname);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
        throw new ServiceError(
            'Loại file không được hỗ trợ (chỉ chấp nhận ảnh, PDF, Word, Markdown)',
            400
        );
    }

    await requireSubject(subjectId, userId);

    // Kiểm tra giới hạn dung lượng của người dùng trước khi upload
    const quota = await getQuota(userId);
    if (quota.usedBytes + file.size > quota.limitBytes) {
        const usedMB = (quota.usedBytes / 1024 / 1024).toFixed(1);
        throw new ServiceError(
            `Vượt quá giới hạn lưu trữ ${quota.limitMB}MB (đã dùng ${usedMB}MB)`,
            413
        );
    }

    // Forward xuống Spring để upload vào MinIO
    const uploadResult = await forwardToSpring(file);

    const now = new Date();
    const document = await documentRepository.create({
        userId: String(userId).trim(),
        subjectId: new ObjectId(subjectId),
        kind: 'file',
        fileName: file.originalname,
        objectName: uploadResult.objectName,
        bucket: MINIO_BUCKET,
        contentType: file.mimetype,
        size: file.size,
        ragStatus: RAG_EXTENSIONS.has(ext) ? 'pending' : 'none',
        createdAt: now,
        updatedAt: now,
    });

    // Gửi RabbitMQ cho rag_service với userId + docId để chunk theo người dùng/tài liệu
    if (RAG_EXTENSIONS.has(ext)) {
        try {
            await publishToRag({
                type: 'document.uploaded',
                userId: document.userId,
                docId: String(document._id),
                bucket: MINIO_BUCKET,
                objectName: document.objectName,
                fileName: document.fileName,
                contentType: document.contentType,
            });
        } catch (err) {
            // Upload đã thành công, không rollback — chỉ đánh dấu để xử lý lại sau
            console.error('Gửi RabbitMQ cho rag_service thất bại:', err.message);
        }
    }

    return document;
}

// Lưu tài liệu dạng liên kết (không có file, không qua MinIO, không tính quota)
async function addLink({ url, title, userId, subjectId }) {
    if (!userId || String(userId).trim() === '') {
        throw new ServiceError('userId là bắt buộc', 400);
    }

    // Người dùng thường nhập thiếu scheme (vd: docs.docker.com) → tự thêm https://
    let rawUrl = String(url || '').trim();
    if (rawUrl && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawUrl)) {
        rawUrl = `https://${rawUrl}`;
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (err) {
        throw new ServiceError('Liên kết không hợp lệ, ví dụ đúng: https://docs.docker.com', 400);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new ServiceError('Liên kết phải bắt đầu bằng http:// hoặc https://', 400);
    }
    if (!parsed.hostname.includes('.')) {
        throw new ServiceError('Tên miền của liên kết không hợp lệ', 400);
    }

    await requireSubject(subjectId, userId);

    const now = new Date();
    return documentRepository.create({
        userId: String(userId).trim(),
        subjectId: new ObjectId(subjectId),
        kind: 'link',
        fileName: title && String(title).trim() !== '' ? String(title).trim() : parsed.hostname,
        url: parsed.href,
        objectName: null,
        bucket: null,
        contentType: 'text/uri-list',
        size: 0,
        ragStatus: 'none',
        createdAt: now,
        updatedAt: now,
    });
}

// Chỉ trả về tài liệu của chính người dùng đang đăng nhập
async function getAll(query = {}, userId) {
    const filter = { userId: String(userId) };
    if (query.subjectId) {
        if (!isValidId(query.subjectId)) throw new ServiceError('Môn học không hợp lệ', 400);
        filter.subjectId = new ObjectId(query.subjectId);
    }
    return documentRepository.findAll(filter);
}

async function getById(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);
    const document = await documentRepository.findById(id);
    // Tài liệu của người khác coi như không tồn tại
    if (!document || document.userId !== String(userId)) {
        throw new ServiceError('Không tìm thấy tài liệu', 404);
    }
    return document;
}

// Stream file từ Spring/MinIO về cho client
async function download(id, userId) {
    const document = await getById(id, userId);

    if (document.kind === 'link') {
        throw new ServiceError('Tài liệu dạng liên kết không có file để tải', 400);
    }

    let response;
    try {
        response = await fetch(`${SPRING_UPLOAD_URL}/file/download/${document.objectName}`);
    } catch (err) {
        throw new ServiceError('Không kết nối được dịch vụ lưu trữ file', 502);
    }
    if (!response.ok) {
        throw new ServiceError('Tải file thất bại', 502);
    }

    return { document, stream: response.body };
}

async function remove(id, userId) {
    const document = await getById(id, userId);

    // Tài liệu dạng liên kết không có file trong MinIO
    if (document.kind === 'link') {
        await documentRepository.remove(id);
        return true;
    }

    // Xoá file trong MinIO qua Spring
    try {
        const response = await fetch(`${SPRING_UPLOAD_URL}/file/${document.objectName}`, {
            method: 'DELETE',
        });
        if (!response.ok && response.status !== 404) {
            throw new Error(`status ${response.status}`);
        }
    } catch (err) {
        throw new ServiceError('Xoá file trong kho lưu trữ thất bại', 502);
    }

    await documentRepository.remove(id);

    // Báo rag_service xoá các chunk/vector của tài liệu này
    if (document.ragStatus && document.ragStatus !== 'none') {
        try {
            await publishToRag({
                type: 'document.deleted',
                userId: document.userId,
                docId: String(document._id),
            });
        } catch (err) {
            console.error('Gửi RabbitMQ xoá tài liệu thất bại:', err.message);
        }
    }

    return true;
}

module.exports = { upload, addLink, getAll, getById, getQuota, download, remove, ServiceError };
