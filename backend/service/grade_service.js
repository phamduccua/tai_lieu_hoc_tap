const semesterRepository = require('../repository/semester_repository');
const subjectRepository = require('../repository/subject_repository');

// Xếp loại học lực theo CPA hệ 4 (chuẩn thang 4.0). Có thể chỉnh ngưỡng nếu trường khác.
function classify(gpa) {
    if (gpa === null || gpa === undefined) return null;
    if (gpa >= 3.6) return 'Xuất sắc';
    if (gpa >= 3.2) return 'Giỏi';
    if (gpa >= 2.5) return 'Khá';
    if (gpa >= 2.0) return 'Trung bình';
    if (gpa >= 1.0) return 'Trung bình yếu';
    return 'Kém';
}

// Tính các chỉ số điểm từ một danh sách môn học.
function computeFromSubjects(subjects) {
    let totalCredits = 0;   // tổng tín chỉ tất cả môn
    let earnedCredits = 0;  // tín chỉ tích lũy (môn đã có điểm và đạt)
    let cpaCredits = 0;     // tín chỉ dùng để tính CPA
    let weightedSum = 0;    // Σ(score4 × credits)

    for (const s of subjects) {
        const credits = Number(s.credits) || 0;
        totalCredits += credits;

        const hasScore = s.score4 !== undefined && s.score4 !== null && !isNaN(Number(s.score4));
        if (!hasScore || credits <= 0) continue;

        const score4 = Number(s.score4);
        if (score4 > 0) earnedCredits += credits; // đạt môn (qua môn)

        if (s.useForCPA !== false) {
            cpaCredits += credits;
            weightedSum += score4 * credits;
        }
    }

    const gpa = cpaCredits > 0 ? Number((weightedSum / cpaCredits).toFixed(2)) : null;

    return { gpa, totalCredits, earnedCredits, cpaCredits, classification: classify(gpa) };
}

// Sắp xếp học kỳ theo thời gian giảm dần (kỳ mới nhất lên đầu)
function sortSemesters(semesters) {
    return [...semesters].sort((a, b) => {
        const ax = a.startDate ? new Date(a.startDate).getTime() : new Date(a.createdAt || 0).getTime();
        const bx = b.startDate ? new Date(b.startDate).getTime() : new Date(b.createdAt || 0).getTime();
        return bx - ax;
    });
}

// Tổng hợp toàn bộ trang Điểm số: CPA tích lũy + điểm theo từng kỳ.
async function getSummary(userId) {
    const [semesters, subjects] = await Promise.all([
        semesterRepository.findAll({ userId: String(userId) }),
        subjectRepository.findAll({ userId: String(userId) }),
    ]);

    // Gom môn theo học kỳ
    const subjectsBySemester = new Map();
    for (const s of subjects) {
        const key = s.semesterId ? s.semesterId.toString() : 'none';
        if (!subjectsBySemester.has(key)) subjectsBySemester.set(key, []);
        subjectsBySemester.get(key).push(s);
    }

    // CPA tích lũy toàn khóa
    const overall = computeFromSubjects(subjects);

    // Điểm theo từng kỳ
    const bySemester = sortSemesters(semesters).map((sem) => {
        const list = subjectsBySemester.get(sem._id.toString()) || [];
        const stats = computeFromSubjects(list);
        return {
            semesterId: sem._id,
            title: sem.title,
            year: sem.year,
            isCurrent: sem.isCurrent === true,
            subjectCount: list.length,
            gpa: stats.gpa,
            totalCredits: stats.totalCredits,
            earnedCredits: stats.earnedCredits,
            classification: stats.classification,
        };
    });

    return {
        cpa: overall.gpa,
        scale: 4,
        classification: overall.classification,
        earnedCredits: overall.earnedCredits,
        totalCredits: overall.totalCredits,
        semesterCount: semesters.length,
        bySemester,
    };
}

module.exports = { getSummary, classify };
