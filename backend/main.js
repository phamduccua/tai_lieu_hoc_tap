const express = require('express');
const cors = require('cors');
const http = require('http');
const { connectDB } = require('./config/db_config');
const { initSocket } = require('./config/socket_config');
const semesterController = require('./controller/semester_controller');
const subjectController = require('./controller/subject_controller');
const assignmentController = require('./controller/assignment_controller');
const scheduleController = require('./controller/schedule_controller');
const gradeController = require('./controller/grade_controller');
const documentController = require('./controller/document_controller');
const authController = require('./controller/auth_controller');
const chatController = require('./controller/chat_controller');
const supportController = require('./controller/support_controller');
const adminController = require('./controller/admin_controller');
const testController = require('./controller/test');
const userRepository = require('./repository/user_repository');
const tokenBlacklistRepository = require('./repository/token_blacklist_repository');
const chatUsageRepository = require('./repository/chat_usage_repository');
const chatHistoryRepository = require('./repository/chat_history_repository');
const activityLogRepository = require('./repository/activity_log_repository');
const { requireAuth } = require('./middleware/auth_middleware');

const app = express();
const port = 3000;

// CORS để pdf.js viewer (WebView) và web client fetch được file
app.use(cors());
app.use(express.json());
app.use('/auth', authController);
app.use('/semesters', requireAuth, semesterController);
app.use('/subjects', requireAuth, subjectController);
app.use('/assignments', requireAuth, assignmentController);
app.use('/schedule', requireAuth, scheduleController);
app.use('/grades', requireAuth, gradeController);
app.use('/documents', requireAuth, documentController);
app.use('/chat', chatController);
app.use('/support', supportController);
app.use('/admin', adminController);
app.use('/test', testController);
async function start() {
    try {
        await connectDB();
        await userRepository.ensureIndexes();
        await tokenBlacklistRepository.ensureIndexes();
        await chatUsageRepository.ensureIndexes();
        await chatHistoryRepository.ensureIndexes();
        await activityLogRepository.ensureIndexes();

        // Bọc express bằng http server để gắn Socket.IO (chat hỗ trợ realtime)
        const server = http.createServer(app);
        initSocket(server);

        server.listen(port, () => {
            console.log(`Example app listening on port ${port}`)
        });
    } catch (err) {
        console.error("Không thể khởi động server:", err);
        process.exit(1);
    }
}

start();
