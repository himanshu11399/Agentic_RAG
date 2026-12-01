import hashlib
import logging
import re
import uuid
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from xml.sax.saxutils import escape

from dotenv import load_dotenv
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool
from langchain_nvidia_ai_endpoints import ChatNVIDIA
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
)
from youtube_transcript_api import YouTubeTranscriptApi

load_dotenv()

logger = logging.getLogger(__name__)

# Reuse your NVIDIA LLM configuration.
llm = ChatNVIDIA(
    model="nvidia/nemotron-3-ultra-550b-a55b",
    api_key=__import__("os").getenv("NVIDIA_API_KEY"),
    temperature=1,
    max_completion_tokens=16384,
    model_kwargs={"chat_template_kwargs": {"enable_thinking": True}},
)

# Output directory for generated notes
BACKEND_ROOT = Path(__file__).resolve().parents[2]
OUTPUT_DIR = Path(
    __import__("os").getenv(
        "GENERATED_NOTES_DIR", str(BACKEND_ROOT / "generated_notes")
    )
).resolve()


def get_user_notes_dir(user_id: str | None = None) -> Path:
    """
    Get or create the output directory for a user's generated YouTube notes.

    This function creates a separate directory for each user to keep generated
    PDF notes organised and prevent different users' files from being stored
    in the same folder.

    The user ID is hashed with SHA-256 before being used as a directory name.
    This avoids exposing the original user ID in the filesystem path.

    Args:
        user_id (str | None): Unique identifier of the authenticated user.
            If None or empty, the shared output directory is used.

    Returns:
        Path: Absolute path to the user's notes directory.

    Side Effects:
        - Creates the output directory if it does not already exist.
        - Creates a user-specific directory or the shared directory.

    Notes:
        The hashed directory name provides filesystem-level separation,
        not complete access control. Generated files should also be protected
        by appropriate backend authorization checks.
    """
    output_root = OUTPUT_DIR.resolve()
    if not user_id:
        user_dir = output_root / "shared"
    else:
        safe_user = hashlib.sha256(user_id.encode("utf-8")).hexdigest()
        user_dir = output_root / safe_user
    user_dir.mkdir(parents=True, exist_ok=True)
    return user_dir


def clean_llm_response(text: str) -> str:
    """Remove reasoning/thinking tags (e.g. <think>...</think>) from NVIDIA output."""
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"<thought>[\s\S]*?</thought>", "", cleaned, flags=re.IGNORECASE)
    cleaned = cleaned.strip()
    if not cleaned:
        # If the model placed everything inside thinking tags, preserve the inner text
        cleaned = re.sub(
            r"</?(?:think|thought)>", "", text, flags=re.IGNORECASE
        ).strip()
    return cleaned


def extract_video_id(youtube_url: str) -> str:
    """
    Validate a YouTube URL and extract its unique video identifier.

    Supports commonly used YouTube URL formats, including:
        - Standard watch URLs: youtube.com/watch?v=VIDEO_ID
        - Short URLs: youtu.be/VIDEO_ID
        - YouTube Shorts: youtube.com/shorts/VIDEO_ID
        - Embedded videos: youtube.com/embed/VIDEO_ID
        - YouTube Live URLs: youtube.com/live/VIDEO_ID

    The extracted video ID is validated against YouTube's standard
    11-character video identifier format.

    Args:
        youtube_url (str): Full YouTube video URL supplied by the user.

    Returns:
        str: Validated 11-character YouTube video ID.

    Raises:
        ValueError:
            - If the URL is missing or empty.
            - If the hostname is not a supported YouTube domain.
            - If the URL does not contain a valid video ID.
            - If the extracted video ID has an invalid format.

    Notes:
        Only supported YouTube URL formats are accepted. The function
        extracts and validates the video ID but does not verify whether
        the video exists or is publicly accessible.
    """

    if not isinstance(youtube_url, str) or not youtube_url.strip():
        raise ValueError("A YouTube URL is required.")

    parsed = urlparse(youtube_url.strip())
    host = (parsed.hostname or "").lower()
    video_id = None

    if host in {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
    }:
        if parsed.path == "/watch":
            video_id = parse_qs(parsed.query).get("v", [None])[0]

        elif parsed.path.startswith(("/shorts/", "/embed/", "/live/")):
            parts = parsed.path.strip("/").split("/")
            if len(parts) == 2:
                video_id = parts[1]

    elif host in {"youtu.be", "www.youtu.be"}:
        video_id = parsed.path.strip("/").split("/")[0]

    if not video_id or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise ValueError("Please provide a valid YouTube video URL.")

    return video_id


