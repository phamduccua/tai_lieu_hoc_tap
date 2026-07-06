from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from embedding import embed
from vector_store import search_chunks

app = FastAPI(title="RAG Service")


class SearchRequest(BaseModel):
    userId: str
    query: str
    docId: str | None = None
    limit: int = 5


# Tìm chunk theo userId (+ docId nếu có), trả về kèm nguồn trích dẫn
@app.post("/search")
def search(request: SearchRequest):
    if not request.query.strip():
        raise HTTPException(status_code=400, detail="query không được để trống")

    query_vector = embed(request.query)

    results = search_chunks(
        query_vector=query_vector,
        user_id=request.userId,
        doc_id=request.docId,
        limit=max(1, min(request.limit, 20)),
    )

    return {"success": True, "data": results}
