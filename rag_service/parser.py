import io
import os

import fitz
from docx import Document


def extract_pdf_text(file_stream) -> str:

    pdf_bytes = file_stream.read()

    doc = fitz.open(
        stream=pdf_bytes,
        filetype="pdf"
    )

    text = ""

    for page in doc:
        text += page.get_text()

    doc.close()

    return text


def extract_docx_text(file_stream) -> str:
    doc = Document(io.BytesIO(file_stream.read()))

    parts = [p.text for p in doc.paragraphs if p.text.strip()]

    # Lấy cả nội dung trong bảng
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                if cell.text.strip():
                    parts.append(cell.text)

    return "\n".join(parts)


def extract_markdown_text(file_stream) -> str:
    return file_stream.read().decode("utf-8", errors="ignore")


# Chọn parser theo phần mở rộng của file gốc
def extract_text(file_stream, file_name: str) -> str:
    ext = os.path.splitext(file_name or "")[1].lower()

    if ext == ".pdf":
        return extract_pdf_text(file_stream)
    if ext in (".doc", ".docx"):
        return extract_docx_text(file_stream)
    if ext in (".md", ".markdown", ".txt"):
        return extract_markdown_text(file_stream)

    raise ValueError(f"Không hỗ trợ định dạng file: {ext}")
