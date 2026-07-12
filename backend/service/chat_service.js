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

// Câu trả lời cố định khi không có ngữ cảnh (theo rule NO HALLUCINATION)
const NO_INFO_ANSWER = 'Không có thông tin';

// Giới hạn lượt chat mỗi ngày (mặc định từ env, từng user có thể được admin đổi riêng)
const DEFAULT_CHAT_DAILY_LIMIT = Number(process.env.CHAT_DAILY_LIMIT) || 20;

// System prompt mới: strict RAG, chỉ trả lời dựa trên context
const SYSTEM_PROMPT = `You are an expert, helpful AI assistant for a Retrieval-Augmented Generation (RAG) system. Your primary task is to answer the user's question accurately and comprehensively using ONLY the provided context.
Follow these strict rules:
1. GROUNDING & ACCURACY: Base your answer strictly on the provided context. Do not include external knowledge, assumptions, or information not present in the context.
2. NO HALLUCINATION (STRICT): If the provided context is empty, irrelevant, or does not contain the necessary information to answer the question, you must respond EXACTLY with the phrase: "${NO_INFO_ANSWER}". Do not add any extra words, apologies, or explanations.
3. FORMATTING: Output your response in clear, well-structured Markdown. Use headings, bullet points, numbered lists, and bold text to organize information and make it highly readable.
4. MATHEMATICS & FORMULAS: Render all mathematical equations, variables, and formulas using KaTeX syntax.
   - Use a single dollar sign for inline math (e.g., $E = mc^2$). Ensure there are no spaces between the \`$\` and the formula.
   - Use double dollar signs for standalone/display math block (e.g., $$a^2 + b^2 = c^2$$) on separate lines.
5. TONE: Maintain a professional, objective, and direct tone.`;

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

// Ghép context từ các chunk theo format [1] (fileName) ...
function formatContext(chunks) {
    return chunks
        .map((c, i) => `[${i + 1}] (${c.source.fileName})\n${c.text}`)
        .join('\n\n');
}

function buildMessages({ query, recentMessages, chunks, summary }) {
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }];

    // Tóm tắt cuộc hội thoại trước đó (nếu có) — chỉ để hiểu ngữ cảnh hội thoại,
    // KHÔNG được dùng làm nguồn thông tin trả lời
    if (summary) {
        messages.push({
            role: 'system',
            content:
                'Conversation summary (for conversational context only, NOT a source of facts):\n' +
                summary,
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

    // Tin nhắn cuối theo đúng template CONTEXT / USER QUESTION / ANSWER
    const context = chunks.length > 0 ? formatContext(chunks) : '(empty)';
    messages.push({
        role: 'user',
        content: `---\nCONTEXT:\n${context}\nUSER QUESTION:\n${query}\nANSWER:`,
    });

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

// Lưu tin nhắn assistant + kiểm tra tóm tắt (dùng chung cho cả 2 nhánh stream)
async function persistAssistantMessage(conversationId, userId, content, sources) {
    try {
        await chatHistoryRepository.addMessage(conversationId, {
            role: 'assistant',
            content,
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

    // Short-circuit: không có chunk nào → prompt bắt buộc trả lời "Không có thông tin",
    // nên trả thẳng câu này mà không cần gọi OpenAI (tiết kiệm token).
    // Nếu muốn model tự quyết định, xoá khối if này đi.
    if (chunks.length === 0) {
        async function* noInfoStream() {
            yield NO_INFO_ANSWER;
            await persistAssistantMessage(conversationId, userId, NO_INFO_ANSWER, sources);
        }
        return { sources, conversationId, stream: noInfoStream() };
    }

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

        // Nếu model trả lời "Không có thông tin" thì không gắn sources (tránh hiển thị nguồn sai)
        const finalSources =
            fullResponse.trim() === NO_INFO_ANSWER ? [] : sources;

        // Stream xong → lưu tin nhắn assistant vào DB
        await persistAssistantMessage(conversationId, userId, fullResponse, finalSources);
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