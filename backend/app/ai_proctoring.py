"""AI-Based Webcam Monitoring Engine using OpenCV, MediaPipe Face Detection & Face Mesh, and NumPy.

Ethical & Privacy Safeguards:
- Processes frames locally; does NOT perform facial recognition or identity matching.
- Does NOT infer emotions or dishonesty from facial expressions.
- Eye gaze estimation is approximate and must never be treated as definitive proof.
- Event snapshots are saved ONLY when the candidate explicitly grants snapshot consent.
"""

from __future__ import annotations

import base64
import threading
import time
import urllib.request
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Deque, Dict, List, Optional, Tuple

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision as mp_vision

from .config import MODELS_DIR, SNAPSHOTS_DIR, get_settings

MODEL_URLS = {
    "blaze_face_short_range.tflite": (
        "https://storage.googleapis.com/mediapipe-models/face_detector/"
        "blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
    ),
    "face_landmarker.task": (
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/"
        "face_landmarker/float16/1/face_landmarker.task"
    ),
}

# Canonical 3D face model points (in mm) for solvePnP head-pose estimation
_MODEL_POINTS_3D = np.array(
    [
        (0.0, 0.0, 0.0),          # Nose tip (landmark 1)
        (0.0, -330.0, -65.0),     # Chin (landmark 152)
        (-225.0, 170.0, -135.0),  # Left eye outer corner (landmark 33)
        (225.0, 170.0, -135.0),   # Right eye outer corner (landmark 263)
        (-150.0, -150.0, -125.0), # Left mouth corner (landmark 61)
        (150.0, -150.0, -125.0),  # Right mouth corner (landmark 291)
    ],
    dtype=np.float64,
)
_POSE_LANDMARK_IDS = (1, 152, 33, 263, 61, 291)


def ensure_models() -> Tuple[Optional[Path], Optional[Path]]:
    """Ensure MediaPipe TFLite / Task model files exist locally."""
    detector_path = MODELS_DIR / "blaze_face_short_range.tflite"
    landmarker_path = MODELS_DIR / "face_landmarker.task"

    for name, url in MODEL_URLS.items():
        dest = MODELS_DIR / name
        if not dest.exists():
            try:
                urllib.request.urlretrieve(url, dest)
            except Exception:
                pass

    return (
        detector_path if detector_path.exists() else None,
        landmarker_path if landmarker_path.exists() else None,
    )


def decode_base64_frame(image_base64: str) -> Optional[np.ndarray]:
    """Decode a base64 JPEG/PNG data URI or raw base64 string into a BGR OpenCV image."""
    if not image_base64:
        return None
    try:
        payload = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64
        raw_bytes = base64.b64decode(payload)
        np_arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
        return frame
    except Exception:
        return None


@dataclass
class SessionProctorState:
    last_frame_gray: Optional[np.ndarray] = None
    freeze_start_ts: Optional[float] = None
    freeze_alert_sent: bool = False

    face_absent_start_ts: Optional[float] = None
    face_absent_alert_sent: bool = False
    last_absent_accounted_ts: Optional[float] = None

    last_head_orientation: str = "Center"
    head_shift_timestamps: Deque[float] = field(default_factory=deque)
    last_repeated_head_alert_ts: float = 0.0
    last_head_event_ts: float = 0.0

    last_gaze: str = "Looking Toward Screen (Approximate)"
    last_gaze_event_ts: float = 0.0

    last_multi_face_alert_ts: float = 0.0


