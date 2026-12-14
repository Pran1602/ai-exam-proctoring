"""Configuration and live-tunable thresholds for the proctoring & risk scoring engine."""

from pathlib import Path
from threading import Lock
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent.parent
STORAGE_DIR = BASE_DIR / "storage"
REPORTS_DIR = STORAGE_DIR / "reports"
SNAPSHOTS_DIR = STORAGE_DIR / "snapshots"
MODELS_DIR = STORAGE_DIR / "models"

for _dir in (STORAGE_DIR, REPORTS_DIR, SNAPSHOTS_DIR, MODELS_DIR):
    _dir.mkdir(parents=True, exist_ok=True)

DATABASE_URL = f"sqlite:///{(BASE_DIR / 'proctoring.db').as_posix()}"


class RiskWeights(BaseModel):
    face_absent_extended: int = Field(10, ge=0, le=100)
    multiple_faces: int = Field(25, ge=0, le=100)
    repeated_tab_switch: int = Field(10, ge=0, le=100)
    repeated_fullscreen_exit: int = Field(10, ge=0, le=100)
    repeated_head_movement: int = Field(5, ge=0, le=100)
    webcam_disconnected: int = Field(20, ge=0, le=100)
    camera_frozen: int = Field(15, ge=0, le=100)
    copy_paste_attempt: int = Field(5, ge=0, le=100)
    restricted_shortcut: int = Field(5, ge=0, le=100)


class RiskThresholds(BaseModel):
    low_max: int = Field(20, ge=0, le=100)
    medium_max: int = Field(50, ge=1, le=100)
    high_max: int = Field(100, ge=1, le=200)


class ProctoringSettings(BaseModel):
    face_absent_threshold_sec: float = Field(5.0, ge=1.0, le=60.0)
    camera_freeze_threshold_sec: float = Field(8.0, ge=2.0, le=60.0)
    head_movement_repeat_window_sec: float = Field(30.0, ge=5.0, le=300.0)
    head_movement_repeat_count: int = Field(4, ge=2, le=20)
    tab_switch_repeat_count: int = Field(2, ge=1, le=20)
    fullscreen_exit_repeat_count: int = Field(2, ge=1, le=20)
    head_yaw_threshold_deg: float = Field(18.0, ge=5.0, le=45.0)
    head_pitch_up_threshold_deg: float = Field(15.0, ge=5.0, le=45.0)
    head_pitch_down_threshold_deg: float = Field(15.0, ge=5.0, le=45.0)
    exam_duration_minutes: int = Field(30, ge=1, le=180)
    weights: RiskWeights = Field(default_factory=RiskWeights)
    thresholds: RiskThresholds = Field(default_factory=RiskThresholds)


_settings_lock = Lock()
_current_settings = ProctoringSettings()


def get_settings() -> ProctoringSettings:
    with _settings_lock:
        return _current_settings.model_copy(deep=True)


def update_settings(new_settings: ProctoringSettings) -> ProctoringSettings:
    global _current_settings
    if new_settings.thresholds.low_max >= new_settings.thresholds.medium_max:
        raise ValueError("low_max must be strictly less than medium_max")
    with _settings_lock:
        _current_settings = new_settings.model_copy(deep=True)
        return _current_settings.model_copy(deep=True)
