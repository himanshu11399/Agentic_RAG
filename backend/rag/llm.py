import logging

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_groq import ChatGroq

from rag.config import GROQ_MODEL, validate_groq_config

logger = logging.getLogger(__name__)


def get_groq_llm(temperature: float = 0.0) -> BaseChatModel:
    """
    Initialize a Groq chat model.

    Uses the backend's multi-key rotation manager when running inside the
    backend application, and falls back to standalone ChatGroq otherwise.
    """
    try:
        from app.core.groq_key_manager import get_groq_chat_model

        return get_groq_chat_model(model=GROQ_MODEL, temperature=temperature)
    except ImportError:
        api_key = validate_groq_config()
        return ChatGroq(
            api_key=api_key,
            model=GROQ_MODEL,
            temperature=temperature,
        )
    except Exception as exc:
        logger.warning(
            "Backend Groq key manager unavailable (%s); falling back to ChatGroq.",
            type(exc).__name__,
        )
        api_key = validate_groq_config()
        return ChatGroq(
            api_key=api_key,
            model=GROQ_MODEL,
            temperature=temperature,
        )