def fetch_transcript(
    video_id: str,
    preferred_language: str | None = None,
) -> str:
    """
    Retrieve the available caption transcript for a YouTube video.

    Uses YouTubeTranscriptApi to discover available transcripts and fetch
    caption text for the specified video.

    If a preferred language is supplied, the function attempts to match
    it against the available transcript language code or language name.
    If no matching transcript is found, it falls back to the first
    available transcript.

    The retrieved caption snippets are combined into a single text string
    for downstream processing by the language model.

    Args:
        video_id (str): Validated YouTube video identifier.
        preferred_language (str | None): Preferred transcript language,
            such as "English", "en", or "hi". Defaults to None.

    Returns:
        str: Combined transcript text retrieved from the selected captions.

    Raises:
        ValueError:
            - If no captions are available.
            - If the selected transcript contains no usable text.
        RuntimeError:
            If the YouTube transcript API fails or transcript retrieval
            encounters an unexpected error.

    Notes:
        - The function retrieves existing captions; it does not generate
          speech-to-text transcripts from audio.
        - Language selection falls back to the first available transcript
          when the preferred language cannot be matched.
        - Transcript availability depends on the video's caption settings
          and YouTube's accessibility restrictions.
    """

    api = YouTubeTranscriptApi()

    try:
        transcript_list = api.list(video_id)

        available = list(transcript_list)

        if not available:
            raise ValueError("No captions are available for this video.")

        selected = None

        if preferred_language:
            preferred = preferred_language.strip().lower()

            # Match language codes such as hi, en, or language names
            # where the installed library exposes them.
            for item in available:
                language_code = getattr(item, "language_code", "").lower()
                language_name = getattr(item, "language", "").lower()

                if (
                    language_code == preferred
                    or language_name == preferred
                    or language_code.startswith(preferred + "-")
                ):
                    selected = item
                    break

        # Fall back to the first available transcript.
        if selected is None:
            selected = available[0]

        fetched = selected.fetch()

        raw_snippets = []
        for snippet in fetched:
            item_text = getattr(snippet, "text", None)
            if item_text is None and isinstance(snippet, dict):
                item_text = snippet.get("text", "")
            if item_text and isinstance(item_text, str) and item_text.strip():
                raw_snippets.append(item_text.strip())

        text = " ".join(raw_snippets)

        if not text:
            raise ValueError("The selected transcript is empty.")

        return text

    except ValueError:
        raise
    except Exception as exc:
        logger.exception(
            "Transcript retrieval failed for video %s",
            video_id,
        )
        raise RuntimeError(
            "Could not retrieve available captions for this video."
        ) from exc


def split_transcript(
    transcript: str,
    max_chars: int = 12000,
) -> list[str]:
    """
    Divide a long YouTube transcript into smaller text chunks.

    Splits the transcript at word boundaries to ensure that each chunk
    stays within the configured character limit as closely as possible.

    This helps process long videos in manageable sections and reduces
    the risk of exceeding the language model's input context limits.

    Args:
        transcript (str): Complete transcript text to be divided.
        max_chars (int): Maximum target character count for each chunk.
            Defaults to 12000.

    Returns:
        list[str]: List of transcript chunks in their original order.

    Notes:
        - Words are not intentionally split between chunks.
        - The original transcript order is preserved.
        - The character limit is a target; an individual word may exceed
          the limit if it is longer than the configured value.
        - This function does not remove or summarise transcript content.
    """

    words = transcript.split()
    chunks = []
    current_words = []
    current_length = 0

    for word in words:
        word_length = len(word) + 1

        if current_words and current_length + word_length > max_chars:
            chunks.append(" ".join(current_words))
            current_words = []
            current_length = 0

        current_words.append(word)
        current_length += word_length

    if current_words:
        chunks.append(" ".join(current_words))

    return chunks


