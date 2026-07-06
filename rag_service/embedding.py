import os

from dotenv import load_dotenv
from openai import OpenAI

# Nạp key: ưu tiên rag_service/.env, không có thì dùng chung backend/.env
load_dotenv()
load_dotenv(os.path.join(os.path.dirname(__file__), "..", "backend", ".env"))

# Model embedding của OpenAI
EMBED_MODEL = os.getenv("OPENAI_EMBED_MODEL", "text-embedding-3-small")

_client = OpenAI()  # đọc OPENAI_API_KEY từ env

# Số chiều vector theo model OpenAI (Qdrant collection phải khớp)
_MODEL_DIMS = {
    "text-embedding-3-small": 1536,
    "text-embedding-3-large": 3072,
    "text-embedding-ada-002": 1536,
}
EMBED_DIM = _MODEL_DIMS.get(EMBED_MODEL, 1536)


def embed(text: str) -> list[float]:
    response = _client.embeddings.create(model=EMBED_MODEL, input=text)
    return response.data[0].embedding


def embed_batch(texts: list[str]) -> list[list[float]]:
    # Gửi theo lô 100 chunk/request cho an toàn với giới hạn API
    vectors = []
    for i in range(0, len(texts), 100):
        batch = texts[i:i + 100]
        response = _client.embeddings.create(model=EMBED_MODEL, input=batch)
        vectors.extend(item.embedding for item in response.data)
        print(f"[embed] {min(i + 100, len(texts))}/{len(texts)} chunks")
    return vectors
