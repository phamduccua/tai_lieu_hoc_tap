const { ObjectId } = require('mongodb');
const subjectRepository = require('../repository/subject_repository');
const semesterRepository = require('../repository/semester_repository');
const assignmentRepository = require('../repository/assignment_repository');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

function isValidId(id) {
    return ObjectId.isValid(id);
}

// Chấp nhận true/false, "true"/"false", 1/0 từ frontend
function toBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
    return false;
}

async function validateSubject(data, { partial = false } = {}, userId) {
    const errors = [];

    const requireField = (field, label) => {
        if (data[field] === undefined || data[field] === null || String(data[field]).trim() === '') {
            errors.push(`${label} là bắt buộc`);
        }
    };

    if (!partial || data.name !== undefined) requireField('name', 'Tên môn học');
    if (!partial || data.semesterId !== undefined) requireField('semesterId', 'Học kỳ');

    // Số tín chỉ
    let credits;
    if (data.credits !== undefined) {
        credits = Number(data.credits);
        if (isNaN(credits) || credits < 0) errors.push('Số tín chỉ không hợp lệ');
    } else if (!partial) {
        errors.push('Số tín chỉ là bắt buộc');
    }

    // Học kỳ tham chiếu phải tồn tại
    if (data.semesterId !== undefined && String(data.semesterId).trim() !== '') {
        if (!isValidId(data.semesterId)) {
            errors.push('Học kỳ không hợp lệ');
        } else {
            const semester = await semesterRepository.findById(data.semesterId, userId);
            if (!semester) errors.push('Học kỳ không tồn tại');
        }
    }

    // Các thành phần điểm (Chuyên cần, Giữa kỳ, Cuối kỳ...)
    let components;
    if (data.components !== undefined) {
        if (!Array.isArray(data.components)) {
            errors.push('Danh sách thành phần điểm không hợp lệ');
        } else {
            components = data.components.map((c, i) => {
                const item = c || {};
                const weight = item.weight === undefined || item.weight === '' ? 0 : Number(item.weight);
                const score = item.score === undefined || item.score === '' ? null : Number(item.score);
                if (isNaN(weight) || weight < 0) errors.push(`Trọng số thành phần ${i + 1} không hợp lệ`);
                if (score !== null && (isNaN(score) || score < 0)) errors.push(`Điểm thành phần ${i + 1} không hợp lệ`);
                return {
                    name: String(item.name || '').trim(),
                    weight,
                    score,
                };
            });
        }
    }

    // Lịch học cố định hàng tuần (dayOfWeek, startTime, room)
    let schedules;
    if (data.schedules !== undefined) {
        if (!Array.isArray(data.schedules)) {
            errors.push('Lịch học không hợp lệ');
        } else {
            schedules = data.schedules.map((s, i) => {
                const item = s || {};
                const dayOfWeek = Number(item.dayOfWeek);
                if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7) {
                    errors.push(`Thứ của lịch học ${i + 1} không hợp lệ (1-7)`);
                }
                const startTime = String(item.startTime || '').trim();
                if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
                    errors.push(`Giờ bắt đầu của lịch học ${i + 1} không hợp lệ (HH:MM)`);
                }
                return {
                    dayOfWeek,
                    startTime,
                    room: String(item.room || '').trim(),
                };
            });
        }
    }

    // Điểm tổng kết
    let score10;
    if (data.score10 !== undefined && data.score10 !== null && data.score10 !== '') {
        score10 = Number(data.score10);
        if (isNaN(score10)) errors.push('Điểm hệ 10 không hợp lệ');
    }
    let score4;
    if (data.score4 !== undefined && data.score4 !== null && data.score4 !== '') {
        score4 = Number(data.score4);
        if (isNaN(score4)) errors.push('Điểm hệ 4 không hợp lệ');
    }

    if (errors.length > 0) {
        throw new ServiceError(errors.join('; '), 400);
    }

    // Chuẩn hoá dữ liệu để lưu
    const normalized = {};
    if (data.name !== undefined) normalized.name = String(data.name).trim();
    if (data.teacher !== undefined) normalized.teacher = String(data.teacher).trim();
    if (data.semesterId !== undefined) normalized.semesterId = new ObjectId(data.semesterId);
    if (data.credits !== undefined) normalized.credits = credits;
    if (data.color !== undefined) normalized.color = String(data.color).trim();
    if (data.useForCPA !== undefined) normalized.useForCPA = toBoolean(data.useForCPA);
    if (schedules !== undefined) normalized.schedules = schedules;

    // Điểm số
    if (components !== undefined) normalized.components = components;
    if (score10 !== undefined) normalized.score10 = score10;
    if (score4 !== undefined) normalized.score4 = score4;
    if (data.char !== undefined) normalized.char = String(data.char).trim();
    if (data.classification !== undefined) normalized.classification = String(data.classification).trim();
    if (data.gradeSystem !== undefined) normalized.gradeSystem = data.gradeSystem;
    return normalized;
}