def invoke_llm(prompt: str) -> str:
    """
    Invoke the configured NVIDIA language model and process its response.

    Sends the supplied prompt to the configured ChatNVIDIA model.
    Extracts the response content, supports providers that return content
    as a list of text blocks, and removes internal reasoning markers
    using clean_llm_response().

    The resulting text is validated to ensure that a usable response
    has been generated.

    Args:
        prompt (str): Complete prompt containing the instructions and
            input content to be processed by the language model.

    Returns:
        str: Cleaned language model response.

    Raises:
        RuntimeError:
            If the language model returns an empty response or the
            response cannot be converted into usable text.

    Notes:
        This function centralises LLM invocation and response processing
        so that transcript summarisation and note-merging operations
        use consistent response handling.
    """

    response = llm.invoke(prompt)
    content = getattr(response, "content", response)

    if isinstance(content, list):
        # Support providers that return a list of content blocks.
        content = "\n".join(
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and isinstance(block.get("text"), str)
        )

    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("The LLM returned an empty response.")

    cleaned = clean_llm_response(content)
    return cleaned


def generate_notes(
    transcript: str,
    language: str = "English",
) -> str:
    """
    Generate structured, study-friendly notes from a YouTube transcript.

    Processes the transcript using the configured NVIDIA language model.
    Long transcripts are first divided into manageable chunks, and each
    chunk is independently converted into structured educational notes.

    When multiple chunks are generated, a separate language model call
    combines the intermediate notes into one coherent document.

    The generated notes follow the requested output language and aim
    to preserve important information from the original transcript.

    Args:
        transcript (str): Complete YouTube transcript to summarise.
        language (str): Language in which the notes should be generated.
            Defaults to "English".

    Returns:
        str: Structured Markdown notes containing relevant headings,
            explanations, concepts, definitions, examples, takeaways,
            and revision points where supported by the transcript.

    Raises:
        ValueError:
            If the transcript does not contain usable content.
        RuntimeError:
            If the language model fails or returns an unusable response.

    Processing Workflow:
        1. Divide the transcript into manageable chunks.
        2. Generate notes independently for each chunk.
        3. Combine intermediate notes when multiple chunks exist.
        4. Remove unnecessary repetition during the merging process.
        5. Return the final structured Markdown document.

    Notes:
        - The generated notes are instructed to use only transcript-supported
          information.
        - A separate merge call is used only when multiple chunks exist.
        - The quality and accuracy of the notes depend on transcript quality
          and language model output.
    """

    chunks = split_transcript(transcript)

    if not chunks:
        raise ValueError("There is no transcript to summarise.")

    notes_parts = []

    for index, chunk in enumerate(chunks, start=1):
        prompt = f"""
You are an expert educational notes creator.

Create accurate, study-friendly notes using ONLY the transcript below.

Output language: {language}

Include the following wherever supported by the transcript:
- A suitable title
- Main topics and headings
- Important concepts and simple explanations
- Definitions, steps, and examples
- Key takeaways
- Important revision points

Rules:
- Preserve the important information in the transcript.
- Do not invent facts or examples.
- Avoid unnecessary repetition.
- Use clear Markdown headings and bullet points.
- Return the notes, not commentary about your process.

Transcript part {index} of {len(chunks)}:

{chunk}
"""

        notes_parts.append(invoke_llm(prompt))

    if len(notes_parts) == 1:
        return notes_parts[0]

    # A separate merge call combines notes from all transcript chunks.
    combined_notes = "\n\n".join(
        f"Section {index}:\n{part}" for index, part in enumerate(notes_parts, start=1)
    )

    merge_prompt = f"""
You are an expert educational editor.

Combine these intermediate notes into one coherent study document
in {language}.

Preserve important details from every section.
Remove repetition and use logical headings.
Include a final summary and revision points where appropriate.
Do not add facts that are not supported by the supplied notes.

Return only the final notes in Markdown.

INTERMEDIATE NOTES:
{combined_notes}
"""

    return invoke_llm(merge_prompt)


