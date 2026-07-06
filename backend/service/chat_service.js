const OpenAI = require('openai');
const chatUsageRepository = require('../repository/chat_usage_repository');
const chatHistoryRepository = require('../repository/chat_history_repository');
const userRepository = require('../repository/user_repository');

class ServiceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const RAG_SERVICE_URL = process.env.RAG_SERVICE_URL || 'http://localhost:8000';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const RAG_CHUNK_LIMIT = Number(process.env.RAG_CHUNK_LIMIT) || 10;
const MAX_RECENT = 4;           // 2 cặp user+assistant gần nhất gửi kèm
const SUMMARIZE_EVERY = 10;     // Tóm tắt sau mỗi 10 lượt (tính cả user+assistant)

// Giới hạn lượt chat mỗi ngày (mặc định từ env, từng user có thể được admin đổi riêng)
const DEFAULT_CHAT_DAILY_LIMIT = Number(process.env.CHAT_DAILY_LIMIT) || 20;

// Kiểm tra và trừ lượt chat trong ngày; hết lượt thì chặn
async function checkChatLimit(userId) {
    const user = await userRepository.findById(userId);
    const limit = user?.chatDailyLimit || DEFAULT_CHAT_DAILY_LIMIT;
    const used = await chatUsageRepository.getTodayCount(userId);
    if (used >= limit) {
        throw new ServiceError('Bạn đã hết lượt chat hôm nay, vui lòng quay lại vào ngày mai', 429);
    }
    await chatUsageRepository.incrementToday(userId);
}

let openaiClient = null;
function getOpenAI() {
    if (!process.env.OPENAI_API_KEY) {
        throw new ServiceError('Thiếu cấu hình OPENAI_API_KEY', 500);
    }
    if (!openaiClient) {
        openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    }
    return openaiClient;
}

