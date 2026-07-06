require("dotenv").config();
const { getConnection, EMAIL_QUEUE } = require('../config/rabbitmq_config');
const { sendVerificationEmail } = require('../config/mail_config');

// Worker gửi email bất đồng bộ: consume queue email_queue do API publish vào.
// Chạy riêng process: npm run mail-worker

async function handleMessage(message) {
    switch (message.type) {
        case 'email.verify':
            await sendVerificationEmail({
                to: message.to,
                name: message.name,
                code: message.code,
            });
            console.log(`[mail] Đã gửi mã xác thực tới ${message.to}`);
            break;
        default:
            console.warn(`[mail] Bỏ qua message không rõ loại: ${message.type}`);
    }
}

async function start() {
    const connection = await getConnection();
    const channel = await connection.createChannel();

    await channel.assertQueue(EMAIL_QUEUE, { durable: true });
    channel.prefetch(1);

    channel.consume(EMAIL_QUEUE, async (msg) => {
        if (!msg) return;
        try {
            const message = JSON.parse(msg.content.toString());
            await handleMessage(message);
            channel.ack(msg);
        } catch (err) {
            console.error('[mail] Gửi email thất bại:', err.message);
            // Thử lại đúng 1 lần: lần đầu lỗi thì requeue, lỗi lần nữa thì bỏ
            channel.nack(msg, false, !msg.fields.redelivered);
        }
    });

    console.log(`[mail] Đang chờ message trên queue '${EMAIL_QUEUE}'...`);

    connection.on('close', () => {
        console.error('[mail] Mất kết nối RabbitMQ, thử lại sau 5s...');
        setTimeout(() => start().catch(retryLater), 5000);
    });
}

function retryLater(err) {
    console.error('[mail] Không kết nối được RabbitMQ:', err.message);
    setTimeout(() => start().catch(retryLater), 5000);
}

start().catch(retryLater);
