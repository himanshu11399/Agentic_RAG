import os
from pathlib import Path
from dotenv import load_dotenv

# Locate backend/.env independently of the working directory
BACKEND_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BACKEND_DIR / '.env')

class Setting:
    # LLM Provider configuration: 'meta' or 'groq'
    LLM_PROVIDER = os.getenv(
        "LLM_PROVIDER",
        "meta" if os.getenv("META_API_KEY") else "groq"
    ).strip().lower()

    # Meta Model API configuration
    META_API_KEY = os.getenv("META_API_KEY", "").strip()
    META_MODEL = os.getenv("META_MODEL", "muse-spark-1.3").strip()
    META_BASE_URL = os.getenv("META_BASE_URL", "https://api.meta.ai/v1").strip()

    # Groq multi-key configuration with backward-compatible single key fallback
    # Precedence:
    # 1. Keys configured via GROQ_API_KEY_1, GROQ_API_KEY_2, GROQ_API_KEY_3 form the primary pool.
    # 2. GROQ_API_KEY is retained for backward compatibility (added to pool if not already present).
    # 3. Empty or missing keys are ignored. At least 1 usable key is required.
    GROQ_API_KEY_1 = os.getenv("GROQ_API_KEY_1", "").strip()
    GROQ_API_KEY_2 = os.getenv("GROQ_API_KEY_2", "").strip()
    GROQ_API_KEY_3 = os.getenv("GROQ_API_KEY_3", "").strip()
    GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
    GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip()
    GROQ_MAX_COOLDOWN_WAIT = float(os.getenv("GROQ_MAX_COOLDOWN_WAIT", "10.0").strip() or 10.0)
    
    # Clerk authentication configuration.
    CLERK_ISSUER = os.getenv("CLERK_ISSUER", "").strip()
    CLERK_JWKS_URL = os.getenv("CLERK_JWKS_URL", "").strip()
    
    CLERK_AUDIENCE = os.getenv("CLERK_AUDIENCE", "").strip()
    
    DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
    
    # CORS configuration (comma-separated origins)
    CORS_ORIGINS = os.getenv(
        "CORS_ORIGINS",
        "https://agentic-rag-lovat.vercel.app,http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173",
    ).strip()
    FRONTEND_URL = os.getenv("FRONTEND_URL", "").strip()

    @property
    def cors_origin_list(self) -> list[str]:
        origins: list[str] = []
        for raw in [*self.CORS_ORIGINS.split(","), self.FRONTEND_URL]:
            normalized = raw.strip().rstrip("/")
            if normalized and normalized not in origins:
                origins.append(normalized)
        for default_origin in (
            "https://agentic-rag-lovat.vercel.app",
            "http://localhost:5173",
            "http://localhost:3000",
            "http://127.0.0.1:5173",
        ):
            if default_origin not in origins:
                origins.append(default_origin)
        return origins
    
    @property
    def groq_api_keys(self) -> list[str]:
        """Return all non-empty configured Groq API keys with deduplication."""
        keys: list[str] = []
        for key in (self.GROQ_API_KEY_1, self.GROQ_API_KEY_2, self.GROQ_API_KEY_3):
            if key and key not in keys:
                keys.append(key)
        if self.GROQ_API_KEY and self.GROQ_API_KEY not in keys:
            keys.append(self.GROQ_API_KEY)
        return keys

    def validate_settings(self) -> None:
        if self.LLM_PROVIDER == "meta":
            if not self.META_API_KEY:
                raise ValueError("META_API_KEY is required when LLM_PROVIDER is set to 'meta'.")
        else:
            keys = self.groq_api_keys
            if not keys:
                raise ValueError(
                    "No Groq API keys configured. Please configure at least one of "
                    "GROQ_API_KEY_1, GROQ_API_KEY_2, GROQ_API_KEY_3, or GROQ_API_KEY."
                )
            # Ensure GROQ_API_KEY is populated for backward compatibility with existing code
            if not self.GROQ_API_KEY:
                self.GROQ_API_KEY = keys[0]
            if not self.GROQ_MODEL:
                raise ValueError("GROQ_MODEL is not set")

settings = Setting()
settings.validate_settings()