async function getAll(query = {}, userId) {
    const filter = { userId: String(userId) };
    if (query.semesterId) {
        if (!isValidId(query.semesterId)) throw new ServiceError('Học kỳ không hợp lệ', 400);
        filter.semesterId = new ObjectId(query.semesterId);
    }
    return subjectRepository.findAll(filter);
}

async function getById(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const subject = await subjectRepository.findById(id, userId);
    if (!subject) throw new ServiceError('Không tìm thấy môn học', 404);
    return subject;
}

// Lấy các môn học mới nhất (mặc định 2 môn) cho Trang chủ
async function getRecent(query = {}, userId) {
    const limit = Math.max(1, parseInt(query.limit, 10) || 2);
    const filter = { userId: String(userId) };
    if (query.semesterId) {
        if (!isValidId(query.semesterId)) throw new ServiceError('Học kỳ không hợp lệ', 400);
        filter.semesterId = new ObjectId(query.semesterId);
    }
    return subjectRepository.findAll(filter, { limit });
}

// Chi tiết môn học: thông tin môn + thống kê tiến độ + danh sách bài tập.
async function getDetail(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const subject = await subjectRepository.findById(id, userId);
    if (!subject) throw new ServiceError('Không tìm thấy môn học', 404);

    const assignments = await assignmentRepository.findAll({
        subjectId: new ObjectId(id),
        userId: String(userId),
    });

    const totalCount = assignments.length;
    const completedCount = assignments.filter(
        (a) => a.completed === true || a.status === 'Xong'
    ).length;
    const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

    // Số ngày còn lại đến hạn cho mỗi bài
    const now = Date.now();
    const items = assignments.map((a) => ({
        ...a,
        daysLeft: a.dueDate
            ? Math.ceil((new Date(a.dueDate).getTime() - now) / 86400000)
            : null,
    }));

    // Phòng học: lấy phòng đầu tiên trong lịch học (nếu có)
    const room = subject.schedules && subject.schedules[0] ? subject.schedules[0].room || null : null;

    return {
        subject: { ...subject, room },
        stats: { progress, completedCount, totalCount },
        assignments: items,
    };
}

async function create(payload, userId) {
    const data = await validateSubject(payload, {}, userId);
    const now = new Date();
    return subjectRepository.create({
        ...data,
        userId: String(userId),
        teacher: data.teacher || '',
        color: data.color || '',
        useForCPA: data.useForCPA !== undefined ? data.useForCPA : true,
        schedules: data.schedules || [],
        createdAt: now,
        updatedAt: now,
    });
}

async function update(id, payload, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const data = await validateSubject(payload, { partial: true }, userId);
    if (Object.keys(data).length === 0) {
        throw new ServiceError('Không có dữ liệu để cập nhật', 400);
    }
    data.updatedAt = new Date();

    const updated = await subjectRepository.update(id, data, userId);
    if (!updated) throw new ServiceError('Không tìm thấy môn học', 404);
    return updated;
}

async function remove(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const deleted = await subjectRepository.remove(id, userId);
    if (!deleted) throw new ServiceError('Không tìm thấy môn học', 404);
    return true;
}

module.exports = { getAll, getById, getRecent, getDetail, create, update, remove, ServiceError };
