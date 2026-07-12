import json
import os
from datetime import datetime

import pika
from bson import ObjectId
from minio import Minio
from pymongo import MongoClient

from chunk import semantic_chunk
from embedding import embed_batch
from parser import extract_text
from vector_store import delete_document, ensure_collection, upsert_chunks

MINIO_HOST = os.getenv("MINIO_HOST", "localhost:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "admin")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "admin123")

RABBITMQ_HOST = os.getenv("RABBITMQ_HOST", "localhost")
RABBITMQ_USER = os.getenv("RABBITMQ_USER", "admin")
RABBITMQ_PASSWORD = os.getenv("RABBITMQ_PASSWORD", "admin123")
RAG_QUEUE = os.getenv("RAG_QUEUE", "rag_queue")
RABBITMQ_HEARTBEAT = int(os.getenv("RABBITMQ_HEARTBEAT", "600"))
RABBITMQ_PORT = int(os.getenv("RABBITMQ_PORT", "5672"))
RABBITMQ_BLOCKED_TIMEOUT = int(os.getenv("RABBITMQ_BLOCKED_TIMEOUT", "600"))

minio_client = Minio(
    MINIO_HOST,
    access_key=MINIO_ACCESS_KEY,
    secret_key=MINIO_SECRET_KEY,
    secure=False,
)

# Kết nối MongoDB để cập nhật trạng thái phân tích (ragStatus) cho app hiển thị
MONGO_URL = os.getenv("MONGO_URL", "mongodb://admin:admin123@localhost:27017")
MONGO_DATABASE = os.getenv("MONGO_DATABASE", "management-docs")

mongo_client = MongoClient(MONGO_URL)
documents_collection = mongo_client[MONGO_DATABASE]["documents"]


def set_rag_status(doc_id: str, status: str, extra: dict | None = None):
    """Cập nhật ragStatus: processing -> done | failed. Lỗi cập nhật không làm hỏng consumer."""
    try:
        update = {"ragStatus": status, "ragUpdatedAt": datetime.utcnow()}
        if extra:
            update.update(extra)
        documents_collection.update_one({"_id": ObjectId(doc_id)}, {"$set": update})
    except Exception as e:
        print(f"[rag] Không cập nhật được ragStatus cho {doc_id}: {e}")


def handle_uploaded(message: dict):
    user_id = message["userId"]
    doc_id = message["docId"]
    bucket = message["bucket"]
    object_name = message["objectName"]
    file_name = message.get("fileName", object_name)

    print(f"[rag] Processing document {doc_id} of user {user_id}: {file_name}")
    set_rag_status(doc_id, "processing")

    response = minio_client.get_object(bucket, object_name)
    try:
        text = extract_text(response, file_name)
    finally:
        response.close()
        response.release_conn()

    chunks = semantic_chunk(text)
    if not chunks:
        print(f"[rag] Document {doc_id} has no text content, skipping")
        set_rag_status(doc_id, "done", {"chunkCount": 0})
        return

    vectors = embed_batch(chunks)
    count = upsert_chunks(user_id, doc_id, file_name, chunks, vectors)

    set_rag_status(doc_id, "done", {"chunkCount": count})
    print(f"[rag] Indexed {count} chunks for document {doc_id}")


def handle_deleted(message: dict):
    user_id = message["userId"]
    doc_id = message["docId"]

    delete_document(user_id, doc_id)
    print(f"[rag] Deleted chunks of document {doc_id} (user {user_id})")


def callback(ch, method, properties, body):
    try:
        message = json.loads(body)
        msg_type = message.get("type", "document.uploaded")

        if msg_type == "document.deleted":
            handle_deleted(message)
        else:
            handle_uploaded(message)

        ch.basic_ack(delivery_tag=method.delivery_tag)

    except Exception as e:
        print(f"[rag] Error processing message: {e}")
        # Đánh dấu thất bại để app hiển thị cho người dùng
        try:
            doc_id = json.loads(body).get("docId")
            if doc_id:
                set_rag_status(doc_id, "failed")
        except Exception:
            pass
        ch.basic_nack(
            delivery_tag=method.delivery_tag,
            requeue=False
        )


def main():
    ensure_collection()

    credentials = pika.PlainCredentials(RABBITMQ_USER, RABBITMQ_PASSWORD)
    connection = pika.BlockingConnection(
        pika.ConnectionParameters(
            host=RABBITMQ_HOST,
            port=RABBITMQ_PORT,
            credentials=credentials,
            heartbeat=RABBITMQ_HEARTBEAT,
            blocked_connection_timeout=RABBITMQ_BLOCKED_TIMEOUT,
        )
    )

    channel = connection.channel()
    channel.queue_declare(queue=RAG_QUEUE, durable=True)

    # Xử lý tuần tự từng message (embed khá nặng)
    channel.basic_qos(prefetch_count=1)
    channel.basic_consume(queue=RAG_QUEUE, on_message_callback=callback)

    print(f"[rag] Waiting for messages on queue '{RAG_QUEUE}'...")
    channel.start_consuming()


if __name__ == "__main__":
    main()
