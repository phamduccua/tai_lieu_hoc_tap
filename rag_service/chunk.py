import re


CHUNK_SIZE = 1000 
CHUNK_OVERLAP = 150
MIN_CHUNK = 200


def _split_sentences(paragraph: str) -> list[str]:
    sentences = re.split(r"(?<=[.!?…])\s+", paragraph)
    return [s.strip() for s in sentences if s.strip()]


def _pieces(text: str) -> list[str]:
    pieces = []
    for paragraph in re.split(r"\n\s*\n", text):
        paragraph = re.sub(r"\s+", " ", paragraph).strip()
        if not paragraph:
            continue
        if len(paragraph) <= CHUNK_SIZE:
            pieces.append(paragraph)
        else:
            pieces.extend(_split_sentences(paragraph))
    return pieces


def semantic_chunk(text: str) -> list[str]:
    if not text or text.strip() == "":
        return []

    chunks = []
    current = ""

    for piece in _pieces(text):
        while len(piece) > CHUNK_SIZE:
            if current:
                chunks.append(current)
                current = ""
            chunks.append(piece[:CHUNK_SIZE])
            piece = piece[CHUNK_SIZE - CHUNK_OVERLAP:]

        if len(current) + len(piece) + 1 <= CHUNK_SIZE:
            current = f"{current} {piece}".strip()
        else:
            chunks.append(current)
            overlap = current[-CHUNK_OVERLAP:] if CHUNK_OVERLAP > 0 else ""
            current = f"{overlap} {piece}".strip()

    if current:
        if chunks and len(current) < MIN_CHUNK:
            chunks[-1] = f"{chunks[-1]} {current}".strip()
        else:
            chunks.append(current)

    return chunks