class AIProctorEngine:
    """Thread-safe MediaPipe + OpenCV proctoring analyzer."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[int, SessionProctorState] = {}

        detector_path, landmarker_path = ensure_models()
        self._face_detector = None
        self._face_landmarker = None
        self._haar_cascade = None

        if detector_path is not None:
            fd_options = mp_vision.FaceDetectorOptions(
                base_options=mp_python.BaseOptions(model_asset_path=str(detector_path)),
                min_detection_confidence=0.5,
            )
            self._face_detector = mp_vision.FaceDetector.create_from_options(fd_options)

        if landmarker_path is not None:
            fl_options = mp_vision.FaceLandmarkerOptions(
                base_options=mp_python.BaseOptions(model_asset_path=str(landmarker_path)),
                num_faces=4,
                min_face_detection_confidence=0.5,
                min_face_presence_confidence=0.5,
                min_tracking_confidence=0.5,
                output_facial_transformation_matrixes=True,
            )
            self._face_landmarker = mp_vision.FaceLandmarker.create_from_options(fl_options)

        # Fallback Haar cascade if model download failed in an offline environment
        cascade_file = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
        if cascade_file.exists():
            self._haar_cascade = cv2.CascadeClassifier(str(cascade_file))

    def _get_state(self, exam_id: int) -> SessionProctorState:
        if exam_id not in self._sessions:
            self._sessions[exam_id] = SessionProctorState()
        return self._sessions[exam_id]

    def reset_session(self, exam_id: int) -> None:
        with self._lock:
            self._sessions.pop(exam_id, None)

    def _detect_faces_and_landmarks(
        self, frame_bgr: np.ndarray
    ) -> Tuple[int, List, Optional[np.ndarray]]:
        """Run MediaPipe FaceDetector and FaceLandmarker on a BGR frame."""
        frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame_rgb)

        detector_count = 0
        if self._face_detector is not None:
            det_res = self._face_detector.detect(mp_image)
            detector_count = len(det_res.detections)
        elif self._haar_cascade is not None:
            gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
            faces = self._haar_cascade.detectMultiScale(gray, 1.15, 5, minSize=(40, 40))
            detector_count = len(faces)

        landmarks_list = []
        transform_matrix = None
        if self._face_landmarker is not None:
            lm_res = self._face_landmarker.detect(mp_image)
            landmarks_list = lm_res.face_landmarks or []
            if lm_res.facial_transformation_matrixes:
                transform_matrix = lm_res.facial_transformation_matrixes[0]

        face_count = max(detector_count, len(landmarks_list))
        return face_count, landmarks_list, transform_matrix

    @staticmethod
    def _estimate_head_orientation(
        landmarks, img_w: int, img_h: int
    ) -> Tuple[str, float, float]:
        """Estimate yaw and pitch using solvePnP over 6 Face Mesh landmarks."""
        settings = get_settings()
        try:
            image_points = np.array(
                [
                    (landmarks[idx].x * img_w, landmarks[idx].y * img_h)
                    for idx in _POSE_LANDMARK_IDS
                ],
                dtype=np.float64,
            )
            focal_length = float(img_w)
            center = (img_w / 2.0, img_h / 2.0)
            camera_matrix = np.array(
                [
                    [focal_length, 0.0, center[0]],
                    [0.0, focal_length, center[1]],
                    [0.0, 0.0, 1.0],
                ],
                dtype=np.float64,
            )
            dist_coeffs = np.zeros((4, 1), dtype=np.float64)
            ok, rot_vec, _ = cv2.solvePnP(
                _MODEL_POINTS_3D,
                image_points,
                camera_matrix,
                dist_coeffs,
                flags=cv2.SOLVEPNP_ITERATIVE,
            )
            if not ok:
                return "Center", 0.0, 0.0

            rot_mat, _ = cv2.Rodrigues(rot_vec)
            angles, _, _, _, _, _ = cv2.RQDecomp3x3(rot_mat)
            pitch = float(angles[0])
            yaw = float(angles[1])

            # Normalize angles around 0
            if pitch > 90:
                pitch -= 180
            elif pitch < -90:
                pitch += 180

            if yaw < -settings.head_yaw_threshold_deg:
                return "Head Turned Left", yaw, pitch
            if yaw > settings.head_yaw_threshold_deg:
                return "Head Turned Right", yaw, pitch
            if pitch > settings.head_pitch_up_threshold_deg:
                return "Looking Upward", yaw, pitch
            if pitch < -settings.head_pitch_down_threshold_deg:
                return "Looking Downward", yaw, pitch
            return "Center", yaw, pitch
        except Exception:
            return "Center", 0.0, 0.0

    @staticmethod
    def _estimate_eye_gaze(landmarks, head_orientation: str) -> str:
        """Approximate eye gaze direction using iris & eye corner landmarks.

        Always labeled as approximate; never treated as definitive evidence.
        """
        try:
            if len(landmarks) < 478:
                # Fallback if iris landmarks aren't present
                if "Left" in head_orientation:
                    return "Looking Left (Approximate)"
                if "Right" in head_orientation:
                    return "Looking Right (Approximate)"
                if "Upward" in head_orientation:
                    return "Looking Upward (Approximate)"
                if "Downward" in head_orientation:
                    return "Looking Downward (Approximate)"
                return "Looking Toward Screen (Approximate)"

            # Right eye (from image perspective): corners 33 (outer), 133 (inner), iris center 468
            # Top/bottom lid: 159 (top), 145 (bottom)
            rx_outer = landmarks[33].x
            rx_inner = landmarks[133].x
            r_iris_x = landmarks[468].x
            r_top_y = landmarks[159].y
            r_bot_y = landmarks[145].y
            r_iris_y = landmarks[468].y

            # Left eye (from image perspective): inner 362, outer 263, iris center 473
            lx_inner = landmarks[362].x
            lx_outer = landmarks[263].x
            l_iris_x = landmarks[473].x
            l_top_y = landmarks[386].y
            l_bot_y = landmarks[374].y
            l_iris_y = landmarks[473].y

            r_w = max(abs(rx_inner - rx_outer), 1e-5)
            l_w = max(abs(lx_outer - lx_inner), 1e-5)
            r_h = max(abs(r_bot_y - r_top_y), 1e-5)
            l_h = max(abs(l_bot_y - l_top_y), 1e-5)

            horiz_ratio = (
                ((r_iris_x - min(rx_outer, rx_inner)) / r_w)
                + ((l_iris_x - min(lx_inner, lx_outer)) / l_w)
            ) / 2.0

            vert_ratio = (
                ((r_iris_y - min(r_top_y, r_bot_y)) / r_h)
                + ((l_iris_y - min(l_top_y, l_bot_y)) / l_h)
            ) / 2.0

            if horiz_ratio < 0.36:
                return "Looking Right (Approximate)"
            if horiz_ratio > 0.64:
                return "Looking Left (Approximate)"
            if vert_ratio < 0.32:
                return "Looking Upward (Approximate)"
            if vert_ratio > 0.72:
                return "Looking Downward (Approximate)"
            return "Looking Toward Screen (Approximate)"
        except Exception:
            return "Looking Toward Screen (Approximate)"

    def check_readiness(self, image_base64: str) -> dict:
        """Check single-frame readiness prior to starting the examination."""
        frame = decode_base64_frame(image_base64)
        if frame is None:
            return {
                "camera_ok": False,
                "face_detected": False,
                "face_count": 0,
                "message": "Unable to decode camera frame.",
            }

        with self._lock:
            face_count, _, _ = self._detect_faces_and_landmarks(frame)

        if face_count == 0:
            return {
                "camera_ok": True,
                "face_detected": False,
                "face_count": 0,
                "message": "No face detected. Please center your face in good lighting.",
            }
        if face_count > 1:
            return {
                "camera_ok": True,
                "face_detected": False,
                "face_count": face_count,
                "message": f"Multiple faces ({face_count}) detected. Only the candidate should be in frame.",
            }
        return {
            "camera_ok": True,
            "face_detected": True,
            "face_count": 1,
            "message": "Face detected clearly. System ready.",
        }

    def analyze_exam_frame(
        self,
        exam_id: int,
        image_base64: str,
        consent_snapshot: bool = False,
    ) -> dict:
        """Analyze an exam webcam frame and emit structured proctoring events."""
        now = time.time()
        settings = get_settings()
        frame = decode_base64_frame(image_base64)
        if frame is None:
            return {
                "valid_frame": False,
                "face_count": 0,
                "face_status": "Invalid Frame",
                "head_orientation": "Unknown",
                "gaze_direction": "Unknown (Approximate)",
                "camera_frozen": False,
                "absence_duration_added": 0.0,
                "events": [],
            }

        img_h, img_w = frame.shape[:2]
        small_gray = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (120, 90))

        events_to_record: List[dict] = []
        absence_duration_added = 0.0
        camera_frozen = False

        with self._lock:
            state = self._get_state(exam_id)

            # 1. Check frozen feed
            if state.last_frame_gray is not None:
                diff = cv2.absdiff(state.last_frame_gray, small_gray)
                mean_diff = float(np.mean(diff))
                if mean_diff < 0.6:
                    if state.freeze_start_ts is None:
                        state.freeze_start_ts = now
                    elif (now - state.freeze_start_ts) >= settings.camera_freeze_threshold_sec:
                        camera_frozen = True
                        if not state.freeze_alert_sent:
                            state.freeze_alert_sent = True
                            events_to_record.append(
                                {
                                    "event_type": "camera_frozen",
                                    "severity": "high",
                                    "description": (
                                        f"Camera feed appears frozen for over "
                                        f"{settings.camera_freeze_threshold_sec:.0f}s."
                                    ),
                                    "source": "webcam_ai",
                                    "observable_note": "Consecutive frames showed near-zero pixel variance.",
                                    "snapshot_path": None,
                                }
                            )
                else:
                    state.freeze_start_ts = None
                    state.freeze_alert_sent = False
            state.last_frame_gray = small_gray

            # 2. Detect faces & landmarks
            face_count, landmarks_list, _ = self._detect_faces_and_landmarks(frame)

            head_orientation = "Center"
            gaze_direction = "Looking Toward Screen (Approximate)"
            yaw, pitch = 0.0, 0.0

            if face_count == 0:
                face_status = "Face Absent"
                head_orientation = "Face Not Visible"
                gaze_direction = "Unavailable (Approximate)"

                if state.face_absent_start_ts is None:
                    state.face_absent_start_ts = now
                    state.last_absent_accounted_ts = now
                    events_to_record.append(
                        {
                            "event_type": "face_absent",
                            "severity": "low",
                            "description": "Candidate face left camera frame.",
                            "source": "webcam_ai",
                            "observable_note": "Zero faces detected in webcam frame.",
                            "snapshot_path": None,
                        }
                    )
                else:
                    absence_duration_added = max(0.0, now - (state.last_absent_accounted_ts or now))
                    state.last_absent_accounted_ts = now
                    absent_elapsed = now - state.face_absent_start_ts
                    if (
                        absent_elapsed >= settings.face_absent_threshold_sec
                        and not state.face_absent_alert_sent
                    ):
                        state.face_absent_alert_sent = True
                        events_to_record.append(
                            {
                                "event_type": "face_absent_extended",
                                "severity": "high",
                                "description": (
                                    f"Face absent for {absent_elapsed:.1f}s "
                                    f"(threshold: {settings.face_absent_threshold_sec:.0f}s)."
                                ),
                                "source": "webcam_ai",
                                "observable_note": "Extended absence from webcam field of view.",
                                "snapshot_path": None,
                            }
                        )
            else:
                # Face is present (1 or more)
                if state.face_absent_start_ts is not None:
                    absence_duration_added = max(0.0, now - (state.last_absent_accounted_ts or now))
                    total_absent = now - state.face_absent_start_ts
                    events_to_record.append(
                        {
                            "event_type": "face_returned",
                            "severity": "info",
                            "description": f"Candidate face returned after {total_absent:.1f}s absence.",
                            "source": "webcam_ai",
                            "observable_note": "Face re-entered camera view.",
                            "snapshot_path": None,
                        }
                    )
                    state.face_absent_start_ts = None
                    state.face_absent_alert_sent = False
                    state.last_absent_accounted_ts = None

                if face_count > 1:
                    face_status = f"Multiple Faces ({face_count})"
                    if (now - state.last_multi_face_alert_ts) >= 8.0:
                        state.last_multi_face_alert_ts = now
                        snap_rel = None
                        if consent_snapshot:
                            snap_name = f"exam_{exam_id}_multiface_{int(now)}.jpg"
                            snap_file = SNAPSHOTS_DIR / snap_name
                            cv2.imwrite(str(snap_file), frame)
                            snap_rel = snap_name
                        events_to_record.append(
                            {
                                "event_type": "multiple_faces_detected",
                                "severity": "high",
                                "description": (
                                    f"Multiple faces detected in frame ({face_count} faces)."
                                    + (" Snapshot captured with consent." if snap_rel else "")
                                ),
                                "source": "webcam_ai",
                                "observable_note": "MediaPipe detected >1 face bounding box in frame.",
                                "snapshot_path": snap_rel,
                            }
                        )
                else:
                    face_status = "Face Detected"

                # 3. Head movement & Eye gaze estimation using primary face landmarks
                if landmarks_list:
                    primary_lm = landmarks_list[0]
                    head_orientation, yaw, pitch = self._estimate_head_orientation(
                        primary_lm, img_w, img_h
                    )
                    gaze_direction = self._estimate_eye_gaze(primary_lm, head_orientation)

                    # Log notable head movements without classifying normal movement as cheating
                    if head_orientation != "Center":
                        if state.last_head_orientation == "Center" and (now - state.last_head_event_ts) >= 4.0:
                            state.last_head_event_ts = now
                            state.head_shift_timestamps.append(now)
                            events_to_record.append(
                                {
                                    "event_type": "head_movement",
                                    "severity": "low",
                                    "description": (
                                        f"Head orientation shifted: {head_orientation} "
                                        f"(yaw {yaw:.1f}°, pitch {pitch:.1f}°). Requires context."
                                    ),
                                    "source": "webcam_ai",
                                    "observable_note": "Estimated via MediaPipe Face Mesh 3D pose landmarks.",
                                    "snapshot_path": None,
                                }
                            )

                        # Prune sliding window for repeated head movements
                        window = settings.head_movement_repeat_window_sec
                        while state.head_shift_timestamps and (now - state.head_shift_timestamps[0]) > window:
                            state.head_shift_timestamps.popleft()

                        if (
                            len(state.head_shift_timestamps) >= settings.head_movement_repeat_count
                            and (now - state.last_repeated_head_alert_ts) >= window
                        ):
                            state.last_repeated_head_alert_ts = now
                            events_to_record.append(
                                {
                                    "event_type": "repeated_head_movement",
                                    "severity": "medium",
                                    "description": (
                                        f"Unusual repeated head movements ({len(state.head_shift_timestamps)} shifts "
                                        f"within {window:.0f}s)."
                                    ),
                                    "source": "webcam_ai",
                                    "observable_note": "Repeated non-center head pose transitions over sliding window.",
                                    "snapshot_path": None,
                                }
                            )
                    state.last_head_orientation = head_orientation

                    # Log approximate gaze shift periodically when looking away
                    if (
                        gaze_direction != "Looking Toward Screen (Approximate)"
                        and gaze_direction != state.last_gaze
                        and (now - state.last_gaze_event_ts) >= 6.0
                    ):
                        state.last_gaze_event_ts = now
                        events_to_record.append(
                            {
                                "event_type": "gaze_away",
                                "severity": "info",
                                "description": f"Approximate eye gaze shift: {gaze_direction}.",
                                "source": "webcam_ai",
                                "observable_note": "Approximate iris-to-eye-corner ratio; non-definitive.",
                                "snapshot_path": None,
                            }
                        )
                    state.last_gaze = gaze_direction

        return {
            "valid_frame": True,
            "face_count": face_count,
            "face_status": face_status,
            "head_orientation": head_orientation,
            "gaze_direction": gaze_direction,
            "yaw_deg": round(yaw, 1),
            "pitch_deg": round(pitch, 1),
            "camera_frozen": camera_frozen,
            "absence_duration_added": round(absence_duration_added, 2),
            "events": events_to_record,
        }


ai_proctor = AIProctorEngine()
