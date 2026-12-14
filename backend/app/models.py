"""SQLAlchemy ORM models for Candidates, Examinations, Questions, ProctoringEvents, and Reports."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Candidate(Base):
    __tablename__ = "candidates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    email = Column(String(180), unique=True, nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    examinations = relationship(
        "Examination", back_populates="candidate", cascade="all, delete-orphan"
    )
    events = relationship(
        "ProctoringEvent", back_populates="candidate", cascade="all, delete-orphan"
    )
    reports = relationship(
        "Report", back_populates="candidate", cascade="all, delete-orphan"
    )


class Examination(Base):
    __tablename__ = "examinations"

    id = Column(Integer, primary_key=True, index=True)
    candidate_id = Column(Integer, ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False, index=True)
    start_time = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    end_time = Column(DateTime(timezone=True), nullable=True)
    score = Column(Float, default=0.0, nullable=False)
    status = Column(String(40), default="in_progress", nullable=False)  # in_progress, submitted, auto_submitted

    # Exam metrics
    total_questions = Column(Integer, default=30, nullable=False)
    attempted_count = Column(Integer, default=0, nullable=False)
    correct_count = Column(Integer, default=0, nullable=False)
    incorrect_count = Column(Integer, default=0, nullable=False)
    duration_seconds = Column(Integer, default=0, nullable=False)
    answers_json = Column(Text, default="{}", nullable=False)
    marked_json = Column(Text, default="[]", nullable=False)

    # Consent flags
    consent_webcam = Column(Boolean, default=False, nullable=False)
    consent_snapshot = Column(Boolean, default=False, nullable=False)

    # Real-time monitoring state
    current_face_status = Column(String(64), default="Initializing", nullable=False)
    current_gaze = Column(String(64), default="Unknown (Approximate)", nullable=False)
    current_head_orientation = Column(String(64), default="Center", nullable=False)
    tab_switch_count = Column(Integer, default=0, nullable=False)
    fullscreen_exit_count = Column(Integer, default=0, nullable=False)
    face_absence_count = Column(Integer, default=0, nullable=False)
    face_absence_duration_sec = Column(Float, default=0.0, nullable=False)
    multiple_face_count = Column(Integer, default=0, nullable=False)
    head_movement_count = Column(Integer, default=0, nullable=False)
    webcam_disconnect_count = Column(Integer, default=0, nullable=False)
    total_suspicious_events = Column(Integer, default=0, nullable=False)
    risk_score = Column(Integer, default=0, nullable=False)
    risk_level = Column(String(20), default="Low", nullable=False)
    monitoring_status = Column(String(64), default="Monitoring Active", nullable=False)
    human_review_status = Column(String(64), default="Pending Review", nullable=False)
    human_review_notes = Column(Text, default="", nullable=False)

    candidate = relationship("Candidate", back_populates="examinations")
    events = relationship(
        "ProctoringEvent", back_populates="examination", cascade="all, delete-orphan"
    )
    reports = relationship(
        "Report", back_populates="examination", cascade="all, delete-orphan"
    )


class Question(Base):
    __tablename__ = "questions"

    id = Column(Integer, primary_key=True, index=True)
    question = Column(Text, nullable=False)
    option_a = Column(Text, nullable=False)
    option_b = Column(Text, nullable=False)
    option_c = Column(Text, nullable=False)
    option_d = Column(Text, nullable=False)
    correct_answer = Column(String(1), nullable=False)  # 'A', 'B', 'C', 'D'
    category = Column(String(50), default="General", nullable=False)


class ProctoringEvent(Base):
    __tablename__ = "proctoring_events"

    id = Column(Integer, primary_key=True, index=True)
    candidate_id = Column(Integer, ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False, index=True)
    examination_id = Column(Integer, ForeignKey("examinations.id", ondelete="CASCADE"), nullable=True, index=True)
    event_type = Column(String(64), nullable=False, index=True)
    timestamp = Column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    severity = Column(String(20), default="low", nullable=False)  # info, low, medium, high
    description = Column(Text, nullable=False)
    source = Column(String(32), default="system", nullable=False)  # webcam_ai, browser, system
    observable_note = Column(Text, default="", nullable=False)
    snapshot_path = Column(String(255), nullable=True)
    risk_delta = Column(Integer, default=0, nullable=False)
    reviewed = Column(Boolean, default=False, nullable=False)
    reviewer_note = Column(Text, default="", nullable=False)

    candidate = relationship("Candidate", back_populates="events")
    examination = relationship("Examination", back_populates="events")


class Report(Base):
    __tablename__ = "reports"

    id = Column(Integer, primary_key=True, index=True)
    candidate_id = Column(Integer, ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False, index=True)
    examination_id = Column(Integer, ForeignKey("examinations.id", ondelete="CASCADE"), nullable=False, index=True)
    risk_score = Column(Integer, default=0, nullable=False)
    report_path = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    candidate = relationship("Candidate", back_populates="reports")
    examination = relationship("Examination", back_populates="reports")
