from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", BACKEND_DIR / ".env"), extra="ignore"
    )

    database_url: str = "postgresql://kaputt:kaputt@localhost:5432/kaputt"
    public_base_url: str = "http://localhost:8000"

    admin_token: str = ""  # required; admin API is locked until set (8+ chars)
    demo_mode: bool = False

    llm_vision: str = "anthropic"
    llm_text: str = "anthropic"
    llm_fallback: str = "anthropic,grok"  # add ",fake" only for offline demos
    voice: str = "fake"
    chain: str = "fake"
    geocoder: str = "nominatim"  # nominatim | fake
    run_scheduler: bool = True
    git_sha: str = "dev"  # the commit the image was built from (Docker build arg GIT_SHA)
    fuji_rpc_url: str = "https://api.avax-test.network/ext/bc/C/rpc"
    fuji_chain_id: int = 43113
    fuji_private_key: str = ""        # agent wallet, testnet only
    fuji_registry_address: str = ""   # KaputtRegistry, from chain/deploy.py
    fuji_registry_block: int = 0      # its deployment block: where reading events starts

    anthropic_api_key: str = ""
    anthropic_vision_model: str = "claude-opus-5-5"
    anthropic_text_model: str = "claude-opus-5-5"
    xai_api_key: str = ""
    xai_vision_model: str = ""
    xai_text_model: str = ""
    openai_api_key: str = ""
    openai_model: str = ""

    voice_tool_secret: str = ""  # required for voice tools (phase 2)
    # Voice: Mazed Percept-1 joins LiveKit rooms (https://percept.mazed.ai)
    mazed_api_key: str = ""
    mazed_voice: str = "sophie"     # "sophie" or "derek"
    livekit_url: str = ""           # wss://<project>.livekit.cloud
    livekit_api_key: str = ""
    livekit_api_secret: str = ""

    uploads_dir: Path = BACKEND_DIR / "uploads"
    max_photo_bytes: int = 10 * 1024 * 1024


settings = Settings()
