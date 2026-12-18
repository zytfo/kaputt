"""Pydantic models mirroring the schemas in api/openapi.yaml (same names, same fields)."""

from datetime import date, datetime
from typing import Any, Literal

from pydantic import UUID4, BaseModel, Field

Status = Literal["new", "routed", "in_progress", "resolved", "verified", "rejected"]
Category = Literal["waste", "road", "lighting", "park", "other"]
DepartmentCode = Literal["MA48", "MA28", "MA33", "MA42", "OPERATOR"]
Severity = Literal["low", "medium", "high", "urgent"]
Source = Literal["app", "voice"]
Actor = Literal["agent", "citizen", "department", "operator", "worker"]
Language = Literal["de", "en"]
EventType = Literal[
    "created", "classified", "routed", "duplicate_merged", "submitted", "status_changed",
    "reminder_sent", "call_started", "call_finished", "verify_requested", "verified",
    "verify_failed", "rejected", "chain_anchored", "reward_paid", "error",
    "claimed", "proof_submitted", "review_returned",
]


class ChainRef(BaseModel):
    tx_hash: str
    explorer_url: str


class ReportEvent(BaseModel):
    id: int
    report_id: int | None
    type: EventType
    actor: Actor
    message: str
    payload: dict[str, Any] | None = None
    created_at: datetime


class Call(BaseModel):
    id: int
    report_id: int
    direction: Literal["inbound", "outbound"]
    summary: str | None = None
    outcome: str | None = None
    promised_date: date | None = None
    transcript: str | None = None
    created_at: datetime


class ReportSummary(BaseModel):
    id: int
    status: Status
    category: Category | None = None
    department: DepartmentCode | None = None
    severity: Severity | None = None
    title: str | None = None
    description_ai: str | None = None
    address: str | None = None
    lat: float
    lng: float
    photo_before_url: str | None = None
    reporter_count: int
    priority: int
    source: Source
    created_at: datetime
    updated_at: datetime
    due_at: datetime | None = None
    chain: ChainRef | None = None


class AiCheck(BaseModel):
    fixed: bool
    reason: str


class Proof(BaseModel):
    id: int
    photo_url: str
    created_at: datetime
    ai_check: AiCheck | None = None
    review: Literal["pending", "returned", "confirmed"]
    review_note: str | None = None


class ReportDetail(ReportSummary):
    description_raw: str | None = None
    letter_de: str | None = None
    photo_after_url: str | None = None
    rejection_reason: str | None = None
    merged_into: int | None = None  # set when an operator merged this report into another
    assignee: Literal["worker"] | None = None  # who holds the job; never the worker's id
    proofs: list[Proof] = []
    events: list[ReportEvent] = []
    calls: list[Call] = []


class JobReview(BaseModel):
    state: Literal["none", "pending", "returned", "confirmed"]
    note: str | None = None


class WorkerJob(ReportSummary):
    assignment: Literal["available", "mine"]
    claimed_at: datetime | None = None
    photo_after_url: str | None = None
    proof: Proof | None = None
    review: JobReview


class ReviewIn(BaseModel):
    citizen_id: UUID4
    proof_id: int
    decision: Literal["confirm", "reopen"]
    note: str | None = Field(default=None, max_length=500)


class Emergency(BaseModel):
    message: str
    phone: str


class VoiceAttempt(BaseModel):
    outcome: Literal["filing", "created", "merged", "not_an_issue", "unknown"] = "filing"
    report_id: int | None = None
    title: str | None = None
    message: str = ""
    emergency: Emergency | None = None


class VoiceReceipt(BaseModel):
    ended: bool = False
    attempts: list[VoiceAttempt] = Field(default_factory=list)


class SubmitResult(BaseModel):
    outcome: Literal["created", "merged", "not_an_issue"]
    message: str
    report: ReportDetail | None = None
    emergency: Emergency | None = None


class Reward(BaseModel):
    amount: int
    token: str
    tx_hash: str | None = None
    explorer_url: str | None = None


class VerifyResult(BaseModel):
    fixed: bool
    reason: str
    report: ReportDetail
    reward: Reward | None = None


class MapPoint(BaseModel):
    id: int
    lat: float
    lng: float
    status: Status
    category: Category | None = None
    title: str | None = None
    reporter_count: int


class Department(BaseModel):
    code: DepartmentCode
    name: str
    phone: str | None = None
    open_count: int


class StatsTotals(BaseModel):
    reports: int
    open: int
    verified: int
    duplicates_merged: int
    calls_made: int
    reminders_sent: int


class DepartmentStats(BaseModel):
    department: DepartmentCode
    open: int
    resolved: int
    avg_days_to_resolve: float | None = None


class Stats(BaseModel):
    totals: StatsTotals
    departments: list[DepartmentStats]


class Clock(BaseModel):
    now: datetime
    offset_days: int


class ProviderSlot(BaseModel):
    active: str
    model: str | None = None
    available: list[str]


class Providers(BaseModel):
    llm_vision: ProviderSlot
    llm_text: ProviderSlot
    voice: ProviderSlot
    chain: ProviderSlot


# ── request bodies ──────────────────────────────────────────────────────────
class AdvanceClockIn(BaseModel):
    days: int = Field(ge=1, le=60)


class SetStatusIn(BaseModel):
    status: Literal["in_progress", "resolved", "rejected"]
    reason: str | None = None


class RouteIn(BaseModel):
    department: DepartmentCode


class UpdateDepartmentIn(BaseModel):
    phone: str | None = None


class SetProvidersIn(BaseModel):
    llm_vision: str | None = None
    llm_text: str | None = None
    voice: str | None = None
    chain: str | None = None


# ── LLM structured outputs (internal, not in the contract) ──────────────────
class Classification(BaseModel):
    is_valid_issue: bool = Field(description="False if the photo/text does not show a public city problem")
    category: Category
    severity: Severity
    title: str = Field(max_length=80, description="2-5 word title, e.g. 'Broken bin'")
    description_ai: str = Field(max_length=400, description="One sentence describing the problem")
    is_dangerous: bool = Field(description="True if someone could get hurt (open manhole, downed cable)")


class VerifyJudgement(BaseModel):
    fixed: bool
    reason: str = Field(max_length=400, description="One sentence explaining the judgement")


class Guess(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    category: Category


class Guesses(BaseModel):
    """What the vision model sees in a photo before the resident files it."""
    dangerous: bool
    choices: list[Guess]


class PreviewChoice(BaseModel):
    title: str
    department: DepartmentCode


class Preview(BaseModel):
    dangerous: bool
    choices: list[PreviewChoice]


class MergeIn(BaseModel):
    into_report_id: int


class ChainTx(BaseModel):
    kind: Literal["file", "status"]
    status: str
    tx_hash: str
    explorer_url: str | None  # null on the test ledger
    anchored_at: datetime


class ChainTrail(BaseModel):
    """Everything needed to check a report against the public registry."""
    network: Literal["fuji", "fake"]
    contract_address: str | None
    contract_url: str | None
    content_hash: str | None
    matches: bool | None  # the database still agrees with the anchored hash; null until filed
    filed: ChainTx | None
    statuses: list[ChainTx]
    pending: int


class ChainDepartment(BaseModel):
    department: str
    name: str
    reports: int
    fixed: int
    open: int
    rejected: int
    avg_days_to_fix: float | None
    median_days_to_fix: float | None
    oldest_open_days: float | None


class ChainStats(BaseModel):
    network: Literal["fuji", "fake"]
    contract_address: str | None
    contract_url: str | None
    events: int
    as_of: datetime
    departments: list[ChainDepartment]
