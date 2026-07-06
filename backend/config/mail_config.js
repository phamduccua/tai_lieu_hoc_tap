require("dotenv").config();
const nodemailer = require('nodemailer');

// Dùng Gmail SMTP với App Password (tạo tại https://myaccount.google.com/apppasswords)
const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD;

let transporter = null;

function getTransporter() {
    if (!GMAIL_USER || !GMAIL_APP_PASSWORD) {
        throw new Error('Thiếu cấu hình GMAIL_USER / GMAIL_APP_PASSWORD');
    }
    if (!transporter) {
        transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            auth: {
                user: GMAIL_USER,
                pass: GMAIL_APP_PASSWORD,
            },
        });
    }
    return transporter;
}

async function sendVerificationEmail({ to, name, code }) {
    await getTransporter().sendMail({
        from: `"Tài liệu học tập" <${GMAIL_USER}>`,
        to,
        subject: `${code} là mã xác thực của bạn`,
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
                <h2>Xác thực email</h2>
                <p>Chào ${name},</p>
                <p>Mã xác thực tài khoản của bạn là:</p>
                <p style="font-size: 32px; font-weight: bold; letter-spacing: 8px; text-align: center;
                          background: #f4f4f4; padding: 16px; border-radius: 8px;">${code}</p>
                <p>Mã có hiệu lực trong <b>10 phút</b>. Nếu bạn không đăng ký tài khoản, hãy bỏ qua email này.</p>
            </div>
        `,
    });
}

module.exports = { sendVerificationEmail };
