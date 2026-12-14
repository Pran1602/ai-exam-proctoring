"""End-to-end tests for ProctorGuard AI backend, AI monitoring, scoring, PDF reports, and WebSockets."""

import base64
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import ProctoringSettings, get_settings, update_settings
from app.database import Base, engine
from app.main import app


def _encode_bgr_to_base64(img: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


@pytest.fixture(autouse=True)
def reset_settings_and_db():
    update_settings(ProctoringSettings())
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    update_settings(ProctoringSettings())


def test_questions_seeded_and_registration_consent_enforced():
    with TestClient(app) as client:
        q_res = client.get("/api/questions")
        assert q_res.status_code == 200
        questions = q_res.json()
        assert len(questions) == 30
        assert "correct_answer" not in questions[0]

        cand_res = client.post(
            "/api/candidates/register",
            json={"name": "Test Candidate", "email": "test.candidate@example.com"},
        )
        assert cand_res.status_code == 200
        candidate_id = cand_res.json()["id"]

        # Must reject start without explicit webcam consent
        deny_res = client.post(
            "/api/exams/start",
            json={"candidate_id": candidate_id, "consent_webcam": False, "consent_snapshot": False},
        )
        assert deny_res.status_code == 400

        # Allow start with explicit consent
        start_res = client.post(
            "/api/exams/start",
            json={"candidate_id": candidate_id, "consent_webcam": True, "consent_snapshot": True},
        )
        assert start_res.status_code == 200
        exam = start_res.json()
        assert exam["status"] == "in_progress"
        assert exam["consent_webcam"] is True


def test_readiness_check_blank_and_invalid_frames():
    with TestClient(app) as client:
        blank = np.zeros((240, 320, 3), dtype=np.uint8)
        res = client.post(
            "/api/proctoring/readiness-check",
            json={"image_base64": _encode_bgr_to_base64(blank)},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["camera_ok"] is True
        assert data["face_detected"] is False
        assert data["face_count"] == 0

        bad = client.post(
            "/api/proctoring/readiness-check",
            json={"image_base64": "not-valid-base64"},
        )
        assert bad.status_code == 200
        assert bad.json()["camera_ok"] is False


def test_browser_events_risk_scoring_and_thresholds():
    # Tighten thresholds for fast deterministic testing
    settings = get_settings()
    settings.tab_switch_repeat_count = 2
    settings.fullscreen_exit_repeat_count = 2
    update_settings(settings)

    with TestClient(app) as client:
        cand = client.post(
            "/api/candidates/register",
            json={"name": "Risk Tester", "email": "risk@example.com"},
        ).json()
        exam = client.post(
            "/api/exams/start",
            json={"candidate_id": cand["id"], "consent_webcam": True, "consent_snapshot": False},
        ).json()
        exam_id = exam["id"]

        # First tab switch (below repeat threshold -> +0)
        r1 = client.post(
            "/api/proctoring/browser-event",
            json={"examination_id": exam_id, "event_type": "tab_switch", "description": "Tab switch 1"},
        ).json()
        assert r1["risk_score"] == 0
        assert r1["risk_level"] == "Low"

        # Second tab switch (meets repeat threshold -> +10)
        r2 = client.post(
            "/api/proctoring/browser-event",
            json={"examination_id": exam_id, "event_type": "tab_switch", "description": "Tab switch 2"},
        ).json()
        assert r2["risk_score"] == 10
        assert r2["risk_level"] == "Low"

        # Webcam disconnected -> +20 => total 30 (Medium)
        r3 = client.post(
            "/api/proctoring/camera-status",
            json={"examination_id": exam_id, "status": "disconnected", "reason": "Unplugged"},
        ).json()
        assert r3["risk_score"] == 30
        assert r3["risk_level"] == "Medium"

        # Restricted shortcuts & copy/paste -> push to High (>50)
        for ev_type in ("copy_attempt", "paste_attempt", "restricted_shortcut", "fullscreen_exit", "fullscreen_exit"):
            res = client.post(
                "/api/proctoring/browser-event",
                json={"examination_id": exam_id, "event_type": ev_type, "description": ev_type},
            ).json()
        assert res["risk_score"] >= 51
        assert res["risk_level"] == "High"


def test_ai_face_absence_and_camera_freeze_detection():
    settings = get_settings()
    settings.face_absent_threshold_sec = 1.0
    settings.camera_freeze_threshold_sec = 2.0
    update_settings(settings)

    with TestClient(app) as client:
        cand = client.post(
            "/api/candidates/register",
            json={"name": "AI Tester", "email": "ai@example.com"},
        ).json()
        exam = client.post(
            "/api/exams/start",
            json={"candidate_id": cand["id"], "consent_webcam": True, "consent_snapshot": False},
        ).json()
        exam_id = exam["id"]

        blank = np.zeros((240, 320, 3), dtype=np.uint8)
        b64 = _encode_bgr_to_base64(blank)

        r1 = client.post(
            "/api/proctoring/frame",
            json={"examination_id": exam_id, "image_base64": b64},
        ).json()
        assert r1["face_status"] == "Face Absent"

        time.sleep(1.1)
        r2 = client.post(
            "/api/proctoring/frame",
            json={"examination_id": exam_id, "image_base64": b64},
        ).json()
        ev_types = [e["event_type"] for e in r2["events_recorded"]]
        assert "face_absent_extended" in ev_types
        assert r2["risk_score"] >= 10

        time.sleep(1.1)
        r3 = client.post(
            "/api/proctoring/frame",
            json={"examination_id": exam_id, "image_base64": b64},
        ).json()
        ev_types_3 = [e["event_type"] for e in r3["events_recorded"]]
        assert "camera_frozen" in ev_types_3
        assert r3["camera_frozen"] is True


def test_exam_submission_pdf_report_review_and_deletion():
    with TestClient(app) as client:
        cand = client.post(
            "/api/candidates/register",
            json={"name": "Report User", "email": "report@example.com"},
        ).json()
        exam = client.post(
            "/api/exams/start",
            json={"candidate_id": cand["id"], "consent_webcam": True, "consent_snapshot": False},
        ).json()
        exam_id = exam["id"]

        # Save partial progress
        prog = client.put(
            f"/api/exams/{exam_id}/progress",
            json={"answers": {"1": "B", "2": "C"}, "marked_for_review": [3]},
        )
        assert prog.status_code == 200
        assert prog.json()["attempted_count"] == 2

        # Submit exam
        sub = client.post(
            f"/api/exams/{exam_id}/submit",
            json={"answers": {"1": "B", "2": "C"}, "marked_for_review": [3], "auto_submitted": False, "duration_seconds": 120},
        )
        assert sub.status_code == 200
        summary = sub.json()
        assert summary["examination"]["correct_count"] == 2
        assert summary["examination"]["status"] == "submitted"

        # Download PDF report
        pdf_res = client.get(f"/api/reports/{exam_id}/pdf")
        assert pdf_res.status_code == 200
        assert pdf_res.headers["content-type"] == "application/pdf"
        assert pdf_res.content[:4] == b"%PDF"

        # Human review update
        rev_res = client.patch(
            f"/api/admin/examinations/{exam_id}/review",
            json={"human_review_status": "Cleared", "human_review_notes": "Verified clean session."},
        )
        assert rev_res.status_code == 200
        assert rev_res.json()["human_review_status"] == "Cleared"

        # Delete examination data (privacy safeguard)
        del_res = client.delete(f"/api/admin/examinations/{exam_id}")
        assert del_res.status_code == 200
        assert del_res.json()["deleted"] is True

        # Verify gone
        detail_res = client.get(f"/api/admin/examinations/{exam_id}")
        assert detail_res.status_code == 404


def test_websocket_admin_live_stream():
    with TestClient(app) as client:
        cand = client.post(
            "/api/candidates/register",
            json={"name": "WS Candidate", "email": "ws@example.com"},
        ).json()

        with client.websocket_connect("/ws/admin") as ws:
            init_msg = ws.receive_json()
            assert init_msg["type"] == "initial_state"

            exam = client.post(
                "/api/exams/start",
                json={"candidate_id": cand["id"], "consent_webcam": True, "consent_snapshot": False},
            ).json()

            msg = ws.receive_json()
            assert msg["type"] == "exam_update"
            assert msg["examination"]["id"] == exam["id"]
