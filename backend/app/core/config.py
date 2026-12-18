from pathlib import Path
from typing import Any, Literal, Protocol
from urllib.parse import urlparse

from pydantic import AliasChoices, EmailStr, Field, PostgresDsn, field_validator, model_validator
from pydantic_core.core_schema import FieldValidationInfo
from pydantic_settings import BaseSettings, SettingsConfigDict


class AIProfileProtocol(Protocol):
    """Minimal profile shape for effective-config resolution (DB-backed AISettings or None)."""

    provider: str | None
    model: str | None
    base_url: str | None
    gateway_route: str | None


class Settings(BaseSettings):
    API_VERSION: str = "v1"
    API_V1_STR: str = f"/api/{API_VERSION}"
    PROJECT_NAME: str = "Fallout Shelter API"
    ENVIRONMENT: Literal["local", "staging", "production"] = "local"
    BACKEND_CORS_ORIGINS: list[str] = [
        "http://localhost:3000",
        "http://localhost:5173",
        "https://fallout.evillab.tech",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
    ]

    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 8
    ALGORITHM: str = "HS256"
    SECRET_KEY: str

    EMAIL_TEST_USER: EmailStr
    FIRST_SUPERUSER_USERNAME: str
    FIRST_SUPERUSER_EMAIL: EmailStr
    FIRST_SUPERUSER_PASSWORD: str
    USERS_OPEN_REGISTRATION: bool

    USERNAME_CHANGE_COOLDOWN_DAYS: int = 30
    EMAIL_CHANGE_COOLDOWN_DAYS: int = 7

    # The only large request bodies are voice uploads. Cap the transport as well as the transcribed
    # payload, so neither can be grown into a memory spike.
    MAX_REQUEST_BODY_BYTES: int = Field(default=10 * 1024 * 1024, ge=1024)
    # Multipart parse bounds (FastAPI 0.165+). Only the voice route parses a form body: one file
    # part plus query-string options, so the counts are generous and the part size only governs
    # text parts (file parts stream straight to spooled storage and stay bounded by
    # MAX_REQUEST_BODY_BYTES).
    MAX_FORM_FIELDS: int = Field(default=32, ge=1)
    MAX_FORM_FILES: int = Field(default=8, ge=1)
    MAX_FORM_PART_SIZE: int = Field(default=1024 * 1024, ge=1024)

    POSTGRES_SERVER: str
    POSTGRES_USER: str
    POSTGRES_PASSWORD: str
    POSTGRES_DB: str
    REDIS_HOST: str
    REDIS_PORT: str

    # PostgreSQL connection budget. Keep these aligned with the deployed
    # PostgreSQL server and pod process/thread counts; ``validate_connection_budget``
    # rejects a configuration whose worst-case peak reaches max_connections.
    POSTGRES_MAX_CONNECTIONS: int = Field(default=100, ge=1)
    POSTGRES_RESERVED_CONNECTIONS: int = Field(default=3, ge=0)

    # API engine. Uvicorn reads WEB_CONCURRENCY when no --workers flag is given; pinning it to 1 keeps one bounded API
    # pool per pod.
    WEB_CONCURRENCY: int = Field(default=1, ge=1)
    API_DB_POOL_SIZE: int = Field(default=10, ge=1)
    API_DB_MAX_OVERFLOW: int = Field(default=5, ge=0)
    API_DB_SESSION_CONCURRENCY: int = Field(default=10, ge=1)
    API_DB_POOL_TIMEOUT: float = Field(default=10.0, gt=0, allow_inf_nan=False)

    # Dramatiq worker task engines. The worker manifest runs 3 processes with
    # Dramatiq's default 8 threads each; every thread keeps one event loop and
    # therefore one task pool. A tick can hold one session while a nested
    # objective handler opens a second, so production raises the pool to 3
    # (3 reserved + 15 API + 3*8*3 task = 90 < POSTGRES_MAX_CONNECTIONS).
    DRAMATIQ_PROCESSES: int = Field(default=2, ge=1)
    DRAMATIQ_THREADS: int = Field(default=8, ge=1)
    TASK_DB_POOL_SIZE: int = Field(default=2, ge=1)
    TASK_DB_MAX_OVERFLOW: int = Field(default=0, ge=0)

    ASYNC_DATABASE_URI: PostgresDsn | str = ""

    RUSTFS_HOSTNAME: str | None = None
    RUSTFS_PORT: str | None = None
    RUSTFS_USE_HTTPS: bool = True
    RUSTFS_ACCESS_KEY: str | None = None
    RUSTFS_SECRET_KEY: str | None = None
    RUSTFS_DEFAULT_BUCKET: str = Field(
        default="fallout-shelter",
        validation_alias=AliasChoices("RUSTFS_DEFAULT_BUCKET", "RUSTFS_BUCKET"),
    )
    RUSTFS_PUBLIC_URL: str | None = None
    RUSTFS_PUBLIC_BUCKET_WHITELIST: list[str] = [
        "fallout-shelter",
        "dweller-images",
        "dweller-thumbnails",
        "dweller-audio",
        "chat-audio",
        "outfit-images",
        "weapon-images",
        "room-images",
        "user-avatars",
    ]

    PYDANTIC_AI_GATEWAY_API_KEY: str | None = None
    PYDANTIC_AI_GATEWAY_ROUTE: str | None = None
    PYDANTIC_AI_GATEWAY_BASE_URL: str | None = None

    # Legacy direct provider API keys (deprecated, use Gateway instead)
    AI_PROVIDER: Literal["openai", "ollama", "lmstudio"] = "openai"
    AI_MODEL: str = "gpt-4o"
    AI_IMAGE_MODEL: str = "gpt-image-1"
    OPENAI_API_KEY: str | None = None
    # Transcription is OpenAI-compatible but never routed through the Gateway (it has no
    # Whisper endpoint). Point these at any provider serving POST /audio/transcriptions
    # (Groq's whisper-large-v3, a self-hosted whisper server) to keep voice chat working
    # when the OpenAI account cannot bill the request. Unset = OpenAI whisper-1.
    TRANSCRIPTION_API_KEY: str | None = None
    TRANSCRIPTION_BASE_URL: str | None = None
    TRANSCRIPTION_MODEL: str = "whisper-1"
    OLLAMA_BASE_URL: str = "http://localhost:11434/v1"
    LMSTUDIO_BASE_URL: str = "http://localhost:1234/v1"

    # ElevenLabs TTS provider (free-tier narration, cache-first)
    ELEVENLABS_API_KEY: str = ""
    # Local staging dir for the pack generator (environment-agnostic default)
    NARRATION_PACK_DIR: str = "voice-pack"

    # OpenRouter TTS provider (HeyGen, primary broadcast TTS path)
    OPENROUTER_API_KEY: str = ""
    # Archetype voice casting for dweller narration (Gemini flash TTS via OpenRouter).
    VOICE_CAST_ENABLED: bool = True

    # TypeSafe Jev decision model (optional). Independent of the chat provider:
    # Jev answers typed questions with confidence and is complementary to chat.
    TYPESAFE_API_KEY: str | None = None
    JEV_MODEL: str = "jev-latest"
    JEV_ENABLED: bool = False
    # : Minimum confidence to block text as prompt injection - rewriting the dweller's instructions, persona or
    #   rules, or extracting them (injection answers are usually 0.95+).
    JEV_GUARDRAIL_INJECTION_CONFIDENCE: float = 0.9
    # : Minimum confidence to block system abuse: admin/developer access, credentials, API keys, or another
    #   player's/vault's data. Wording is not screened at all, so nothing here needs to be low.
    JEV_GUARDRAIL_ABUSE_CONFIDENCE: float = 0.85
    # : Minimum probability of the top option for incident triage to recommend it outright.
    JEV_TRIAGE_CONFIDENCE: float = 0.8
    # : Minimum option probability to list as a likely response when triage is unsure.
    JEV_TRIAGE_OFFER_MIN_PROBABILITY: float = 0.1
    # : Hard deadline for one Jev decision, including any provider retries.
    JEV_TIMEOUT_SECONDS: float = 2.0

    @property
    def ai_provider_mode(self) -> Literal["gateway", "direct", "ollama", "lmstudio", "disabled"]:
        """AI provider mode priority: gateway > direct API keys (deprecated) > Ollama > LM Studio > disabled."""
        if self.PYDANTIC_AI_GATEWAY_API_KEY:
            return "gateway"
        if self.OPENAI_API_KEY:
            return "direct"
        if self.AI_PROVIDER == "ollama" and self.OLLAMA_BASE_URL:
            return "ollama"
        if self.AI_PROVIDER == "lmstudio" and self.LMSTUDIO_BASE_URL:
            return "lmstudio"
        return "disabled"

    # Effective AI config resolution: DB profile overrides .env.
    # Secrets (API keys) are NEVER stored in DB — they come from .env only.

    def effective_ai_provider(self, profile: AIProfileProtocol | None) -> str:
        if profile and profile.provider:
            return profile.provider
        return self.AI_PROVIDER

    def effective_ai_model(self, profile: AIProfileProtocol | None) -> str:
        if profile and profile.model:
            return profile.model
        return self.AI_MODEL

    def effective_ai_base_url(self, profile: AIProfileProtocol | None) -> str | None:
        if profile and profile.base_url:
            return profile.base_url
        eff_provider = self.effective_ai_provider(profile)
        if eff_provider == "ollama":
            return self.OLLAMA_BASE_URL
        if eff_provider == "lmstudio":
            return self.LMSTUDIO_BASE_URL
        return None

    def effective_ai_gateway_route(self, profile: AIProfileProtocol | None) -> str | None:
        if profile and profile.gateway_route:
            return profile.gateway_route
        return self.PYDANTIC_AI_GATEWAY_ROUTE

    def effective_ai_mode(self, profile: AIProfileProtocol | None) -> str:
        """Effective mode from profile-forced provider + env keys.

        A profile-forced local provider (lmstudio/ollama with a base URL) wins over
        gateway/direct env modes; otherwise env secrets decide.
        """
        eff_provider = self.effective_ai_provider(profile)
        eff_base_url = self.effective_ai_base_url(profile)
        if eff_provider == "ollama" and eff_base_url:
            return "ollama"
        if eff_provider == "lmstudio" and eff_base_url:
            return "lmstudio"
        if self.PYDANTIC_AI_GATEWAY_API_KEY:
            return "gateway"
        if self.OPENAI_API_KEY:
            return "direct"
        return "disabled"

    # Local dev sends via Mailpit (SMTP sink on localhost:1025). Production sends real mail through a self-hosted
    # Mailcow server on Hetzner (see docs/DEPLOYMENT.md "Production Email: Mailcow on Hetzner"). All values are env-
    # driven; nothing here is a real production endpoint. TLS note (naming is inverted vs. convention, matches
    # email.py): SMTP_TLS=true -> implicit TLS (aiosmtplib use_tls)  -> port 465 SMTP_SSL=true -> STARTTLS (aiosmtplib
    # start_tls)    -> port 587 Recommended Mailcow submission is 587 STARTTLS => SMTP_SSL=true.
    SMTP_HOST: str = "localhost"
    SMTP_PORT: int = 1025  # Mailpit default for local dev; Mailcow uses 587/465
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    SMTP_TLS: bool = False
    SMTP_SSL: bool = False
    EMAIL_FROM_ADDRESS: str = "noreply@falloutshelter.com"
    EMAIL_FROM_NAME: str = "Fallout Shelter"
    FRONTEND_URL: str = "http://localhost:5173"  # For email links

    # OAuth providers. Each is enabled iff its client id + secret pair is set.
    GOOGLE_CLIENT_ID: str | None = None
    GOOGLE_CLIENT_SECRET: str | None = None
    GITHUB_CLIENT_ID: str | None = None
    GITHUB_CLIENT_SECRET: str | None = None
    OAUTH_REDIRECT_BASE: str = "http://localhost:8000"

    LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    LOG_JSON_FORMAT: bool = False  # True for production (JSON), False for development (human-readable)
    LOG_FILE_PATH: str | None = None
    LOG_FILE_RETENTION_DAYS: int = 14

    INCIDENT_RETENTION_DAYS: int = Field(default=7, ge=1)
    # Read *or dismissed* notifications age out quickly; unread rows are user state and get a longer window.
    # Production is ~93% unread, so a single read-only prune would barely shrink the table.
    NOTIFICATION_READ_RETENTION_DAYS: int = Field(default=30, ge=1)
    NOTIFICATION_UNREAD_RETENTION_DAYS: int = Field(default=90, ge=1)
    CLEANUP_BATCH_SIZE: int = Field(default=500, ge=1, le=10_000)

    # Ambient social journal (Tier 1). Rows are written only when a pair's ambient kind changes, so
    # a week is a season of memory rather than an archive; the read path shows the newest one per pair.
    SOCIAL_EVENTS_ENABLED: bool = True
    SOCIAL_EVENT_RETENTION_DAYS: int = Field(default=7, ge=1)

    # Tier 3: LLM-voiced lines for social milestone transitions (dark). When on, the
    # tick writer enqueues one background generation per allowed kind; the frontend
    # prefers the voiced line and falls back to the catalog copy until it lands.
    SOCIAL_VOICE_LINES_ENABLED: bool = False
    # Kinds the LLM may voice. Silent kinds (quiet_company/awkward/null) never cost tokens.
    SOCIAL_VOICE_KINDS: list[str] = ["bonding", "romance", "friction", "rivalry", "feud"]

    # Crafting is wall-clock-driven (``advance_orders`` only detects completion), so the checker can run every Nth
    # tick without changing completion times.
    CRAFTING_ADVANCE_EVERY_N_TICKS: int = Field(default=5, ge=1)

    LOGFIRE_TOKEN: str | None = None  # Get token from https://logfire.pydantic.dev

    @property
    def logfire_enabled(self) -> bool:
        """Check if Logfire observability is configured."""
        return bool(self.LOGFIRE_TOKEN)

    ENABLE_RATE_LIMITING: bool = True
    RATE_LIMIT_REQUESTS: int = 600  # Requests per window per client IP
    RATE_LIMIT_WINDOW: int = 60  # Time window in seconds
    AUTO_BAN_THRESHOLD: int = 10  # Number of blocked requests before auto-ban
    AUTO_BAN_DURATION: int = 3600  # Ban duration in seconds (1 hour)
    IPINFO_TOKEN: str | None = None  # Optional: IPInfo API token for geolocation
    SECURITY_WHITELIST_IPS: list[str] = []  # IPs to whitelist (bypass rate limiting)
    SECURITY_BLACKLIST_IPS: list[str] = []  # IPs to block completely
    # Traefik's pod/network is the trusted reverse-proxy chain in k3s.
    SECURITY_TRUSTED_PROXIES: list[str] = []
    SECURITY_TRUSTED_PROXY_DEPTH: int = 1
    # Keep the API available when Redis (the shared rate-limit store) is down.
    SECURITY_REDIS_FAIL_OPEN: bool = True

    QUOTA_DISABLED: bool = False  # Disable token quotas (useful for local dev/testing)

    QUEST_DURATION_MULTIPLIER: float = Field(default=1.0, gt=0, le=1)

    SSE_HEARTBEAT_INTERVAL: int = Field(
        default=30,
        description="Default heartbeat interval (seconds) for SSE stream keep-alive. "
        "Individual streams (e.g. game ticks) may override with their own cadence.",
        ge=5,
        le=300,
    )

    @property
    def api_pool_connections(self) -> int:
        """Worst-case connections held by all API processes."""
        return self.WEB_CONCURRENCY * (self.API_DB_POOL_SIZE + self.API_DB_MAX_OVERFLOW)

    @property
    def task_pool_connections(self) -> int:
        """Worst-case connections held by every dramatiq worker event loop."""
        per_loop = self.TASK_DB_POOL_SIZE + self.TASK_DB_MAX_OVERFLOW
        return self.DRAMATIQ_PROCESSES * self.DRAMATIQ_THREADS * per_loop

    @property
    def peak_database_connections(self) -> int:
        """Worst-case total connections against max_connections: application pools plus
        PostgreSQL's reserved superuser slots.
        """
        return self.POSTGRES_RESERVED_CONNECTIONS + self.api_pool_connections + self.task_pool_connections

    @property
    def redis_url(self) -> str:
        return f"redis://{self.REDIS_HOST}:{self.REDIS_PORT}"

    @property
    def log_file_path(self) -> str | None:
        """Return the configured log path, with a persistent production default."""
        if self.LOG_FILE_PATH:
            return self.LOG_FILE_PATH
        if self.ENVIRONMENT == "production":
            return "/var/log/fallout_shelter/app.log"
        return None

    @property
    def project_root(self) -> Path:
        """Get the project root directory (where CHANGELOG.md is located)."""
        return Path(__file__).parent.parent.parent.parent

    @field_validator("ASYNC_DATABASE_URI", mode="after")
    @classmethod
    def assemble_db_connection(cls, v: str | None, info: FieldValidationInfo) -> Any:
        if isinstance(v, str) and not v:
            return PostgresDsn.build(
                scheme="postgresql+asyncpg",
                username=info.data["POSTGRES_USER"],
                password=info.data["POSTGRES_PASSWORD"],
                host=info.data["POSTGRES_SERVER"],
                path=info.data["POSTGRES_DB"],
            )
        return v

    @model_validator(mode="after")
    def ensure_frontend_origin(self) -> "Settings":
        if self.ENVIRONMENT != "local" and self.QUEST_DURATION_MULTIPLIER != 1.0:
            raise ValueError("QUEST_DURATION_MULTIPLIER must be 1.0 outside local development")
        if self.FRONTEND_URL and self.FRONTEND_URL not in self.BACKEND_CORS_ORIGINS:
            self.BACKEND_CORS_ORIGINS.append(self.FRONTEND_URL)
        return self

    @model_validator(mode="after")
    def validate_connection_budget(self) -> "Settings":
        if self.API_DB_SESSION_CONCURRENCY >= self.API_DB_POOL_SIZE + self.API_DB_MAX_OVERFLOW:
            raise ValueError("API_DB_SESSION_CONCURRENCY must be below API pool capacity to leave headroom")
        if self.peak_database_connections >= self.POSTGRES_MAX_CONNECTIONS:
            raise ValueError(
                "PostgreSQL connection budget leaves no headroom: "
                f"reserved={self.POSTGRES_RESERVED_CONNECTIONS} + "
                f"api={self.api_pool_connections} + "
                f"task={self.task_pool_connections} = {self.peak_database_connections} "
                f">= max_connections={self.POSTGRES_MAX_CONNECTIONS}"
            )
        return self

    @model_validator(mode="after")
    def validate_notification_retention(self) -> "Settings":
        if self.NOTIFICATION_UNREAD_RETENTION_DAYS < self.NOTIFICATION_READ_RETENTION_DAYS:
            raise ValueError("NOTIFICATION_UNREAD_RETENTION_DAYS must be >= NOTIFICATION_READ_RETENTION_DAYS")
        return self

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