// Lấy các chunk liên quan từ rag_service theo userId (+ docId nếu chat trong 1 tài liệu)
async function retrieveContext({ userId, query, docId }) {
    try {
        const response = await fetch(`${RAG_SERVICE_URL}/search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, query, docId: docId || null, limit: RAG_CHUNK_LIMIT }),
        });
        if (!response.ok) return [];
        const body = await response.json();
        return body.data || [];
    } catch (err) {
        // rag_service không chạy thì vẫn chat được, chỉ không có ngữ cảnh tài liệu
        console.error('Không lấy được ngữ cảnh từ rag_service:', err.message);
        return [];
    }
}

// Gộp các chunk cùng file → chỉ giữ 1 source mỗi file (theo docId)
function deduplicateSources(chunks) {
    const sourceMap = new Map();
    chunks.forEach((c) => {
        const key = c.source.docId;
        if (!sourceMap.has(key)) {
            sourceMap.set(key, {
                docId: c.source.docId,
                fileName: c.source.fileName,
                score: c.score,
            });
        }
    });
    return [...sourceMap.values()].map((s, i) => ({ index: i + 1, ...s }));
}

function buildMessages({ query, recentMessages, chunks, summary }) {
    let systemPrompt =
        'Bạn là trợ lý học tập, trả lời bằng tiếng Việt, ngắn gọn và chính xác.\n' +
        'Luôn trả lời bằng định dạng Markdown (dùng heading, bullet, bold, bảng khi phù hợp).';

    if (chunks.length > 0) {
        const context = chunks
            .map((c, i) => `[${i + 1}] (${c.source.fileName})\n${c.text}`)
            .join('\n\n');
        systemPrompt +=
            '\n\nDưới đây là các đoạn trích từ tài liệu của người dùng. ' +
            'Ưu tiên trả lời dựa trên các đoạn này và ghi rõ nguồn theo dạng [1], [2]... khi trích dẫn. ' +
            'Nếu tài liệu không có thông tin liên quan, hãy nói rõ rồi trả lời theo kiến thức chung.\n\n' +
            context;
    }

    const messages = [{ role: 'system', content: systemPrompt }];

    // Tóm tắt cuộc hội thoại trước đó (nếu có)
    if (summary) {
        messages.push({
            role: 'system',
            content: `Tóm tắt cuộc hội thoại trước đó:\n${summary}`,
        });
    }

    // Chỉ giữ các tin nhắn gần nhất (đã lấy từ DB hoặc frontend)
    if (Array.isArray(recentMessages)) {
        for (const item of recentMessages.slice(-MAX_RECENT)) {
            if (
                item &&
                ['user', 'assistant'].includes(item.role) &&
                typeof item.content === 'string' &&
                item.content.trim() !== ''
            ) {
                messages.push({ role: item.role, content: item.content });
            }
        }
    }

    messages.push({ role: 'user', content: query });
    return messages;
}

// Tóm tắt hội thoại bằng OpenAI (chạy nền, không block response)
async function summarizeConversation(conversationId) {
    try {
        const conv = await chatHistoryRepository.getConversationById(conversationId);
        if (!conv) return;

        // Lấy các tin nhắn chưa được tóm tắt
        const unsummarized = conv.messages.slice(conv.lastSummarizedAt);
        if (unsummarized.length < SUMMARIZE_EVERY) return;

        const previousSummary = conv.summary
            ? `Tóm tắt trước đó: ${conv.summary}\n\n`
            : '';

        const transcript = unsummarized
            .map((m) => `${m.role === 'user' ? 'Người dùng' : 'Trợ lý'}: ${m.content}`)
            .join('\n');

        const client = getOpenAI();
        const response = await client.chat.completions.create({
            model: OPENAI_MODEL,
            messages: [
                {
                    role: 'system',
                    content:
                        'Tóm tắt cuộc hội thoại sau thành 1 đoạn ngắn gọn (3-5 câu), ' +
                        'giữ lại các thông tin quan trọng và ngữ cảnh chính.',
                },
                {
                    role: 'user',
                    content: `${previousSummary}Hội thoại mới:\n${transcript}`,
                },
            ],
        });

        const summary = response.choices?.[0]?.message?.content;
        if (summary) {
            await chatHistoryRepository.updateSummary(
                conversationId,
                summary,
                conv.messages.length,
            );
            console.log(`[chat] Đã tóm tắt hội thoại ${conversationId}`);
        }
    } catch (err) {
        console.error(`[chat] Lỗi tóm tắt hội thoại ${conversationId}:`, err.message);
    }
}

// Trả về { sources, conversationId, stream }
async function chatStream({ userId, query, docId, conversationId }) {
    if (!query || String(query).trim() === '') {
        throw new ServiceError('Câu hỏi không được để trống', 400);
    }

    await checkChatLimit(userId);

    // Nếu có conversationId, load hội thoại cũ; nếu không, tạo mới
    let conversation = null;
    let summary = null;
    let recentMessages = [];

    if (conversationId) {
        conversation = await chatHistoryRepository.getConversation(conversationId, userId);
    }

    if (conversation) {
        summary = conversation.summary;
        // Lấy MAX_RECENT tin nhắn gần nhất từ DB
        recentMessages = conversation.messages
            .filter((m) => m.content && m.content.trim() !== '')
            .slice(-MAX_RECENT)
            .map((m) => ({ role: m.role, content: m.content }));
    } else {
        // Tạo cuộc hội thoại mới
        conversationId = await chatHistoryRepository.createConversation(userId, docId);
    }

    const chunks = await retrieveContext({ userId, query, docId });
    const sources = deduplicateSources(chunks);

    // Lưu tin nhắn user vào DB
    await chatHistoryRepository.addMessage(conversationId, {
        role: 'user',
        content: String(query),
    });

    const client = getOpenAI();
    const stream = await client.chat.completions.create({
        model: OPENAI_MODEL,
        messages: buildMessages({
            query: String(query),
            recentMessages,
            chunks,
            summary,
        }),
        stream: true,
    });

    // Thu thập toàn bộ response để lưu vào DB sau khi stream xong
    let fullResponse = '';

    async function* textStream() {
        for await (const part of stream) {
            const delta = part.choices?.[0]?.delta?.content;
            if (delta) {
                fullResponse += delta;
                yield delta;
            }
        }

        // Stream xong → lưu tin nhắn assistant vào DB
        try {
            await chatHistoryRepository.addMessage(conversationId, {
                role: 'assistant',
                content: fullResponse,
                sources,
            });

            // Kiểm tra có cần tóm tắt không (chạy nền, không block)
            const conv = await chatHistoryRepository.getConversation(conversationId, userId);
            if (conv && conv.messageCount - conv.lastSummarizedAt >= SUMMARIZE_EVERY) {
                // Chạy nền, không await
                summarizeConversation(conversationId);
            }
        } catch (err) {
            console.error('[chat] Lỗi lưu tin nhắn assistant:', err.message);
        }
    }

    return { sources, conversationId, stream: textStream() };
}

// Lấy danh sách cuộc hội thoại
async function getConversations(userId, page, limit) {
    return chatHistoryRepository.listConversations(userId, page, limit);
}

// Lấy chi tiết cuộc hội thoại
async function getConversationDetail(conversationId, userId) {
    const conv = await chatHistoryRepository.getConversation(conversationId, userId);
    if (!conv) {
        throw new ServiceError('Không tìm thấy cuộc hội thoại', 404);
    }
    return conv;
}

// Xoá cuộc hội thoại
async function deleteConversation(conversationId, userId) {
    const deleted = await chatHistoryRepository.deleteConversation(conversationId, userId);
    if (!deleted) {
        throw new ServiceError('Không tìm thấy cuộc hội thoại', 404);
    }
}

module.exports = {
    chatStream,
    getConversations,
    getConversationDetail,
    deleteConversation,
    ServiceError,
};
