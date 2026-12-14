"""Configurable Suspicious Activity Scoring Engine.

Important ethical safeguard:
The risk score is NOT proof of cheating. It is an indicator summarizing
observable browser and webcam events to assist human reviewers.
"""

from typing import Tuple
from .config import get_settings
from .models import Examination

RISK_DISCLAIMER = (
    "Notice: The risk score and automated alerts are indicators requiring human review, "
    "not proof of academic dishonesty. Eye gaze estimation is approximate, and browser "
    "monitoring only captures browser-observable events."
)


def classify_risk_level(score: int) -> str:
    settings = get_settings()
    if score <= settings.thresholds.low_max:
        return "Low"
    if score <= settings.thresholds.medium_max:
        return "Medium"
    return "High"


def compute_risk_delta_for_event(event_type: str, exam: Examination) -> int:
    """Determine the risk increment for a given event type based on current counts and config."""
    settings = get_settings()
    w = settings.weights

    if event_type == "face_absent_extended":
        return w.face_absent_extended
    if event_type == "multiple_faces_detected":
        return w.multiple_faces
    if event_type == "webcam_disconnected":
        return w.webcam_disconnected
    if event_type == "camera_frozen":
        return w.camera_frozen
    if event_type == "tab_switch":
        if exam.tab_switch_count >= settings.tab_switch_repeat_count:
            return w.repeated_tab_switch
        return 0
    if event_type == "fullscreen_exit":
        if exam.fullscreen_exit_count >= settings.fullscreen_exit_repeat_count:
            return w.repeated_fullscreen_exit
        return 0
    if event_type == "repeated_head_movement":
        return w.repeated_head_movement
    if event_type in ("copy_attempt", "paste_attempt"):
        return w.copy_paste_attempt
    if event_type == "restricted_shortcut":
        return w.restricted_shortcut
    return 0


def apply_risk_update(exam: Examination, delta: int) -> Tuple[int, str]:
    """Update cumulative risk score (clamped 0-100) and risk level on the examination."""
    settings = get_settings()
    max_cap = settings.thresholds.high_max
    new_score = max(0, min(max_cap, exam.risk_score + delta))
    exam.risk_score = new_score
    exam.risk_level = classify_risk_level(new_score)
    if exam.status == "in_progress":
        if exam.risk_level == "High":
            exam.monitoring_status = "Flagged for Human Review"
        elif exam.risk_level == "Medium":
            exam.monitoring_status = "Elevated Activity - Review Recommended"
        else:
            exam.monitoring_status = "Monitoring Active"
    return exam.risk_score, exam.risk_level