# Host used when RUSTFS_HOSTNAME is unset. Public storage URLs fall back to this
# endpoint too, so any Content-Security-Policy that plays stored audio must allow
# it as well (guarded by app/tests/test_infra/test_asset_csp.py).
DEFAULT_RUSTFS_HOSTNAME = "s3.evillab.dev"

AVATAR_HOST_SUFFIX = "evillab.tech"


def rustfs_endpoint_hostname() -> str:
    """Host the S3 client talks to; ``public_url`` falls back to it when no public URL is set."""
    hostname = getattr(settings, "RUSTFS_HOSTNAME", None) or DEFAULT_RUSTFS_HOSTNAME
    return hostname.lower()


def allowed_avatar_hosts() -> frozenset[str]:
    """Exact hosts an ``avatar_url`` may point at, derived from the storage config in one place.

    The public host alone is not enough: ``RustFSAdapter.public_url`` falls back to the
    internal endpoint when ``RUSTFS_PUBLIC_URL`` is unset, so an imported avatar would
    otherwise be rejected by the very validator that guards its own column.
    """
    hosts = {rustfs_endpoint_hostname()}
    public_url = getattr(settings, "RUSTFS_PUBLIC_URL", None)
    if public_url:
        public_host = urlparse(public_url).hostname
        if public_host:
            hosts.add(public_host.lower())
    return frozenset(hosts)