def create_pdf(
    notes: str,
    video_id: str,
    language: str,
    user_id: str | None = None,
) -> Path:
    """
    Generate a formatted PDF document from Markdown-style YouTube notes.

    Converts the generated notes into a PDF using ReportLab and saves
    the document inside the appropriate user-specific output directory.

    The PDF includes:
        - A document title.
        - YouTube video identifier.
        - Selected notes language.
        - Formatted headings.
        - Paragraphs and bullet points.

    Basic Markdown heading and bullet syntax is interpreted to create
    a readable study document with consistent typography and spacing.

    A unique filename is generated for every PDF to avoid overwriting
    previously generated notes.

    Args:
        notes (str): Markdown-style educational notes to convert into PDF.
        video_id (str): YouTube video identifier associated with the notes.
        language (str): Language used to generate the notes.
        user_id (str | None): Optional authenticated user identifier
            used to select the output directory.

    Returns:
        Path: Absolute filesystem path of the successfully generated PDF.

    Raises:
        ValueError:
            - If the notes content is empty.
            - If the generated output path is invalid.
        RuntimeError:
            If the PDF file is not generated successfully.

    Side Effects:
        - Creates the user's output directory if required.
        - Writes a PDF file to the filesystem.
        - Removes an incomplete PDF if document generation fails.

    Notes:
        The current implementation supports basic headings and bullet points.
        It does not implement a complete Markdown-to-PDF conversion engine.
    """

    if not notes.strip():
        raise ValueError("Cannot create a PDF from empty notes.")

    user_dir = get_user_notes_dir(user_id)

    filename = f"youtube_notes_{video_id}_{uuid.uuid4().hex[:8]}.pdf"
    pdf_path = (user_dir / filename).resolve()

    if pdf_path.parent != user_dir:
        raise ValueError("Invalid PDF output path.")

    styles = getSampleStyleSheet()

    styles.add(
        ParagraphStyle(
            name="NotesTitle",
            parent=styles["Title"],
            alignment=TA_CENTER,
            fontSize=18,
            leading=24,
            textColor=colors.HexColor("#31363F"),
            spaceAfter=18,
        )
    )

    styles.add(
        ParagraphStyle(
            name="NotesHeading",
            parent=styles["Heading2"],
            fontSize=13,
            leading=17,
            textColor=colors.HexColor("#316568"),
            spaceBefore=12,
            spaceAfter=7,
        )
    )

    styles.add(
        ParagraphStyle(
            name="NotesBody",
            parent=styles["BodyText"],
            fontSize=10,
            leading=15,
            spaceAfter=6,
        )
    )

    story = [
        Paragraph("YouTube Video Study Notes", styles["NotesTitle"]),
        Paragraph(f"Video ID: {escape(video_id)}", styles["Normal"]),
        Paragraph(f"Language: {escape(language)}", styles["Normal"]),
        Spacer(1, 18),
    ]

    for raw_line in notes.splitlines():
        line = raw_line.strip()

        if not line:
            story.append(Spacer(1, 5))
            continue

        # Basic Markdown formatting.
        if line.startswith("### "):
            story.append(Paragraph(escape(line[4:]), styles["Heading3"]))

        elif line.startswith("## "):
            story.append(Paragraph(escape(line[3:]), styles["NotesHeading"]))

        elif line.startswith("# "):
            story.append(Paragraph(escape(line[2:]), styles["Heading1"]))

        elif line.startswith(("- ", "* ", "• ")):
            bullet_text = line[2:].strip()
            story.append(
                Paragraph(
                    f"&bull; {escape(bullet_text)}",
                    styles["NotesBody"],
                )
            )

        else:
            story.append(Paragraph(escape(line), styles["NotesBody"]))

    document = SimpleDocTemplate(
        str(pdf_path),
        pagesize=A4,
        rightMargin=0.7 * inch,
        leftMargin=0.7 * inch,
        topMargin=0.7 * inch,
        bottomMargin=0.7 * inch,
        title="YouTube Video Study Notes",
    )

    try:
        document.build(story)

        if not pdf_path.is_file() or pdf_path.stat().st_size == 0:
            raise RuntimeError("PDF generation failed.")

        return pdf_path

    except Exception:
        # Remove an incomplete PDF if generation failed.
        pdf_path.unlink(missing_ok=True)
        raise


