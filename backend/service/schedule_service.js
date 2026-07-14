const { ObjectId } = require('mongodb');
const subjectRepository = require('../repository/subject_repository');
const assignmentRepository = require('../repository/assignment_repository');
const semesterRepository = require('../repository/semester_repository');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

function isValidId(id) {
    return ObjectId.isValid(id);
}

function toDateKey(date) {
    const d = new Date(date);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function toTimeKey(date) {
    const d = new Date(date);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// dayOfWeek theo quy ước 1 = Thứ 2 ... 7 = Chủ nhật (JS getDay: 0 = CN)
function dayOfWeekOf(date) {
    return ((new Date(date).getDay() + 6) % 7) + 1;
}

// Khoảng [đầu tuần, cuối tuần) chứa `ref`. Tuần bắt đầu từ Thứ 2.
function getWeekRange(ref) {
    const d = new Date(ref);
    if (isNaN(d.getTime())) throw new ServiceError('Ngày không hợp lệ', 400);

    const diffToMonday = (d.getDay() + 6) % 7;
    const start = new Date(d);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - diffToMonday);

    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return { start, end };
}

// Khoảng [đầu tháng, đầu tháng kế) chứa `ref`.
function getMonthRange(ref) {
    const d = new Date(ref);
    if (isNaN(d.getTime())) throw new ServiceError('Ngày không hợp lệ', 400);

    const start = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 1, 0, 0, 0, 0);
    return { start, end };
}

// Buổi học chỉ hợp lệ nếu ngày đó nằm trong khoảng thời gian của học kỳ.
// So sánh theo ngày (bỏ qua giờ). Thiếu mốc thời gian thì coi như không giới hạn.
function isWithinSemester(date, semester) {
    if (!semester) return true;
    const key = toDateKey(date);
    if (semester.startDate && key < toDateKey(semester.startDate)) return false;
    if (semester.endDate && key > toDateKey(semester.endDate)) return false;
    return true;
}

// Dựng lịch (buổi học + deadline bài tập) cho khoảng [start, end).
async function buildSchedule(start, end, query = {}, userId) {
    // Phạm vi môn học (của user, theo học kỳ nếu có)
    const subjectFilter = { userId: String(userId) };
    if (query.semesterId) {
        if (!isValidId(query.semesterId)) throw new ServiceError('Học kỳ không hợp lệ', 400);
        subjectFilter.semesterId = new ObjectId(query.semesterId);
    }
    const subjects = await subjectRepository.findAll(subjectFilter);
    const subjectMap = new Map(subjects.map((s) => [s._id.toString(), s]));

    // Nạp các học kỳ liên quan để biết khoảng thời gian (kỳ đã kết thúc thì không còn buổi học)
    const semesterIds = [...new Set(
        subjects.filter((s) => s.semesterId).map((s) => s.semesterId.toString())
    )];
    const semesters = semesterIds.length
        ? await semesterRepository.findAll({ _id: { $in: semesterIds.map((id) => new ObjectId(id)) } })
        : [];
    const semesterMap = new Map(semesters.map((s) => [s._id.toString(), s]));

    // Bài tập của user có hạn nộp trong khoảng (giới hạn theo môn của kỳ nếu lọc học kỳ)
    const assignmentFilter = { userId: String(userId), dueDate: { $gte: start, $lt: end } };
    if (query.semesterId) {
        assignmentFilter.subjectId = { $in: subjects.map((s) => s._id) };
    }
    const assignments = await assignmentRepository.findAll(assignmentFilter);

    const items = [];

    // 1) Buổi học: lặp từng ngày trong khoảng, khớp dayOfWeek, trong thời gian học kỳ
    for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) {
        const dow = dayOfWeekOf(d);
        const dateKey = toDateKey(d);
        for (const subject of subjects) {
            const semester = subject.semesterId ? semesterMap.get(subject.semesterId.toString()) : null;
            if (!isWithinSemester(d, semester)) continue;
            for (const sch of subject.schedules || []) {
                if (sch.dayOfWeek !== dow) continue;
                items.push({
                    type: 'class',
                    subjectId: subject._id,
                    subjectName: subject.name,
                    color: subject.color || null,
                    teacher: subject.teacher || null,
                    room: sch.room || null,
                    dayOfWeek: sch.dayOfWeek,
                    startTime: sch.startTime,
                    date: dateKey,
                });
            }
        }
    }

    // 2) Deadline bài tập
    for (const a of assignments) {
        const subject = a.subjectId ? subjectMap.get(a.subjectId.toString()) : null;
        items.push({
            type: 'assignment',
            id: a._id,
            title: a.title,
            subjectId: a.subjectId || null,
            subjectName: subject ? subject.name : null,
            color: subject ? subject.color || null : null,
            startTime: toTimeKey(a.dueDate),
            dueDate: a.dueDate,
            priority: a.priority || null,
            status: a.status || null,
            date: toDateKey(a.dueDate),
        });
    }

    // Gom nhóm theo ngày, sắp xếp theo giờ bắt đầu
    const groups = new Map();
    for (const item of items) {
        if (!groups.has(item.date)) groups.set(item.date, []);
        groups.get(item.date).push(item);
    }

    const days = Array.from(groups.entries())
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([date, dayItems]) => ({
            date,
            items: dayItems.sort((a, b) => a.startTime.localeCompare(b.startTime)),
        }));

    return { from: start, to: end, total: items.length, days };
}

// Lấy thời điểm tham chiếu từ query (from/to ưu tiên, rồi date/month, mặc định hôm nay)
function resolveRef(query) {
    if (query.month) {
        // "YYYY-MM"
        const ref = new Date(`${query.month}-01T00:00:00`);
        if (isNaN(ref.getTime())) throw new ServiceError('Tháng không hợp lệ (YYYY-MM)', 400);
        return ref;
    }
    return query.date || Date.now();
}

// Lịch theo tuần. query.date | query.from+to | query.semesterId
async function getWeekly(query = {}, userId) {
    let start;
    let end;
    if (query.from && query.to) {
        start = new Date(query.from);
        end = new Date(query.to);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            throw new ServiceError('Khoảng thời gian không hợp lệ', 400);
        }
    } else {
        ({ start, end } = getWeekRange(query.date || Date.now()));
    }
    return buildSchedule(start, end, query, userId);
}

// Lịch theo tháng. query.month ("YYYY-MM") | query.date | query.from+to | query.semesterId
async function getMonthly(query = {}, userId) {
    let start;
    let end;
    if (query.from && query.to) {
        start = new Date(query.from);
        end = new Date(query.to);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            throw new ServiceError('Khoảng thời gian không hợp lệ', 400);
        }
    } else {
        ({ start, end } = getMonthRange(resolveRef(query)));
    }
    return buildSchedule(start, end, query, userId);
}

module.exports = { getWeekly, getMonthly, ServiceError };
