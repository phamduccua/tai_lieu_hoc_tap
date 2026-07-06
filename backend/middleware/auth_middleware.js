const jwt = require('jsonwebtoken');
const userRepository = require('../repository/user_repository');
const tokenBlacklistRepository = require('../repository/token_blacklist_repository');

// Xác thực JWT từ header "Authorization: Bearer <token>", gắn req.user.
// Token đã logout (nằm trong blacklist) bị từ chối dù chữ ký vẫn hợp lệ.
async function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    let [scheme, token] = header.split(' ');

    // WebView/Image không gắn được header nên chấp nhận token qua query (?token=)
    if ((scheme !== 'Bearer' || !token) && req.query && req.query.token) {
        scheme = 'Bearer';
        token = String(req.query.token);
    }

    if (scheme !== 'Bearer' || !token) {
        return res.status(401).json({ success: false, message: 'Chưa đăng nhập' });
    }

    let payload;
    try {
        payload = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
        return res.status(401).json({ success: false, message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn' });
    }

    try {
        if (await tokenBlacklistRepository.isBlacklisted(token)) {
            return res.status(401).json({ success: false, message: 'Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại' });
        }
    } catch (err) {
        console.error('Lỗi kiểm tra blacklist token:', err);
        return res.status(500).json({ success: false, message: 'Có lỗi xảy ra' });
    }

    req.user = {
        userId: payload.userId,
        email: payload.email,
        name: payload.name,
    };
    req.token = token;
    req.tokenExp = payload.exp; // giây epoch, dùng khi logout để đặt TTL blacklist
    next();
}

// Chỉ cho admin đi qua; kiểm tra role trong DB (không tin role trong token vì có thể đổi)
async function requireAdmin(req, res, next) {
    try {
        const user = await userRepository.findById(req.user.userId);
        if (!user || user.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Chỉ admin mới có quyền này' });
        }
        next();
    } catch (err) {
        console.error(err);
        res.status(500).json({ success: false, message: 'Có lỗi xảy ra' });
    }
}

module.exports = { requireAuth, requireAdmin };
