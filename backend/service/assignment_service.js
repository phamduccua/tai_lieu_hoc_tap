const { ObjectId } = require('mongodb');
const assignmentRepository = require('../repository/assignment_repository');
const subjectRepository = require('../repository/subject_repository');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const PRIORITIES = ['high', 'medium', 'low'];

// Trạng thái hiển thị trên UI <-> cờ completed lưu trong DB
const STATUS_DONE = 'Xong';
const STATUS_TODO = 'Chưa làm';
const STATUSES = [STATUS_DONE, STATUS_TODO];

function isValidId(id) {
    return ObjectId.isValid(id);
}

// Gắn thông tin môn học (name, color, teacher) vào assignment, bỏ lộ raw subjectId.
async function populateSubjects(items, userId) {
    const ids = [...new Set(
        items
            .filter((it) => it.subjectId)
            .map((it) => it.subjectId.toString())
    )];
    if (ids.length === 0) return items;

    const subjectFilter = { _id: { $in: ids.map((id) => new ObjectId(id)) } };
    if (userId) subjectFilter.userId = String(userId);
    const subjects = await subjectRepository.findAll(subjectFilter);
    const map = new Map(subjects.map((s) => [s._id.toString(), s]));

    return items.map((it) => {
        const subject = it.subjectId ? map.get(it.subjectId.toString()) : null;
        return {
            ...it,
            subjectName: subject ? subject.name : null,
            subjectColor: subject ? subject.color : null,
            subjectTeacher: subject ? subject.teacher : null,
        };
    });
}

async function populateSubject(item, userId) {
    if (!item) return item;
    const [populated] = await populateSubjects([item], userId);
    return populated;
}

function toBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
    return false;
}

async function validateAssignment(data, { partial = false } = {}, userId) {
    const errors = [];

    const requireField = (field, label) => {
        if (data[field] === undefined || data[field] === null || String(data[field]).trim() === '') {
            errors.push(`${label} là bắt buộc`);
        }
    };

    if (!partial || data.title !== undefined) requireField('title', 'Tên bài tập');
    if (!partial || data.subjectId !== undefined) requireField('subjectId', 'Môn học');

    // Hạn nộp (gồm cả ngày và giờ, gửi dưới dạng ISO)
    let dueDate;
    if (data.dueDate !== undefined) {
        dueDate = new Date(data.dueDate);
        if (isNaN(dueDate.getTime())) errors.push('Hạn nộp không hợp lệ');
    } else if (!partial) {
        errors.push('Hạn nộp là bắt buộc');
    }

    // Mức độ ưu tiên
    if (data.priority !== undefined && !PRIORITIES.includes(String(data.priority).trim().toLowerCase())) {
        errors.push('Mức độ ưu tiên không hợp lệ (high/medium/low)');
    }

    // Điểm bài tập (nếu đã chấm)
    let score;
    if (data.score !== undefined && data.score !== null && data.score !== '') {
        score = Number(data.score);
        if (isNaN(score) || score < 0) errors.push('Điểm bài tập không hợp lệ');
    }
    let maxScore;
    if (data.maxScore !== undefined && data.maxScore !== null && data.maxScore !== '') {
        maxScore = Number(data.maxScore);
        if (isNaN(maxScore) || maxScore <= 0) errors.push('Thang điểm không hợp lệ');
    }

    // Trạng thái (frontend gửi "Xong" / "Chưa làm")
    if (data.status !== undefined && !STATUSES.includes(String(data.status).trim())) {
        errors.push(`Trạng thái không hợp lệ (${STATUS_DONE}/${STATUS_TODO})`);
    }

    // Môn học tham chiếu phải tồn tại
    if (data.subjectId !== undefined && String(data.subjectId).trim() !== '') {
        if (!isValidId(data.subjectId)) {
            errors.push('Môn học không hợp lệ');
        } else {
            const subject = await subjectRepository.findById(data.subjectId, userId);
            if (!subject) errors.push('Môn học không tồn tại');
        }
    }

    if (errors.length > 0) {
        throw new ServiceError(errors.join('; '), 400);
    }

    // Chuẩn hoá dữ liệu để lưu
    const normalized = {};
    if (data.title !== undefined) normalized.title = String(data.title).trim();
    if (data.subjectId !== undefined) normalized.subjectId = new ObjectId(data.subjectId);
    if (data.dueDate !== undefined) normalized.dueDate = dueDate;
    if (data.priority !== undefined) normalized.priority = String(data.priority).trim().toLowerCase();
    if (data.reminder !== undefined) normalized.reminder = toBoolean(data.reminder);
    if (data.reminderBefore !== undefined) normalized.reminderBefore = String(data.reminderBefore).trim();
    if (score !== undefined) normalized.score = score;
    if (maxScore !== undefined) normalized.maxScore = maxScore;

    // Trạng thái: giữ cả status (hiển thị) lẫn completed (để lọc), luôn đồng bộ với nhau
    if (data.status !== undefined) {
        const status = String(data.status).trim();
        normalized.status = status;
        normalized.completed = status === STATUS_DONE;
    } else if (data.completed !== undefined) {
        const completed = toBoolean(data.completed);
        normalized.completed = completed;
        normalized.status = completed ? STATUS_DONE : STATUS_TODO;
    }
    return normalized;
}

async function getAll(query = {}, userId) {
    const filter = { userId: String(userId) };
    if (query.subjectId) {
        if (!isValidId(query.subjectId)) throw new ServiceError('Môn học không hợp lệ', 400);
        filter.subjectId = new ObjectId(query.subjectId);
    }
    if (query.completed !== undefined) {
        filter.completed = toBoolean(query.completed);
    }
    if (query.status !== undefined) {
        filter.status = String(query.status).trim();
    }

    // Phân trang (infinite scroll): page bắt đầu từ 1, limit mặc định 10
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.max(1, parseInt(query.limit, 10) || 10);
    const skip = (page - 1) * limit;

    const [raw, total] = await Promise.all([
        assignmentRepository.findAll(filter, { skip, limit }),
        assignmentRepository.count(filter),
    ]);
    const items = await populateSubjects(raw, userId);

    return {
        items,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            hasMore: skip + items.length < total,
        },
    };
}

async function getById(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const assignment = await assignmentRepository.findById(id, userId);
    if (!assignment) throw new ServiceError('Không tìm thấy bài tập', 404);
    return populateSubject(assignment, userId);
}

async function create(payload, userId) {
    const data = await validateAssignment(payload, {}, userId);
    const now = new Date();
    return assignmentRepository.create({
        ...data,
        userId: String(userId),
        priority: data.priority || 'medium',
        reminder: data.reminder !== undefined ? data.reminder : false,
        completed: data.completed !== undefined ? data.completed : false,
        status: data.status || STATUS_TODO,
        createdAt: now,
        updatedAt: now,
    });
}

async function update(id, payload, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const data = await validateAssignment(payload, { partial: true }, userId);
    if (Object.keys(data).length === 0) {
        throw new ServiceError('Không có dữ liệu để cập nhật', 400);
    }
    data.updatedAt = new Date();

    const updated = await assignmentRepository.update(id, data, userId);
    if (!updated) throw new ServiceError('Không tìm thấy bài tập', 404);
    return updated;
}

async function remove(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const deleted = await assignmentRepository.remove(id, userId);
    if (!deleted) throw new ServiceError('Không tìm thấy bài tập', 404);
    return true;
}

module.exports = { getAll, getById, create, update, remove, ServiceError };
