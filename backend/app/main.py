"""FastAPI application entry point for the AI-Based Online Examination Proctoring System."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from .ai_proctoring import ai_proctor
from .config import REPORTS_DIR, SNAPSHOTS_DIR, ProctoringSettings, get_settings, update_settings
from .database import Base, SessionLocal, engine, get_db
from .models import Candidate, Examination, ProctoringEvent, Question, Report
from .pdf_report import generate_exam_report_pdf
from .schemas import (
    BrowserEventRequest,
    CameraStatusRequest,
    CandidateCreate,
    CandidateOut,
    EventReviewRequest,
    ExaminationOut,
    ExamProgressUpdate,
    ExamReviewRequest,
    ExamStartRequest,
    ExamSubmitRequest,
    FrameAnalyzeRequest,
    FrameCheckRequest,
    ProctoringEventOut,
    QuestionOut,
    ReportSummaryOut,
)
from .scoring import RISK_DISCLAIMER, apply_risk_update, compute_risk_delta_for_event
from .seed_questions import seed_questions_if_empty
from .ws_manager import ws_manager


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_questions_if_empty(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="ProctorGuard AI — Online Examination & Proctoring API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _exam_to_out(exam: Examination) -> ExaminationOut:
    candidate = exam.candidate
    return ExaminationOut(
        id=exam.id,
        candidate_id=exam.candidate_id,
        candidate_name=candidate.name if candidate else None,
        candidate_email=candidate.email if candidate else None,
        start_time=exam.start_time,
        end_time=exam.end_time,
        score=exam.score,
        status=exam.status,
        total_questions=exam.total_questions,
        attempted_count=exam.attempted_count,
        correct_count=exam.correct_count,
        incorrect_count=exam.incorrect_count,
        duration_seconds=exam.duration_seconds,
        consent_webcam=exam.consent_webcam,
        consent_snapshot=exam.consent_snapshot,
        current_face_status=exam.current_face_status,
        current_gaze=exam.current_gaze,
        current_head_orientation=exam.current_head_orientation,
        tab_switch_count=exam.tab_switch_count,
        fullscreen_exit_count=exam.fullscreen_exit_count,
        face_absence_count=exam.face_absence_count,
        face_absence_duration_sec=round(exam.face_absence_duration_sec, 1),
        multiple_face_count=exam.multiple_face_count,
        head_movement_count=exam.head_movement_count,
        webcam_disconnect_count=exam.webcam_disconnect_count,
        total_suspicious_events=exam.total_suspicious_events,
        risk_score=exam.risk_score,
        risk_level=exam.risk_level,
        monitoring_status=exam.monitoring_status,
        human_review_status=exam.human_review_status,
        human_review_notes=exam.human_review_notes,
    )


def _record_event(
    db: Session,
    exam: Examination,
    event_type: str,
    severity: str,
    description: str,
    source: str,
    observable_note: str = "",
    snapshot_path: Optional[str] = None,
) -> ProctoringEvent:
    delta = compute_risk_delta_for_event(event_type, exam)
    if delta > 0:
        apply_risk_update(exam, delta)

    if severity in ("medium", "high") or delta > 0:
        exam.total_suspicious_events += 1

    ev = ProctoringEvent(
        candidate_id=exam.candidate_id,
        examination_id=exam.id,
        event_type=event_type,
        severity=severity,
        description=description,
        source=source,
        observable_note=observable_note,
        snapshot_path=snapshot_path,
        risk_delta=delta,
    )
    db.add(ev)
    return ev


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "ProctorGuard AI"}


# --- Candidate & Questions ---

@app.post("/api/candidates/register", response_model=CandidateOut)
def register_candidate(payload: CandidateCreate, db: Session = Depends(get_db)):
    email_norm = payload.email.strip().lower()
    existing = db.query(Candidate).filter(Candidate.email == email_norm).first()
    if existing:
        existing.name = payload.name.strip()
        db.commit()
        db.refresh(existing)
        return existing

    candidate = Candidate(name=payload.name.strip(), email=email_norm)
    db.add(candidate)
    db.commit()
    db.refresh(candidate)
    return candidate


@app.get("/api/questions", response_model=List[QuestionOut])
def get_questions(db: Session = Depends(get_db)):
    return db.query(Question).order_by(Question.id.asc()).all()


# --- Readiness & Exam Lifecycle ---

@app.post("/api/proctoring/readiness-check")
def check_readiness(payload: FrameCheckRequest):
    return ai_proctor.check_readiness(payload.image_base64)


@app.post("/api/exams/start", response_model=ExaminationOut)
async def start_examination(payload: ExamStartRequest, db: Session = Depends(get_db)):
    if not payload.consent_webcam:
        raise HTTPException(
            status_code=400,
            detail="Explicit webcam monitoring consent is required before starting the examination.",
        )

    candidate = db.query(Candidate).filter(Candidate.id == payload.candidate_id).first()
    if not candidate:
        raise HTTPException(status_code=404, detail="Candidate not found.")

    total_q = db.query(Question).count()
    exam = Examination(
        candidate_id=candidate.id,
        total_questions=total_q,
        consent_webcam=payload.consent_webcam,
        consent_snapshot=payload.consent_snapshot,
        status="in_progress",
        current_face_status="Face Detected",
        current_gaze="Looking Toward Screen (Approximate)",
        current_head_orientation="Center",
        monitoring_status="Monitoring Active",
    )
    db.add(exam)
    db.flush()

    ai_proctor.reset_session(exam.id)
    ev = _record_event(
        db,
        exam,
        event_type="exam_started",
        severity="info",
        description="Examination started with explicit webcam monitoring consent.",
        source="system",
        observable_note="Candidate completed system readiness checklist.",
    )
    db.commit()
    db.refresh(exam)
    db.refresh(ev)

    exam_out = _exam_to_out(exam)
    await ws_manager.broadcast_to_admins(
        {
            "type": "exam_update",
            "examination": exam_out.model_dump(mode="json"),
            "new_events": [ProctoringEventOut.model_validate(ev).model_dump(mode="json")],
        }
    )
    return exam_out


@app.put("/api/exams/{exam_id}/progress")
def save_progress(exam_id: int, payload: ExamProgressUpdate, db: Session = Depends(get_db)):
    exam = db.query(Examination).filter(Examination.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")
    if exam.status != "in_progress":
        raise HTTPException(status_code=400, detail="Examination is already completed.")

    exam.answers_json = json.dumps(payload.answers)
    exam.marked_json = json.dumps(payload.marked_for_review)
    exam.attempted_count = sum(1 for v in payload.answers.values() if v in ("A", "B", "C", "D"))
    db.commit()
    return {"saved": True, "attempted_count": exam.attempted_count}


@app.post("/api/exams/{exam_id}/submit", response_model=ReportSummaryOut)
async def submit_examination(
    exam_id: int, payload: ExamSubmitRequest, db: Session = Depends(get_db)
):
    exam = db.query(Examination).filter(Examination.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")

    if exam.status != "in_progress":
        events = (
            db.query(ProctoringEvent)
            .filter(ProctoringEvent.examination_id == exam.id)
            .order_by(ProctoringEvent.timestamp.asc())
            .all()
        )
        existing_rep = (
            db.query(Report)
            .filter(Report.examination_id == exam.id)
            .order_by(Report.id.desc())
            .first()
        )
        return ReportSummaryOut(
            examination=_exam_to_out(exam),
            events=[ProctoringEventOut.model_validate(e) for e in events],
            report_id=existing_rep.id if existing_rep else None,
            report_url=f"/api/reports/{exam.id}/pdf",
            disclaimer=RISK_DISCLAIMER,
        )

    questions = db.query(Question).all()
    answer_key: Dict[str, str] = {str(q.id): q.correct_answer for q in questions}

    attempted = 0
    correct = 0
    incorrect = 0
    for qid_str, chosen in payload.answers.items():
        if chosen in ("A", "B", "C", "D") and qid_str in answer_key:
            attempted += 1
            if chosen == answer_key[qid_str]:
                correct += 1
            else:
                incorrect += 1

    now = datetime.now(timezone.utc)
    start_dt = exam.start_time
    if start_dt.tzinfo is None:
        start_dt = start_dt.replace(tzinfo=timezone.utc)
    computed_duration = int(max(1, (now - start_dt).total_seconds()))

    exam.answers_json = json.dumps(payload.answers)
    exam.marked_json = json.dumps(payload.marked_for_review)
    exam.end_time = now
    exam.duration_seconds = payload.duration_seconds if payload.duration_seconds is not None else computed_duration
    exam.total_questions = len(questions)
    exam.attempted_count = attempted
    exam.correct_count = correct
    exam.incorrect_count = incorrect
    exam.score = round((correct / len(questions)) * 100.0, 2) if questions else 0.0
    exam.status = "auto_submitted" if payload.auto_submitted else "submitted"

    if exam.risk_level == "High":
        exam.monitoring_status = "Completed - Flagged for Human Review"
    elif exam.risk_level == "Medium":
        exam.monitoring_status = "Completed - Needs Human Review"
    else:
        exam.monitoring_status = "Completed - Clear"

    sub_desc = (
        "Examination auto-submitted when countdown timer expired."
        if payload.auto_submitted
        else "Candidate manually submitted the examination."
    )
    _record_event(
        db,
        exam,
        event_type="exam_submitted",
        severity="info",
        description=sub_desc,
        source="system",
        observable_note=f"Score: {exam.score:.1f}% ({correct}/{len(questions)} correct).",
    )
    db.commit()

    events = (
        db.query(ProctoringEvent)
        .filter(ProctoringEvent.examination_id == exam.id)
        .order_by(ProctoringEvent.timestamp.asc())
        .all()
    )
    pdf_path = generate_exam_report_pdf(exam.candidate, exam, events)
    report = Report(
        candidate_id=exam.candidate_id,
        examination_id=exam.id,
        risk_score=exam.risk_score,
        report_path=pdf_path.name,
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    db.refresh(exam)

    ai_proctor.reset_session(exam.id)
    ws_manager.clear_preview(exam.id)

    exam_out = _exam_to_out(exam)
    await ws_manager.broadcast_to_admins(
        {
            "type": "exam_update",
            "examination": exam_out.model_dump(mode="json"),
            "new_events": [ProctoringEventOut.model_validate(events[-1]).model_dump(mode="json")] if events else [],
        }
    )

    return ReportSummaryOut(
        examination=exam_out,
        events=[ProctoringEventOut.model_validate(e) for e in events],
        report_id=report.id,
        report_url=f"/api/reports/{exam.id}/pdf",
        disclaimer=RISK_DISCLAIMER,
    )


# --- Real-Time AI Webcam & Browser Proctoring Endpoints ---

@app.post("/api/proctoring/frame")
async def analyze_webcam_frame(payload: FrameAnalyzeRequest, db: Session = Depends(get_db)):
    exam = db.query(Examination).filter(Examination.id == payload.examination_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")
    if exam.status != "in_progress":
        return {"status": "ignored", "reason": "Examination already completed."}
    if not exam.consent_webcam:
        raise HTTPException(status_code=403, detail="Webcam monitoring consent not granted.")

    result = ai_proctor.analyze_exam_frame(
        exam_id=exam.id,
        image_base64=payload.image_base64,
        consent_snapshot=exam.consent_snapshot,
    )
    if not result["valid_frame"]:
        return result

    exam.current_face_status = result["face_status"]
    exam.current_head_orientation = result["head_orientation"]
    exam.current_gaze = result["gaze_direction"]
    exam.face_absence_duration_sec += result["absence_duration_added"]

    created_events: List[ProctoringEvent] = []
    for ev_data in result["events"]:
        ev_type = ev_data["event_type"]
        if ev_type == "face_absent":
            exam.face_absence_count += 1
        elif ev_type == "multiple_faces_detected":
            exam.multiple_face_count += 1
        elif ev_type == "head_movement":
            exam.head_movement_count += 1

        ev = _record_event(
            db,
            exam,
            event_type=ev_type,
            severity=ev_data["severity"],
            description=ev_data["description"],
            source=ev_data["source"],
            observable_note=ev_data["observable_note"],
            snapshot_path=ev_data["snapshot_path"],
        )
        created_events.append(ev)

    db.commit()
    for ev in created_events:
        db.refresh(ev)
    db.refresh(exam)

    preview_frame = payload.image_base64 if (payload.include_preview and exam.consent_webcam) else None
    if preview_frame:
        ws_manager.set_preview(exam.id, preview_frame)

    exam_out = _exam_to_out(exam)
    await ws_manager.broadcast_to_admins(
        {
            "type": "telemetry_update",
            "examination": exam_out.model_dump(mode="json"),
            "preview_frame": preview_frame,
            "new_events": [
                ProctoringEventOut.model_validate(ev).model_dump(mode="json")
                for ev in created_events
            ],
        }
    )

    return {
        **result,
        "risk_score": exam.risk_score,
        "risk_level": exam.risk_level,
        "events_recorded": [ProctoringEventOut.model_validate(ev) for ev in created_events],
    }


@app.post("/api/proctoring/browser-event")
async def record_browser_event(payload: BrowserEventRequest, db: Session = Depends(get_db)):
    exam = db.query(Examination).filter(Examination.id == payload.examination_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")
    if exam.status != "in_progress":
        return {"status": "ignored"}

    ev_type = payload.event_type.strip().lower()
    severity_map = {
        "tab_switch": "medium",
        "window_blur": "low",
        "window_focus": "info",
        "fullscreen_exit": "medium",
        "copy_attempt": "medium",
        "paste_attempt": "medium",
        "right_click": "low",
        "restricted_shortcut": "medium",
    }
    severity = payload.severity or severity_map.get(ev_type, "low")

    if ev_type == "tab_switch":
        exam.tab_switch_count += 1
    elif ev_type == "fullscreen_exit":
        exam.fullscreen_exit_count += 1

    observable_note = (
        "Browser-observable DOM/Window event only; external OS applications cannot be observed."
    )
    ev = _record_event(
        db,
        exam,
        event_type=ev_type,
        severity=severity,
        description=payload.description,
        source="browser",
        observable_note=observable_note,
    )
    db.commit()
    db.refresh(ev)
    db.refresh(exam)

    exam_out = _exam_to_out(exam)
    ev_out = ProctoringEventOut.model_validate(ev)
    await ws_manager.broadcast_to_admins(
        {
            "type": "exam_update",
            "examination": exam_out.model_dump(mode="json"),
            "new_events": [ev_out.model_dump(mode="json")],
        }
    )
    return {
        "event": ev_out,
        "risk_score": exam.risk_score,
        "risk_level": exam.risk_level,
    }


@app.post("/api/proctoring/camera-status")
async def report_camera_status(payload: CameraStatusRequest, db: Session = Depends(get_db)):
    exam = db.query(Examination).filter(Examination.id == payload.examination_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")
    if exam.status != "in_progress":
        return {"status": "ignored"}

    status_lower = payload.status.strip().lower()
    if status_lower in ("disconnected", "unavailable"):
        exam.webcam_disconnect_count += 1
        exam.current_face_status = "Camera Disconnected"
        ws_manager.clear_preview(exam.id)
        ev = _record_event(
            db,
            exam,
            event_type="webcam_disconnected",
            severity="high",
            description=f"Webcam {status_lower}: {payload.reason or 'Media stream ended or became unavailable.'}",
            source="webcam_ai",
            observable_note="Browser MediaStreamTrack ended/muted event.",
        )
    else:
        exam.current_face_status = "Camera Reconnected"
        ev = _record_event(
            db,
            exam,
            event_type="webcam_reconnected",
            severity="info",
            description="Webcam stream reconnected.",
            source="webcam_ai",
            observable_note="MediaStream resumed.",
        )

    db.commit()
    db.refresh(ev)
    db.refresh(exam)

    exam_out = _exam_to_out(exam)
    ev_out = ProctoringEventOut.model_validate(ev)
    await ws_manager.broadcast_to_admins(
        {
            "type": "exam_update",
            "examination": exam_out.model_dump(mode="json"),
            "new_events": [ev_out.model_dump(mode="json")],
        }
    )
    return {"event": ev_out, "risk_score": exam.risk_score, "risk_level": exam.risk_level}


# --- Admin / Proctor Dashboard & Reports ---

@app.get("/api/admin/examinations", response_model=List[ExaminationOut])
def list_examinations(db: Session = Depends(get_db)):
    exams = db.query(Examination).order_by(Examination.start_time.desc()).all()
    return [_exam_to_out(e) for e in exams]


@app.get("/api/admin/examinations/{exam_id}")
def get_examination_detail(exam_id: int, db: Session = Depends(get_db)):
    exam = db.query(Examination).filter(Examination.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")

    events = (
        db.query(ProctoringEvent)
        .filter(ProctoringEvent.examination_id == exam.id)
        .order_by(ProctoringEvent.timestamp.desc())
        .all()
    )
    return {
        "examination": _exam_to_out(exam),
        "events": [ProctoringEventOut.model_validate(e) for e in events],
        "preview_frame": ws_manager.latest_previews.get(exam.id) if exam.consent_webcam else None,
        "disclaimer": RISK_DISCLAIMER,
    }


@app.get("/api/admin/examinations/{exam_id}/events", response_model=List[ProctoringEventOut])
def get_examination_events(
    exam_id: int,
    category: str = Query("all"),
    db: Session = Depends(get_db),
):
    query = db.query(ProctoringEvent).filter(ProctoringEvent.examination_id == exam_id)

    cat = category.lower()
    if cat == "face_camera":
        query = query.filter(
            ProctoringEvent.event_type.in_(
                [
                    "face_absent",
                    "face_absent_extended",
                    "face_returned",
                    "multiple_faces_detected",
                    "webcam_disconnected",
                    "webcam_reconnected",
                    "camera_frozen",
                ]
            )
        )
    elif cat == "head_gaze":
        query = query.filter(
            ProctoringEvent.event_type.in_(
                ["head_movement", "repeated_head_movement", "gaze_away"]
            )
        )
    elif cat == "browser":
        query = query.filter(ProctoringEvent.source == "browser")
    elif cat == "system":
        query = query.filter(ProctoringEvent.source == "system")

    return query.order_by(ProctoringEvent.timestamp.desc()).all()


@app.patch("/api/admin/events/{event_id}/review", response_model=ProctoringEventOut)
def review_event(event_id: int, payload: EventReviewRequest, db: Session = Depends(get_db)):
    ev = db.query(ProctoringEvent).filter(ProctoringEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found.")
    ev.reviewed = payload.reviewed
    ev.reviewer_note = payload.reviewer_note
    db.commit()
    db.refresh(ev)
    return ev


@app.patch("/api/admin/examinations/{exam_id}/review", response_model=ExaminationOut)
async def review_examination(
    exam_id: int, payload: ExamReviewRequest, db: Session = Depends(get_db)
):
    exam = db.query(Examination).filter(Examination.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")
    exam.human_review_status = payload.human_review_status
    exam.human_review_notes = payload.human_review_notes
    db.commit()
    db.refresh(exam)
    exam_out = _exam_to_out(exam)
    await ws_manager.broadcast_to_admins(
        {"type": "exam_update", "examination": exam_out.model_dump(mode="json"), "new_events": []}
    )
    return exam_out


@app.get("/api/admin/settings", response_model=ProctoringSettings)
def read_proctoring_settings():
    return get_settings()


@app.put("/api/admin/settings", response_model=ProctoringSettings)
def write_proctoring_settings(payload: ProctoringSettings):
    try:
        return update_settings(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/reports/{exam_id}/pdf")
def download_pdf_report(exam_id: int, db: Session = Depends(get_db)):
    exam = db.query(Examination).filter(Examination.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")

    events = (
        db.query(ProctoringEvent)
        .filter(ProctoringEvent.examination_id == exam.id)
        .order_by(ProctoringEvent.timestamp.asc())
        .all()
    )
    pdf_path = generate_exam_report_pdf(exam.candidate, exam, events)

    existing_report = (
        db.query(Report).filter(Report.examination_id == exam.id).first()
    )
    if not existing_report:
        db.add(
            Report(
                candidate_id=exam.candidate_id,
                examination_id=exam.id,
                risk_score=exam.risk_score,
                report_path=pdf_path.name,
            )
        )
        db.commit()
    else:
        existing_report.risk_score = exam.risk_score
        existing_report.report_path = pdf_path.name
        db.commit()

    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=f"ProctorGuard_Report_Exam_{exam.id}.pdf",
    )


@app.get("/api/snapshots/{filename}")
def get_event_snapshot(filename: str):
    safe_name = Path(filename).name
    target = SNAPSHOTS_DIR / safe_name
    if not target.exists():
        raise HTTPException(status_code=404, detail="Snapshot not found.")
    return FileResponse(path=str(target), media_type="image/jpeg")


@app.delete("/api/admin/examinations/{exam_id}")
async def delete_examination_data(exam_id: int, db: Session = Depends(get_db)):
    """Privacy safeguard: permanently delete examination, monitoring events, snapshots, and PDF report."""
    exam = db.query(Examination).filter(Examination.id == exam_id).first()
    if not exam:
        raise HTTPException(status_code=404, detail="Examination not found.")

    # Clean up files on disk
    for ev in exam.events:
        if ev.snapshot_path:
            snap_file = SNAPSHOTS_DIR / Path(ev.snapshot_path).name
            if snap_file.exists():
                snap_file.unlink()
    for rep in exam.reports:
        rep_file = REPORTS_DIR / Path(rep.report_path).name
        if rep_file.exists():
            rep_file.unlink()

    ai_proctor.reset_session(exam_id)
    ws_manager.clear_preview(exam_id)
    db.delete(exam)
    db.commit()

    await ws_manager.broadcast_to_admins({"type": "exam_deleted", "examination_id": exam_id})
    return {"deleted": True, "examination_id": exam_id}


@app.delete("/api/admin/candidates/{candidate_id}")
async def delete_candidate_data(candidate_id: int, db: Session = Depends(get_db)):
    """Privacy safeguard: permanently delete candidate and all associated exams, events, snapshots, reports."""
    candidate = db.query(Candidate).filter(Candidate.id == candidate_id).first()
    if not candidate:
        raise HTTPException(status_code=404, detail="Candidate not found.")

    for exam in candidate.examinations:
        for ev in exam.events:
            if ev.snapshot_path:
                snap_file = SNAPSHOTS_DIR / Path(ev.snapshot_path).name
                if snap_file.exists():
                    snap_file.unlink()
        for rep in exam.reports:
            rep_file = REPORTS_DIR / Path(rep.report_path).name
            if rep_file.exists():
                rep_file.unlink()
        ai_proctor.reset_session(exam.id)
        ws_manager.clear_preview(exam.id)

    db.delete(candidate)
    db.commit()
    await ws_manager.broadcast_to_admins({"type": "candidate_deleted", "candidate_id": candidate_id})
    return {"deleted": True, "candidate_id": candidate_id}


# --- WebSocket for Real-Time Admin / Proctor Dashboard ---

@app.websocket("/ws/admin")
async def admin_websocket(websocket: WebSocket):
    await ws_manager.connect_admin(websocket)
    try:
        db = SessionLocal()
        try:
            exams = db.query(Examination).order_by(Examination.start_time.desc()).all()
            await websocket.send_json(
                {
                    "type": "initial_state",
                    "examinations": [_exam_to_out(e).model_dump(mode="json") for e in exams],
                }
            )
        finally:
            db.close()

        while True:
            # Keep socket alive; ignore client pings or echo
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        ws_manager.disconnect_admin(websocket)
    except Exception:
        ws_manager.disconnect_admin(websocket)
