const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const userRepository = require('../repository/user_repository');

let io = null;

// Realtime cho chat hỗ trợ: mỗi user vào room riêng "user:<id>", admin vào thêm room "admins".
// Gửi tin qua REST, nhận tin realtime qua socket event "support:message".
function initSocket(server) {
    io = new Server(server, {
        cors: { origin: '*' },
    });

    // Xác thực JWT từ handshake trước khi cho kết nối
    io.use(async (socket, next) => {
        try {
            const token = socket.handshake.auth?.token;
            const payload = jwt.verify(token, process.env.JWT_SECRET);
            socket.userId = payload.userId;
            const user = await userRepository.findById(payload.userId);
            socket.isAdmin = user?.role === 'admin';
            next();
        } catch (err) {
            next(new Error('Chưa đăng nhập hoặc phiên hết hạn'));
        }
    });

    io.on('connection', (socket) => {
        socket.join(`user:${socket.userId}`);
        if (socket.isAdmin) socket.join('admins');
    });

    return io;
}

function getIO() {
    return io;
}

// Đẩy tin nhắn hỗ trợ mới tới đúng người nhận (user liên quan + tất cả admin)
function emitSupportMessage(message) {
    if (!io) return;
    io.to(`user:${message.userId}`).to('admins').emit('support:message', message);
}

module.exports = { initSocket, getIO, emitSupportMessage };
