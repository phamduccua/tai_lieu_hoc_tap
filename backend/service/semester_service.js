const { ObjectId } = require('mongodb');
const semesterRepository = require('../repository/semester_repository');
const subjectRepository = require('../repository/subject_repository');

// Lỗi nghiệp vụ có kèm mã HTTP để controller trả về đúng status
class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

function isValidId(id) {
    return ObjectId.isValid(id);
}

function validateSemester(data, { partial = false } = {}) {
    const errors = [];

    const requireField = (field, label) => {
        if (data[field] === undefined || data[field] === null || String(data[field]).trim() === '') {
            errors.push(`${label} là bắt buộc`);
        }
    };

    if (!partial || data.title !== undefined) requireField('title', 'Tên học kỳ');
    if (!partial || data.year !== undefined) requireField('year', 'Năm học');

    let startDate;
    let endDate;

    if (data.startDate !== undefined) {
        startDate = new Date(data.startDate);
        if (isNaN(startDate.getTime())) errors.push('Ngày bắt đầu không hợp lệ');
    } else if (!partial) {
        errors.push('Ngày bắt đầu là bắt buộc');
    }

    if (data.endDate !== undefined) {
        endDate = new Date(data.endDate);
        if (isNaN(endDate.getTime())) errors.push('Ngày kết thúc không hợp lệ');
    } else if (!partial) {
        errors.push('Ngày kết thúc là bắt buộc');
    }

    if (startDate && endDate && !isNaN(startDate.getTime()) && !isNaN(endDate.getTime())) {
        if (startDate > endDate) errors.push('Ngày bắt đầu phải trước ngày kết thúc');
    }

    if (errors.length > 0) {
        throw new ServiceError(errors.join('; '), 400);
    }

    // Chuẩn hoá dữ liệu trả về để lưu
    const normalized = {};
    if (data.title !== undefined) normalized.title = String(data.title).trim();
    if (data.year !== undefined) normalized.year = String(data.year).trim();
    if (data.startDate !== undefined) normalized.startDate = startDate;
    if (data.endDate !== undefined) normalized.endDate = endDate;
    if (data.status !== undefined) normalized.status = String(data.status).trim();
    if (data.isCurrent !== undefined) normalized.isCurrent = toBoolean(data.isCurrent);
    return normalized;
}

// Chấp nhận true/false, "true"/"false", 1/0 từ frontend
function toBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
    return false;
}

// Tính CPA, số môn, số tín chỉ của một học kỳ từ các môn thuộc kỳ đó.
async function computeStats(semesterId, userId) {
    const filter = { semesterId: new ObjectId(semesterId) };
    if (userId) filter.userId = String(userId);
    const subjects = await subjectRepository.findAll(filter);

    let totalCredits = 0;     // tổng tín chỉ của tất cả môn
    let gpaCredits = 0;       // tổng tín chỉ các môn được tính CPA và đã có điểm
    let weightedSum = 0;      // Σ(điểm hệ 4 × tín chỉ)

    for (const s of subjects) {
        const credits = Number(s.credits) || 0;
        totalCredits += credits;

        const counted = s.useForCPA !== false;
        const hasScore = s.score4 !== undefined && s.score4 !== null && !isNaN(Number(s.score4));
        if (counted && hasScore && credits > 0) {
            gpaCredits += credits;
            weightedSum += Number(s.score4) * credits;
        }
    }

    const gpa = gpaCredits > 0 ? Number((weightedSum / gpaCredits).toFixed(2)) : null;

    return {
        subjectCount: subjects.length,
        totalCredits,
        gpa,
    };
}

async function withStats(semester, userId) {
    if (!semester) return semester;
    const stats = await computeStats(semester._id, userId);
    return { ...semester, ...stats };
}

async function getAll(userId) {
    const semesters = await semesterRepository.findAll({ userId: String(userId) });
    return Promise.all(semesters.map((s) => withStats(s, userId)));
}

async function getById(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const semester = await semesterRepository.findById(id, userId);
    if (!semester) throw new ServiceError('Không tìm thấy học kỳ', 404);
    return withStats(semester, userId);
}

async function create(payload, userId) {
    const data = validateSemester(payload);
    const now = new Date();
    const isCurrent = data.isCurrent === true;

    // Nếu đặt kỳ này làm hiện tại, bỏ cờ ở các kỳ khác của user trước
    if (isCurrent) {
        await semesterRepository.clearCurrent(userId);
    }

    return semesterRepository.create({
        ...data,
        userId: String(userId),
        isCurrent,
        status: data.status || 'active',
        createdAt: now,
        updatedAt: now,
    });
}

async function update(id, payload, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const data = validateSemester(payload, { partial: true });
    if (Object.keys(data).length === 0) {
        throw new ServiceError('Không có dữ liệu để cập nhật', 400);
    }
    data.updatedAt = new Date();

    // Nếu đặt kỳ này làm hiện tại, bỏ cờ ở tất cả kỳ khác của user
    if (data.isCurrent === true) {
        await semesterRepository.clearCurrent(userId, id);
    }

    const updated = await semesterRepository.update(id, data, userId);
    if (!updated) throw new ServiceError('Không tìm thấy học kỳ', 404);
    return updated;
}

// Lấy học kỳ đang được đặt làm "kỳ hiện tại" (hiển thị mặc định trên Trang chủ)
async function getCurrent(userId) {
    const semester = await semesterRepository.findCurrent(userId);
    return withStats(semester, userId);
}

async function remove(id, userId) {
    if (!isValidId(id)) throw new ServiceError('ID không hợp lệ', 400);

    const deleted = await semesterRepository.remove(id, userId);
    if (!deleted) throw new ServiceError('Không tìm thấy học kỳ', 404);
    return true;
}

module.exports = { getAll, getById, getCurrent, create, update, remove, ServiceError };
