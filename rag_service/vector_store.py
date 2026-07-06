import os
import uuid

from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    FieldCondition,
    Filter,
    FilterSelector,
    MatchValue,
    PointStruct,
    VectorParams,
)

from embedding import EMBED_DIM

QDRANT_HOST = os.getenv("QDRANT_HOST", "localhost")
QDRANT_PORT = int(os.getenv("QDRANT_PORT", "6333"))
COLLECTION = os.getenv("QDRANT_COLLECTION", "documents")

# Số chiều vector theo model embedding của OpenAI (text-embedding-3-small = 1536)
VECTOR_SIZE = EMBED_DIM

client = QdrantClient(host=QDRANT_HOST, port=QDRANT_PORT)


def _create_collection():
    try:
        client.create_collection(
            collection_name=COLLECTION,
            vectors_config=VectorParams(
                size=VECTOR_SIZE,
                distance=Distance.COSINE,
            ),
        )
    except Exception:
        # Collection vừa được process khác tạo xong thì bỏ qua
        pass


def ensure_collection():
    # Dùng get_collection thay vì collection_exists để tương thích qdrant-client bản cũ
    try:
        info = client.get_collection(COLLECTION)
        # Đổi model embedding (số chiều khác) thì phải tạo lại collection —
        # vector cũ không tương thích, tài liệu cần phân tích lại
        try:
            current_size = info.config.params.vectors.size
        except Exception:
            return
        if current_size != VECTOR_SIZE:
            print(
                f"[qdrant] Collection '{COLLECTION}' đang {current_size} chiều, "
                f"model mới cần {VECTOR_SIZE} — tạo lại collection (vector cũ bị xoá)"
            )
            client.delete_collection(COLLECTION)
            _create_collection()
        return
    except Exception:
        pass
    _create_collection()


def _point_id(doc_id: str, chunk_index: int) -> str:
    # ID xác định theo docId + index: message bị gửi lại sẽ ghi đè thay vì nhân đôi
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"{doc_id}:{chunk_index}"))


def upsert_chunks(
    user_id: str,
    doc_id: str,
    file_name: str,
    chunks: list[str],
    vectors: list[list[float]],
):
    ensure_collection()

    points = [
        PointStruct(
            id=_point_id(doc_id, i),
            vector=vector,
            payload={
                "userId": user_id,
                "docId": doc_id,
                "fileName": file_name,
                "chunkIndex": i,
                "text": chunk,
            },
        )
        for i, (chunk, vector) in enumerate(zip(chunks, vectors))
    ]

    client.upsert(collection_name=COLLECTION, points=points)
    return len(points)


def delete_document(user_id: str, doc_id: str):
    try:
        client.get_collection(COLLECTION)
    except Exception:
        return

    client.delete(
        collection_name=COLLECTION,
        points_selector=FilterSelector(
            filter=Filter(
                must=[
                    FieldCondition(key="userId", match=MatchValue(value=user_id)),
                    FieldCondition(key="docId", match=MatchValue(value=doc_id)),
                ]
            )
        ),
    )


# Tìm chunk theo userId (và docId nếu có) để trả về kèm nguồn trích dẫn
def search_chunks(
    query_vector: list[float],
    user_id: str,
    doc_id: str | None = None,
    limit: int = 5,
):
    ensure_collection()

    conditions = [FieldCondition(key="userId", match=MatchValue(value=user_id))]
    if doc_id:
        conditions.append(FieldCondition(key="docId", match=MatchValue(value=doc_id)))

    # client.search tồn tại ở cả bản cũ lẫn mới (query_points chỉ có từ 1.10+)
    results = client.search(
        collection_name=COLLECTION,
        query_vector=query_vector,
        query_filter=Filter(must=conditions),
        limit=limit,
        with_payload=True,
    )

    return [
        {
            "score": point.score,
            "text": point.payload.get("text"),
            "source": {
                "docId": point.payload.get("docId"),
                "fileName": point.payload.get("fileName"),
                "chunkIndex": point.payload.get("chunkIndex"),
            },
        }
        for point in results
    ]
