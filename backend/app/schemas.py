"""Pydantic schemas for request validation and API responses."""

from datetime import datetime
from typing import Dict, List, Optional
from pydantic import BaseModel, EmailStr, Field


class CandidateCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr


class CandidateOut(BaseModel):
    id: int
    name: str
    email: str
    created_at: datetime

    model_config = {"from_attributes": True}


class QuestionOut(BaseModel):
    id: int
    question: str
    option_a: str
    option_b: str
    option_c: str
    option_d: str
    category: str

    model_config = {"from_attributes": True}


class ExamStartRequest(BaseModel):
    candidate_id: int
    consent_webcam: bool
    consent_snapshot: bool = False


class ExamProgressUpdate(BaseModel):
    answers: Dict[str, str] = Field(default_factory=dict)
    marked_for_review: List[int] = Field(default_factory=list)


class ExamSubmitRequest(BaseModel):
    answers: Dict[str, str] = Field(default_factory=dict)
    marked_for_review: List[int] = Field(default_factory=list)
    auto_submitted: bool = False
    duration_seconds: Optional[int] = None


class BrowserEventRequest(BaseModel):
    examination_id: int
    event_type: str
    description: str
    severity: Optional[str] = None
    metadata: Optional[Dict[str, str]] = None


class FrameCheckRequest(BaseModel):
    image_base64: str


class FrameAnalyzeRequest(BaseModel):
    examination_id: int
    image_base64: str
    include_preview: bool = True


class CameraStatusRequest(BaseModel):
    examination_id: int
    status: str  # disconnected, unavailable, reconnected
    reason: str = ""


class EventReviewRequest(BaseModel):
    reviewed: bool = True
    reviewer_note: str = ""


class ExamReviewRequest(BaseModel):
    human_review_status: str  # Cleared, Flagged for Review, Needs Follow-up, Pending Review
    human_review_notes: str = ""


class ProctoringEventOut(BaseModel):
    id: int
    candidate_id: int
    examination_id: Optional[int]
    event_type: str
    timestamp: datetime
    severity: str
    description: str
    source: str
    observable_note: str
    snapshot_path: Optional[str]
    risk_delta: int
    reviewed: bool
    reviewer_note: str

    model_config = {"from_attributes": True}


class ExaminationOut(BaseModel):
    id: int
    candidate_id: int
    candidate_name: Optional[str] = None
    candidate_email: Optional[str] = None
    start_time: datetime
    end_time: Optional[datetime]
    score: float
    status: str
    total_questions: int
    attempted_count: int
    correct_count: int
    incorrect_count: int
    duration_seconds: int
    consent_webcam: bool
    consent_snapshot: bool
    current_face_status: str
    current_gaze: str
    current_head_orientation: str
    tab_switch_count: int
    fullscreen_exit_count: int
    face_absence_count: int
    face_absence_duration_sec: float
    multiple_face_count: int
    head_movement_count: int
    webcam_disconnect_count: int
    total_suspicious_events: int
    risk_score: int
    risk_level: str
    monitoring_status: str
    human_review_status: str
    human_review_notes: str

    model_config = {"from_attributes": True}


class ReportSummaryOut(BaseModel):
    examination: ExaminationOut
    events: List[ProctoringEventOut]
    report_id: Optional[int] = None
    report_url: Optional[str] = None
    disclaimer: str