@tool("Youtube_Notes")
def youtube_notes(
    youtube_url: str,
    language: str = "English",
    config: RunnableConfig = None,
) -> dict:
    """
    Generate structured study notes and a downloadable PDF from a YouTube video.

    This LangChain tool provides an end-to-end YouTube note-generation
    workflow. It accepts a YouTube URL, retrieves the available captions,
    generates structured educational notes using the configured NVIDIA
    language model, and converts the final notes into a PDF document.

    The authenticated user's ID is obtained from the RunnableConfig when
    available so that generated PDFs can be stored in a user-specific
    directory.

    Args:
        youtube_url (str): Full YouTube video URL from which study notes
            should be generated.
        language (str): Preferred language for transcript selection and
            generated notes. Defaults to "English".
        config (RunnableConfig): Optional LangChain runtime configuration
            containing configurable values such as the authenticated
            user ID.

    Returns:
        dict: Structured execution result.

        On success:
            {
                "success": True,
                "video_id": str,
                "language": str,
                "filename": str,
                "pdf_path": str,
                "message": str
            }

        On failure:
            {
                "success": False,
                "message": str
            }

    Processing Workflow:
        1. Read the authenticated user ID from the runtime configuration.
        2. Validate the supplied YouTube URL.
        3. Extract the YouTube video ID.
        4. Retrieve available captions in the preferred language.
        5. Generate structured notes using the NVIDIA language model.
        6. Convert the generated notes into a formatted PDF.
        7. Return the PDF filename, filesystem path, and execution status.

    Error Handling:
        Unexpected errors are logged and returned as a structured failure
        response instead of terminating the tool execution.

    Notes:
        - This tool requires accessible YouTube captions.
        - The PDF is saved on the backend filesystem.
        - The returned pdf_path is a filesystem path, not automatically
          a publicly accessible download URL.
        - A separate authenticated API endpoint or file-serving mechanism
          is required if the frontend needs to download the generated PDF.
    """

    pdf_path = None
    user_id = config.get("configurable", {}).get("user_id") if config else None

    try:
        if not language or not language.strip():
            language = "English"

        video_id = extract_video_id(youtube_url)
        transcript = fetch_transcript(video_id, preferred_language=language)
        notes = generate_notes(transcript, language)
        pdf_path = create_pdf(notes, video_id, language, user_id=user_id)

        return {
            "success": True,
            "video_id": video_id,
            "language": language,
            "filename": pdf_path.name,
            "pdf_path": str(pdf_path),
            "message": "Your YouTube notes PDF is ready.",
        }

    except Exception as exc:
        logger.exception("YouTube notes generation failed")

        return {
            "success": False,
            "message": str(exc),
        }


@tool("Youtube_Transcript")
def youtube_transcript(youtube_url: str) -> str:
    """
    Retrieve the complete available caption transcript from a YouTube video.

    This LangChain tool accepts a YouTube URL, validates the URL,
    extracts the video identifier, and retrieves the available caption
    transcript using YouTubeTranscriptApi.

    The retrieved transcript is returned as plain text so that other
    agents, tools, or downstream processing workflows can use it directly.

    Args:
        youtube_url (str): Full YouTube video URL whose transcript
            needs to be retrieved.

    Returns:
        str: Combined transcript text when retrieval succeeds.
             A descriptive error message when retrieval fails.

    Processing Workflow:
        1. Validate the supplied YouTube URL.
        2. Extract the YouTube video ID.
        3. Retrieve the available transcript.
        4. Return the combined transcript text.

    Error Handling:
        Unexpected errors are logged and converted into a readable
        error message.

    Notes:
        - This tool retrieves existing captions and does not perform
          audio transcription.
        - Transcript availability depends on YouTube's caption settings.
        - Unlike Youtube_Notes, this tool does not generate summaries,
          study notes, or PDF documents.
    """
    try:
        video_id = extract_video_id(youtube_url)
        transcript = fetch_transcript(video_id)
        return transcript
    except Exception as exc:
        logger.exception("YouTube transcript retrieval failed")
        return f"Could not retrieve transcript: {exc}"
