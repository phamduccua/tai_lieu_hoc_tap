require("dotenv").config();
const amqp = require('amqplib');

const url = process.env.RABBITMQ_URL || 'amqp://admin:admin123@localhost:5672';
const RAG_QUEUE = process.env.RAG_QUEUE || 'rag_queue';
const EMAIL_QUEUE = process.env.EMAIL_QUEUE || 'email_queue';

let connection = null;
let channel = null;
const assertedQueues = new Set();

async function getConnection() {
    if (connection) return connection;

    connection = await amqp.connect(url);
    connection.on('close', () => {
        connection = null;
        channel = null;
        assertedQueues.clear();
    });
    connection.on('error', () => {
        connection = null;
        channel = null;
        assertedQueues.clear();
    });
    return connection;
}

async function getChannel() {
    if (channel) return channel;
    const conn = await getConnection();
    channel = await conn.createChannel();
    return channel;
}

// Gửi message vào queue (durable + persistent để không mất khi RabbitMQ restart)
async function publishToQueue(queue, message) {
    const ch = await getChannel();
    if (!assertedQueues.has(queue)) {
        await ch.assertQueue(queue, { durable: true });
        assertedQueues.add(queue);
    }
    ch.sendToQueue(queue, Buffer.from(JSON.stringify(message)), {
        persistent: true,
        contentType: 'application/json',
    });
}

async function publishToRag(message) {
    return publishToQueue(RAG_QUEUE, message);
}

async function publishEmail(message) {
    return publishToQueue(EMAIL_QUEUE, message);
}

module.exports = {
    getConnection,
    publishToQueue,
    publishToRag,
    publishEmail,
    RAG_QUEUE,
    EMAIL_QUEUE,
};
