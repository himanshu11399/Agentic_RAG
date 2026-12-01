import logging
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials

from app.api.dependencies import bearer_scheme
from app.core.security import AuthenticationError, verify_clerk_token
from app.tools.youtube_notes import OUTPUT_DIR, get_user_notes_dir

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/downloads", tags=["Downloads"])


def get_download_user(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None,
        Depends(bearer_scheme),
    ],
    token: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    """Validate bearer header or token query parameter for secure PDF downloads."""
    raw_token = (
        credentials.credentials
        if credentials and credentials.scheme.lower() == "bearer"
        else token
    )
    if not raw_token:
        raise HTTPException(
            status_code=401,
            detail="Authentication required to download files",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        claims = verify_clerk_token(raw_token)
        return {
            "user_id": claims["sub"],
            "claims": claims,
        }
    except AuthenticationError as exc:
        raise HTTPException(
            status_code=401,
            detail=str(exc) or "Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


@router.get("/{filename}")
def download_notes(
    filename: str,
    current_user: Annotated[dict[str, Any], Depends(get_download_user)],
):
    """Download a user's generated YouTube notes PDF safely."""
    # Validate filenames and prevent path traversal
    if (
        Path(filename).name != filename
        or not filename.startswith("youtube_notes_")
        or not filename.endswith(".pdf")
    ):
        raise HTTPException(status_code=400, detail="Invalid filename")

    user_id = current_user["user_id"]
    user_dir = get_user_notes_dir(user_id)

    pdf_path = (user_dir / filename).resolve()

    # Ensure the target cannot escape the user's notes directory
    if pdf_path.parent != user_dir:
        raise HTTPException(status_code=400, detail="Invalid file path")

    if not pdf_path.is_file():
        raise HTTPException(status_code=404, detail="PDF not found")

    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=filename,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
