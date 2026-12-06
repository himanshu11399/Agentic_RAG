from pathlib import Path

from langchain_community.document_loaders import PyPDFLoader
from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter


def load_pdf_documents(
    file_path: str | Path,
    source_id: str,
    conversation_id: str,
) -> list[Document]:
    """Load a PDF, preserve page metadata, and split it into chunks."""
    path = Path(file_path)

    if not path.is_file():
        raise FileNotFoundError("PDF file was not found.")

    if path.suffix.lower() != ".pdf":
        raise ValueError("Only PDF files are supported.")

    loader = PyPDFLoader(str(path))
    pages = loader.load()

    if not pages:
        raise ValueError("No readable pages were found in the PDF.")

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=1000,
        chunk_overlap=200,
        add_start_index=True,
    )

    chunks = splitter.split_documents(pages)

    if not chunks:
        raise ValueError(
            "No extractable text was found in the PDF. "
            "Scanned PDFs may require OCR."
        )

    clean_source_id = str(source_id).strip()
    clean_conv_id = str(conversation_id).strip()

    for chunk in chunks:
        chunk.metadata.update(
            {
                "source": path.name,
                "source_id": clean_source_id,
                "conversation_id": clean_conv_id,
                "source_type": "pdf",
            }
        )

    return chunks
