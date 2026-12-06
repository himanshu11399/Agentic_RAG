from urllib.parse import parse_qs, urlparse

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter
from youtube_transcript_api import YouTubeTranscriptApi

from rag.config import CHUNK_OVERLAP, CHUNK_SIZE


def extract_video_id(url: str) -> str:
    """Extract a video ID from a supported YouTube URL."""
    parsed = urlparse(url)
    host = parsed.hostname or ""

    if host == "youtu.be":
        video_id = parsed.path.strip("/").split("/")[0]
    elif host in {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
    }:
        if parsed.path == "/watch":
            video_id = parse_qs(parsed.query).get("v", [""])[0]
        elif parsed.path.startswith(("/shorts/", "/live/", "/embed/")):
            video_id = parsed.path.strip("/").split("/")[1]
        else:
            video_id = ""
    else:
        video_id = ""

    if not video_id:
        raise ValueError("Invalid YouTube video URL")

    return video_id


def load_youtube_transcript(
    url: str,
    source_id: str,
    conversation_id: str,
) -> list[Document]:
    """Fetch an available transcript and split it into chunks."""
    video_id = extract_video_id(url)

    transcript = YouTubeTranscriptApi().fetch(
        video_id=video_id,
        languages=["en", "en-US", "en-GB", "hi", "hi-IN"],
    )

    text = " ".join(snippet.text for snippet in transcript).strip()

    if not text:
        raise ValueError("The YouTube transcript is empty")

    document = Document(
        page_content=text,
        metadata={
            "source": url,
            "source_id": str(source_id).strip(),
            "conversation_id": str(conversation_id).strip(),
            "source_type": "youtube",
            "video_id": video_id,
            "video_type": video_id,
        },
    )

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE,
        chunk_overlap=CHUNK_OVERLAP,
        add_start_index=True,
    )

    chunks = splitter.split_documents([document])

    if not chunks:
        raise ValueError("The YouTube transcript could not be split into chunks")

    return chunks
