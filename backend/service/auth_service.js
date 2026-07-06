const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const userRepository = require('../repository/user_repository');
const { publishEmail } = require('../config/rabbitmq_config');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const VERIFY_CODE_TTL_MS = 10 * 60 * 1000; // mã OTP hiệu lực 10 phút
const VERIFY_MAX_ATTEMPTS = 5;             // nhập sai tối đa 5 lần thì phải xin mã mới
const RESEND_COOLDOWN_MS = 60 * 1000;      // chờ 60s giữa 2 lần gửi mã

function generateVerifyCode() {
    // Mã 6 số, dùng crypto để không đoán được
    return String(crypto.randomInt(100000, 1000000));
}

async function buildVerifyFields(code) {
    return {
        emailVerified: false,
        verifyCodeHash: await bcrypt.hash(code, 10),
        verifyCodeExpires: new Date(Date.now() + VERIFY_CODE_TTL_MS),
        verifyCodeSentAt: new Date(),
        verifyAttempts: 0,
    };
}

function signToken(user) {
    if (!JWT_SECRET) {
        throw new ServiceError('Thiếu cấu hình JWT_SECRET', 500);
    }
    return jwt.sign(
        {
            userId: String(user._id),
            email: user.email,
            name: user.name,
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN }
    );
}

// Admin xác định qua env ADMIN_EMAILS (danh sách email cách nhau bởi dấu phẩy)
function resolveRole(email) {
    const adminEmails = (process.env.ADMIN_EMAILS || '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
    return adminEmails.includes(String(email).toLowerCase()) ? 'admin' : 'user';
}

// Không trả passwordHash về client
function toPublicUser(user) {
    return {
        _id: user._id,
        email: user.email,
        name: user.name,
        avatar: user.avatar || null,
        provider: user.provider,
        role: user.role || 'user',
        storageLimitMB: user.storageLimitMB || null,
    };
}

async function register({ email, password, name }) {
    if (!email || !EMAIL_REGEX.test(String(email).trim())) {
        throw new ServiceError('Email không hợp lệ', 400);
    }
    if (!password || String(password).length < 6) {
        throw new ServiceError('Mật khẩu phải có ít nhất 6 ký tự', 400);
    }
    if (!name || String(name).trim() === '') {
        throw new ServiceError('Tên là bắt buộc', 400);
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const existing = await userRepository.findByEmail(normalizedEmail);
    if (existing) {
        throw new ServiceError('Email đã được đăng ký', 409);
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const code = generateVerifyCode();
    const now = new Date();

    const user = await userRepository.create({
        email: normalizedEmail,
        name: String(name).trim(),
        passwordHash,
        provider: 'local',
        role: resolveRole(normalizedEmail),
        storageLimitMB: null, // null = dùng giới hạn mặc định, admin có thể tăng riêng
        avatar: null,
        ...(await buildVerifyFields(code)),
        createdAt: now,
        updatedAt: now,
    });

    // Đẩy việc gửi mail sang RabbitMQ để API trả về ngay, mail_worker sẽ gửi thật sự.
    // Publish thất bại (RabbitMQ chết) thì xoá user để có thể đăng ký lại.
    try {
        await publishEmail({
            type: 'email.verify',
            to: user.email,
            name: user.name,
            code,
        });
    } catch (err) {
        console.error('Đẩy email xác thực vào queue thất bại:', err.message);
        await userRepository.removeById(user._id);
        throw new ServiceError('Không gửi được email xác thực, vui lòng thử lại', 502);
    }

    return {
        email: user.email,
        message: 'Đã gửi mã xác thực đến email của bạn',
    };
}

// Xác thực mã OTP sau khi đăng ký, thành công thì trả token đăng nhập luôn
async function verifyEmail({ email, code }) {
    if (!email || !code) {
        throw new ServiceError('Email và mã xác thực là bắt buộc', 400);
    }

    const user = await userRepository.findByEmail(email);
    if (!user) throw new ServiceError('Tài khoản không tồn tại', 404);
    if (user.emailVerified !== false) {
        throw new ServiceError('Tài khoản đã được xác thực, hãy đăng nhập', 400);
    }

    if (!user.verifyCodeHash || !user.verifyCodeExpires || user.verifyCodeExpires < new Date()) {
        throw new ServiceError('Mã xác thực đã hết hạn, vui lòng xin mã mới', 400);
    }
    if (user.verifyAttempts >= VERIFY_MAX_ATTEMPTS) {
        throw new ServiceError('Nhập sai quá nhiều lần, vui lòng xin mã mới', 429);
    }

    const matched = await bcrypt.compare(String(code).trim(), user.verifyCodeHash);
    if (!matched) {
        await userRepository.update(user._id, {
            verifyAttempts: (user.verifyAttempts || 0) + 1,
        });
        throw new ServiceError('Mã xác thực không đúng', 400);
    }

    const verified = await userRepository.update(user._id, {
        emailVerified: true,
        verifyCodeHash: null,
        verifyCodeExpires: null,
        verifyAttempts: 0,
        updatedAt: new Date(),
    });

    return { token: signToken(verified), user: toPublicUser(verified) };
}

// Gửi lại mã xác thực (cooldown 60s)
async function resendVerifyCode({ email }) {
    if (!email) throw new ServiceError('Email là bắt buộc', 400);

    const user = await userRepository.findByEmail(email);
    if (!user) throw new ServiceError('Tài khoản không tồn tại', 404);
    if (user.emailVerified !== false) {
        throw new ServiceError('Tài khoản đã được xác thực, hãy đăng nhập', 400);
    }

    if (user.verifyCodeSentAt && Date.now() - user.verifyCodeSentAt.getTime() < RESEND_COOLDOWN_MS) {
        const waitSec = Math.ceil(
            (RESEND_COOLDOWN_MS - (Date.now() - user.verifyCodeSentAt.getTime())) / 1000
        );
        throw new ServiceError(`Vui lòng chờ ${waitSec} giây rồi thử lại`, 429);
    }

    const code = generateVerifyCode();
    await userRepository.update(user._id, {
        ...(await buildVerifyFields(code)),
        updatedAt: new Date(),
    });

    await publishEmail({
        type: 'email.verify',
        to: user.email,
        name: user.name,
        code,
    });

    return { email: user.email, message: 'Đã gửi lại mã xác thực' };
}

async function login({ email, password }) {
    if (!email || !password) {
        throw new ServiceError('Email và mật khẩu là bắt buộc', 400);
    }

    const user = await userRepository.findByEmail(email);
    // Trả cùng một thông báo để không lộ email nào đã đăng ký
    if (!user || !user.passwordHash) {
        throw new ServiceError('Email hoặc mật khẩu không đúng', 401);
    }

    const matched = await bcrypt.compare(String(password), user.passwordHash);
    if (!matched) {
        throw new ServiceError('Email hoặc mật khẩu không đúng', 401);
    }

    if (user.emailVerified === false) {
        throw new ServiceError('Email chưa được xác thực, vui lòng kiểm tra hộp thư', 403);
    }

    // Email vừa được thêm vào ADMIN_EMAILS thì nâng quyền khi đăng nhập
    let currentUser = user;
    if (resolveRole(user.email) === 'admin' && user.role !== 'admin') {
        currentUser = await userRepository.update(user._id, { role: 'admin', updatedAt: new Date() });
    }

    return { token: signToken(currentUser), user: toPublicUser(currentUser) };
}

// SSO Google: client lấy idToken từ Google rồi gửi lên, backend verify và cấp JWT riêng
async function googleLogin({ idToken }) {
    if (!idToken) {
        throw new ServiceError('idToken là bắt buộc', 400);
    }
    if (!GOOGLE_CLIENT_ID) {
        throw new ServiceError('Thiếu cấu hình GOOGLE_CLIENT_ID', 500);
    }

    let payload;
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken,
            audience: GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
    } catch (err) {
        throw new ServiceError('idToken Google không hợp lệ', 401);
    }

    if (!payload.email_verified) {
        throw new ServiceError('Email Google chưa được xác minh', 401);
    }

    const email = String(payload.email).toLowerCase();
    const now = new Date();

    let user = await userRepository.findByEmail(email);
    if (!user) {
        user = await userRepository.create({
            email,
            name: payload.name || email,
            passwordHash: null,
            provider: 'google',
            role: resolveRole(email),
            storageLimitMB: null,
            googleId: payload.sub,
            avatar: payload.picture || null,
            emailVerified: true, // Google đã xác minh email nên không cần OTP
            createdAt: now,
            updatedAt: now,
        });
    } else if (!user.googleId || user.emailVerified === false) {
        // Tài khoản local trùng email: liên kết thêm Google.
        // Google đã xác minh email nên coi như đã xác thực luôn.
        user = await userRepository.update(user._id, {
            googleId: payload.sub,
            avatar: user.avatar || payload.picture || null,
            emailVerified: true,
            verifyCodeHash: null,
            verifyCodeExpires: null,
            updatedAt: now,
        });
    }

    return { token: signToken(user), user: toPublicUser(user) };
}

async function getProfile(userId) {
    const user = await userRepository.findById(userId);
    if (!user) throw new ServiceError('Không tìm thấy người dùng', 404);
    return toPublicUser(user);
}

const SPRING_UPLOAD_URL = process.env.SPRING_UPLOAD_URL || 'http://localhost:8080';
const AVATAR_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);

// Đổi avatar: upload ảnh qua Spring vào MinIO, lưu objectName vào user
async function updateAvatar(userId, file) {
    if (!file) throw new ServiceError('Chưa chọn ảnh', 400);

    const ext = (file.originalname.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (!AVATAR_EXTENSIONS.has(ext)) {
        throw new ServiceError('Avatar phải là ảnh (jpg, png, gif, webp)', 400);
    }

    const user = await userRepository.findById(userId);
    if (!user) throw new ServiceError('Không tìm thấy người dùng', 404);

    const form = new FormData();
    form.append('file', new Blob([file.buffer], { type: file.mimetype }), file.originalname);

    let response;
    try {
        response = await fetch(`${SPRING_UPLOAD_URL}/file/upload`, { method: 'PUT', body: form });
    } catch (err) {
        throw new ServiceError('Không kết nối được dịch vụ lưu trữ file', 502);
    }
    if (!response.ok) throw new ServiceError('Upload avatar thất bại', 502);
    const uploadResult = await response.json();

    const updated = await userRepository.update(userId, {
        avatar: uploadResult.objectName,
        updatedAt: new Date(),
    });

    // Xoá avatar cũ trong MinIO (avatar Google là URL http thì bỏ qua), lỗi cũng không sao
    if (user.avatar && !String(user.avatar).startsWith('http')) {
        fetch(`${SPRING_UPLOAD_URL}/file/${user.avatar}`, { method: 'DELETE' }).catch(() => {});
    }

    return toPublicUser(updated);
}

// Stream ảnh avatar từ Spring/MinIO (route public để <Image> hiển thị không cần token)
async function getAvatarStream(objectName) {
    let response;
    try {
        response = await fetch(`${SPRING_UPLOAD_URL}/file/download/${objectName}`);
    } catch (err) {
        throw new ServiceError('Không kết nối được dịch vụ lưu trữ file', 502);
    }
    if (!response.ok) throw new ServiceError('Không tìm thấy ảnh', 404);
    return response.body;
}

module.exports = {
    register,
    login,
    googleLogin,
    verifyEmail,
    resendVerifyCode,
    getProfile,
    updateAvatar,
    getAvatarStream,
    ServiceError,
};