def is_our_avatar_host(host: str) -> bool:
    """True for a hostname our own storage or CDN serves avatars from."""
    normalised = host.lower()
    return normalised in allowed_avatar_hosts() or normalised.endswith(f".{AVATAR_HOST_SUFFIX}")


def is_allowed_avatar_url(avatar_url: str) -> bool:
    """Only relative paths and our own https hosts stay settable; external images are imported."""
    # urlparse strips tab, CR, LF and NUL, so ``/\t//evil.example/a.png`` parses as a relative path while a
    # browser strips the same character and resolves it off-site. Reject every C0 control before parsing.
    if "\\" in avatar_url or any(ord(character) < 0x20 or ord(character) == 0x7F for character in avatar_url):
        return False
    try:
        parsed = urlparse(avatar_url)
    except ValueError:
        return False
    if parsed.scheme == "" and parsed.netloc == "":
        # Exactly one leading slash: ``//host`` and ``///host`` are scheme-relative and a
        # browser resolves them off-site.
        return avatar_url.startswith("/") and not avatar_url.startswith("//")
    # Absolute must be https: the frontend CSP allows https://*.evillab.tech only, and an http
    # avatar would be blocked as mixed content on the https page anyway.
    if parsed.scheme != "https":
        return False
    return is_our_avatar_host(parsed.hostname or "")


settings = Settings()


def voice_line_kind_allowed(kind: str | None) -> bool:
    """Whether a journal transition earns an LLM line: dark flag plus the kind allowlist.

    The single answer to that question; the tick writer, the generator and the actor's
    eligibility check all defer to it so the rule cannot drift between them.
    """
    return settings.SOCIAL_VOICE_LINES_ENABLED and kind is not None and kind in settings.SOCIAL_VOICE_KINDS
