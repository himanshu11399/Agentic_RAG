from app.api import conversations
from datetime import datetime
from typing import Annotated, Any
from urllib.parse import urlparse
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from pydantic import BaseModel, Field, field_validator

from app.api.dependencies import get_current_user
from app.db.repository import (
    list_conversation_sources,
    create_conversation_source,
    delete_conversation_source,
)

from app.services.source_processing import (
    process_youtube_source,
    process_pdf_source
)

import os
import uuid
from pathlib import Path

router = APIRouter(
    prefix="/api/v1/conversations/{conversation_id}/sources",
    tags=["Conversation Sources"],
)

MAX_PDF_SIZE=20*1024*1024 # 10 MB limit
# Private storage outside the public frontend directory.
PDF_UPLOAD_DIR = Path(
    os.getenv("PDF_UPLOAD_DIR", str(Path(__file__).resolve().parents[2] / "storage" / "pdfs"))
).resolve()

class YouTubeSourceRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)
    @field_validator("url")
    @classmethod
    def validate_youtube_url(cls,value:str)->str:
        value=value.strip()
        parsed=urlparse(value)

        allowed_hosts={
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "youtu.be",
            "www.youtube-nocookie.com",
        }

        if parsed.scheme!="https" or parsed.hostname not in allowed_hosts:
            raise ValueError("Please provide a valid HTTPS YouTube URL")

        if parsed.hostname == "youtu.be" and not parsed.path.strip("/"):
            raise ValueError("YouTube video ID is missing")

        if parsed.hostname in {
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
        } and not (
            parsed.path == "/watch" and parsed.query
            or parsed.path.startswith(("/shorts/", "/live/", "/embed/"))
        ):
            raise ValueError("Please provide a YouTube video URL")

        return value

class SourceResponse(BaseModel):
    id: UUID | str
    conversation_id: UUID | str
    source_type: str
    title: str
    original_name: str | None = None
    source_url: str | None = None
    status: str
    error_message: str | None = None
    created_at: datetime
    updated_at: datetime

@router.get("", response_model=list[SourceResponse])
async def get_sources(
    conversation_id: str,
    current_user: Annotated[dict[str, Any], Depends(get_current_user)],
):
    sources = list_conversation_sources(
        user_id=current_user["user_id"],
        conversation_id=conversation_id,
    )
    if sources is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation sources not found",
        )
    return sources

@router.post("/youtube",response_model=SourceResponse,status_code=201)
async def add_youtube_souce(
    conversation_id:str,
    request:YouTubeSourceRequest,
    current_user:Annotated[dict[str,Any],Depends(get_current_user)]
):
    video_url=request.url
    parsed=urlparse(video_url)
    
    if parsed.hostname=="youtu.be":
        video_id=parsed.path.strip("/")
    elif parsed.path=="/watch":
        from urllib.parse import parse_qs

        video_id = parse_qs(parsed.query).get("v", [""])[0]
    else:
        video_id = parsed.path.rstrip("/").split("/")[-1]

    if not video_id:
        raise HTTPException(
            status_code=422,
            detail="Could not identify the YouTube video",
        )

    source=create_conversation_source(
        user_id=current_user["user_id"],
        conversation_id=conversation_id,
        source_type="youtube",
        title=f"YouTube video {video_id}",
        source_url=video_url,
    ) 
    if source is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found",
        )

    return source
   

@router.post("/{source_id}/process")
def process_source(
    conversation_id: str,
    source_id: str,
    current_user: Annotated[dict[str, Any], Depends(get_current_user)],
):
    try:
        result = process_youtube_source(
            user_id=current_user["user_id"],
            conversation_id=conversation_id,
            source_id=source_id,
        )
        if result.get("status") == "failed":
            raise HTTPException(
                status_code=422,
                detail=result.get("error") or "Failed to process YouTube transcript",
            )
        return result
    except ValueError as exc:
        message = str(exc)
        status_code = 404 if message == "Source not found" else 422
        raise HTTPException(
            status_code=status_code,
            detail=message,
        ) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Source processing failed. Check the backend logs.",
        ) from exc


@router.post("/pdf",response_model=SourceResponse,status_code=201)
async def upload_pdf_source(
    conversation_id:str,
    current_user:Annotated[dict[str,Any],Depends(get_current_user)]=None,
    file:UploadFile=File(...),
):
    """
    Upload a PDF file to be processed as a source for the conversation.

    The file will be saved and the RAG pipeline will be triggered for PDF processing.
    """

    if current_user is None:
        raise HTTPException(status_code=401, detail="Unauthorized")
    
    original_name=Path(file.filename or "document.pdf").name

    if not original_name.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=415,
            detail="Only PDF files are supported.",
        )

    content=await file.read(MAX_PDF_SIZE+1)
    await file.close()

    if not content:
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is empty.",
        )

    if len(content)>MAX_PDF_SIZE:
        raise HTTPException(
            status_code=413,
            detail="PDF file size must not exceed 20 MB.",
        )

    if not content.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=415,
            detail="Uploaded file is not a valid PDF.",
        ) 

    #save into the ONLINE DB    
    source=create_conversation_source(
        user_id=current_user["user_id"],
        conversation_id=conversation_id,
        source_type="pdf",
        original_name=original_name,
        title=original_name,
    )

    if source is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found.",
        )

    source_id=str(source["id"])
    stored_filename=f"{uuid.uuid4().hex}.pdf"

    #Each source gets its own private directory
    storage_dir=(
        PDF_UPLOAD_DIR
        /uuid.uuid4().hex
    )
    storage_dir.mkdir(parents=True,exist_ok=True)
    file_path=storage_dir/stored_filename
    
    try:
        file_path.write_bytes(content)

        result = process_pdf_source(
            user_id=current_user["user_id"],
            conversation_id=conversation_id,
            source_id=source_id,
            file_path=str(file_path)
        )

        if result.get("status") != "ready":
            raise HTTPException(
                status_code=422,
                detail=result.get("error") or "Failed to process PDF.",
            )
        
        #delete the pdf from the local storage because the pdf is now processed and stored in vector DB
        file_path.unlink(missing_ok=True)
        storage_dir.rmdir()
        
        return {
            **source,
            "status": "ready",
        }

    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="PDF processing failed. Check the backend logs.",
        ) from exc


@router.delete("/{source_id}", status_code=204)
def remove_source(
    conversation_id: str,
    source_id: str,
    current_user: Annotated[dict[str, Any], Depends(get_current_user)],
):
    """Delete a conversation source and its vector embeddings."""
    deleted = delete_conversation_source(
        user_id=current_user["user_id"],
        conversation_id=conversation_id,
        source_id=source_id,
    )
    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Source not found",
        )
    return None

