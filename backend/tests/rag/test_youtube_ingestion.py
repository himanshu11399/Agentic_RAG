from rag.youtube_ingestion import (
    extract_video_id,
    load_youtube_transcript,
)


def test_extract_video_id():
    assert (
        extract_video_id("https://www.youtube.com/watch?v=abc123")
        == "abc123"
    )
    assert extract_video_id("https://youtu.be/abc123") == "abc123"


if __name__ == "__main__":
    test_extract_video_id()
    print("YouTube URL tests passed")

    url = input("Enter a public YouTube video URL to test transcript extraction: ").strip()

    try:
        chunks = load_youtube_transcript(
            url=url,
            source_id="test-source",
            conversation_id="test-conversation",
        )
        print(f"Transcript loaded successfully: {len(chunks)} chunks")
        print("Sample:", chunks[0].page_content[:300])
    except Exception as exc:
        print(f"Transcript extraction failed: {exc}")
