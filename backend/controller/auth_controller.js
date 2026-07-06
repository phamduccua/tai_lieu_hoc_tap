const express = require('express');
const multer = require('multer');
const { Readable } = require('stream');
const authService = require('../service/auth_service');
const tokenBlacklistRepository = require('../repository/token_blacklist_repository');
const { logActivity } = require('../service/log_service');
const { requireAuth } = require('../middleware/auth_middleware');

const router = express.Router();

// Avatar giữ trong memory để forward xuống Spring, tối đa 5MB
const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
});

function handleError(res, err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ success: false, message: err.message });
}

// POST /auth/register - Đăng ký tài khoản (email, password, name)
router.post('/register', async (req, res) => {
    try {
        const result = await authService.register(req.body);
        logActivity(null, 'auth.register', `Đăng ký: ${result.email}`);
        res.status(201).json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /auth/verify-email - Xác thực mã OTP (email, code), thành công trả về token
router.post('/verify-email', async (req, res) => {
    try {
        const result = await authService.verifyEmail(req.body);
        logActivity(result.user._id, 'auth.verify', `Xác thực email: ${result.user.email}`);
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /auth/resend-code - Gửi lại mã xác thực (email)
router.post('/resend-code', async (req, res) => {
    try {
        const result = await authService.resendVerifyCode(req.body);
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /auth/login - Đăng nhập (email, password)
router.post('/login', async (req, res) => {
    try {
        const result = await authService.login(req.body);
        logActivity(result.user._id, 'auth.login', `Đăng nhập: ${result.user.email}`);
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /auth/google - Đăng nhập SSO Google (idToken)
router.post('/google', async (req, res) => {
    try {
        const result = await authService.googleLogin(req.body);
        logActivity(result.user._id, 'auth.login', `Đăng nhập Google: ${result.user.email}`);
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
});

// POST /auth/avatar - Đổi avatar (form-data: avatar)
router.post('/avatar', requireAuth, (req, res) => {
    avatarUpload.single('avatar')(req, res, async (err) => {
        if (err) {
            const message = err.code === 'LIMIT_FILE_SIZE' ? 'Ảnh vượt quá 5MB' : err.message;
            return res.status(413).json({ success: false, message });
        }
        try {
            const user = await authService.updateAvatar(req.user.userId, req.file);
            res.json({ success: true, data: user });
        } catch (e) {
            handleError(res, e);
        }
    });
});

// GET /auth/avatar/:objectName - Hiển thị ảnh avatar (public, objectName là UUID khó đoán)
router.get('/avatar/:objectName', async (req, res) => {
    try {
        const stream = await authService.getAvatarStream(req.params.objectName);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        Readable.fromWeb(stream).pipe(res);
    } catch (err) {
        handleError(res, err);
    }
});

// POST /auth/logout - Đưa token hiện tại vào blacklist, không dùng lại được nữa
router.post('/logout', requireAuth, async (req, res) => {
    try {
        const expiresAt = new Date((req.tokenExp || 0) * 1000);
        await tokenBlacklistRepository.add(req.token, expiresAt);
        logActivity(req.user.userId, 'auth.logout', `Đăng xuất: ${req.user.email}`);
        res.json({ success: true, message: 'Đã đăng xuất' });
    } catch (err) {
        handleError(res, err);
    }
});

// GET /auth/me - Thông tin người dùng hiện tại
router.get('/me', requireAuth, async (req, res) => {
    try {
        const user = await authService.getProfile(req.user.userId);
        res.json({ success: true, data: user });
    } catch (err) {
        handleError(res, err);
    }
});

module.exports = router;
