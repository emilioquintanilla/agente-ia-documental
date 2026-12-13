from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.shared.constants import MAX_DOCUMENT_IDS, MAX_IDENTIFIER_LENGTH, MAX_QUESTION_LENGTH


Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_IDENTIFIER_LENGTH, pattern=r"^[^\x00]+$")]
Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_QUESTION_LENGTH, pattern=r"^[^\x00]+$")]


class ChatAskRequest(BaseModel):
    question: Question
    session_id: Identifier | None = None
    document_ids: list[Identifier] = Field(default_factory=list, max_length=MAX_DOCUMENT_IDS)


class ChatSourceResponse(BaseModel):
    document_id: str
    chunk_id: str
    content: str
    score: float
    filename: str | None = None
    chunk_index: int | None = None
    page: int | None = None
    section: str | None = None
    rrf_score: float | None = None


class ChatLifecycleWarningResponse(BaseModel):
    document_id: str
    filename: str | None = None
    lifecycle_status: str
    version_number: int = 1
    active_document_id: str | None = None
    active_filename: str | None = None
    active_version_number: int | None = None
    message: str


class ChatAskResponse(BaseModel):
    answer: str
    sources: list[ChatSourceResponse]
    provider_status: str = "ok"
    lifecycle_warnings: list[ChatLifecycleWarningResponse] = Field(default_factory=list)
