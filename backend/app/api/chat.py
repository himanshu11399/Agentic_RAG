import logging
from typing import Any, Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from langchain_core.messages import HumanMessage, AIMessage

from app.api.dependencies import get_current_user
from app.agent.graph import chatbot_graph
from app.db.repository import (
    create_conversation,
    get_conversation,
    save_message,
)

from app.core.groq_key_manager import GroqAllKeysExhaustedError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/chat", tags=["Chat"])


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=10_000)


class ChatRequest(BaseModel):
    message: str = Field(
        min_length=1,
        max_length=10_000,
        description="The user's message",
    )
    history: list[ChatTurn] = Field(
        default_factory=list,
        max_length=20,
        description="Message history",
    )
    conversation_id: str | None = None


class ChatResponse(BaseModel):
    reply: str
    conversation_id: str
    download_url: str | None = None
    download_filename: str | None = None


@router.post("", response_model=ChatResponse)
def chat(
    request: ChatRequest,
    current_user: Annotated[dict[str, Any], Depends(get_current_user)],
) -> ChatResponse:
    user_id = current_user["user_id"]
    message = request.message.strip()

    if not message:
        raise HTTPException(
            status_code=422,
            detail="Message cannot be empty.",
        )

    # Verify ownership before processing an existing conversation.
    if request.conversation_id:
        conversation = get_conversation(
            user_id=user_id,
            conversation_id=request.conversation_id,
        )

        if conversation is None:
            raise HTTPException(
                status_code=404,
                detail="Conversation not found.",
            )

    # Build the LangGraph message history using a sliding window.
    # Keep the last 6 turns to stay comfortably within Groq's TPM limits,
    # and truncate individual oversized historical turns.
    MAX_HISTORY_TURNS = 6
    MAX_HISTORICAL_CHARS = 2000

    recent_history = (
        request.history[-MAX_HISTORY_TURNS:]
        if len(request.history) > MAX_HISTORY_TURNS
        else request.history
    )

    messages = []
    for turn in recent_history:
        content = turn.content.strip()

        if not content:
            continue

        if len(content) > MAX_HISTORICAL_CHARS:
            content = content[:MAX_HISTORICAL_CHARS] + "\n... [earlier content truncated for length]"

        if turn.role == "user":
            messages.append(HumanMessage(content=content))
        else:
            messages.append(AIMessage(content=content))

    messages.append(HumanMessage(content=message))

    # Generate the assistant reply.
    try:
        graph_config = {
            "configurable": {
                "user_id": user_id,
            }
        }

        # Only pass an existing conversation ID after ownership
        # has been verified above.
        if request.conversation_id:
            graph_config["configurable"]["conversation_id"] = request.conversation_id

        result = chatbot_graph.invoke({"messages": messages}, config=graph_config)
        reply = result["messages"][-1].content

        if not isinstance(reply, str) or not reply.strip():
            raise ValueError("The model returned an invalid response.")

        # Extract any generated download reference from tool messages
        download_url = None
        download_filename = None

        for msg in result.get("messages", []):
            msg_name = getattr(msg, "name", None)
            msg_type = getattr(msg, "type", "")
            if msg_name == "Youtube_Notes" or msg_type == "tool":
                content = getattr(msg, "content", None)
                tool_data = None
                if isinstance(content, dict):
                    tool_data = content
                elif isinstance(content, str):
                    try:
                        import json
                        tool_data = json.loads(content)
                    except Exception:
                        pass
                if isinstance(tool_data, dict):
                    is_success = bool(tool_data.get("success") is True or tool_data.get("status") == "success")
                    fname = tool_data.get("filename") or tool_data.get("file_name")
                    if is_success and fname:
                        download_filename = fname
                        download_url = f"/api/v1/downloads/{download_filename}"

        if download_url and download_url not in reply:
            reply = f"{reply}\n\n📥 **[Download YouTube Notes PDF]({download_url})**"

    except GroqAllKeysExhaustedError as exc:
        logger.error("Chat generation failed - all Groq keys exhausted: %s", exc)
        wait_msg = (
            f" Please try again in {int(exc.wait_time)} seconds."
            if exc.wait_time > 0
            else " Please try again in a moment."
        )
        raise HTTPException(
            status_code=503,
            detail=f"The AI service is temporarily experiencing high demand across all API keys.{wait_msg}",
        ) from exc
    except Exception as exc:
        logger.exception("Chat generation failed")
        raise HTTPException(
            status_code=502,
            detail="Sorry, I'm having trouble connecting right now. Please try again later.",
        ) from exc

    # Create a conversation only after a reply has been generated.
    try:
        conversation_id = request.conversation_id

        if conversation_id is None:
            conversation = create_conversation(
                user_id=user_id,
                title=message[:60],
            )
            conversation_id = conversation["id"]

        user_message = save_message(
            user_id=user_id,
            conversation_id=conversation_id,
            role="user",
            content=message,
        )

        assistant_message = save_message(
            user_id=user_id,
            conversation_id=conversation_id,
            role="assistant",
            content=reply,
        )

        if user_message is None or assistant_message is None:
            raise RuntimeError("Unable to persist chat messages.")

    except Exception as exc:
        logger.exception("Failed to persist conversation messages")
        raise HTTPException(
            status_code=500,
            detail="The reply was generated, but saving the conversation failed.",
        ) from exc

    return ChatResponse(
        reply=reply,
        conversation_id=conversation_id,
        download_url=download_url,
        download_filename=download_filename,
    )