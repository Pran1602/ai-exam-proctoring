# ProctorGuard AI — Online Examination & AI Proctoring Platform

An educational, full-stack online examination and AI-assisted proctoring platform modeled after modern technical recruitment assessment tools. Built with **React + Tailwind CSS**, **FastAPI + SQLite**, and **OpenCV + MediaPipe + NumPy**.

---

## Project Architecture

```text
ai-exam-proctoring/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py              # FastAPI REST & WebSocket endpoints, lifecycle, CORS
│   │   ├── config.py            # Live-configurable thresholds & risk weights
│   │   ├── database.py          # SQLite + SQLAlchemy engine & session setup
│   │   ├── models.py            # Candidates, Examinations, Questions, ProctoringEvents, Reports
│   │   ├── schemas.py           # Pydantic v2 request/response models
│   │   ├── seed_questions.py    # 30 MCQs (Aptitude, Logical Reasoning, Programming, CS)
│   │   ├── ai_proctoring.py     # MediaPipe FaceDetector & FaceLandmarker + OpenCV analysis
│   │   ├── scoring.py           # Configurable suspicious activity risk scoring engine
│   │   ├── pdf_report.py        # ReportLab PDF examination & proctoring report generator
│   │   └── ws_manager.py        # WebSocket manager for real-time Admin dashboard updates
│   ├── storage/
│   │   ├── models/              # MediaPipe TFLite / Task models
│   │   ├── reports/             # Generated PDF reports
│   │   └── snapshots/           # Consented multi-face event snapshots only
│   ├── tests/
│   │   └── test_proctoring_system.py
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js           # Vite dev server with /api & /ws proxy to FastAPI
│   ├── tailwind.config.js
│   └── src/
│       ├── api.js
│       ├── App.jsx
│       ├── index.css
│       └── components/
│           ├── CandidateRegistration.jsx
│           ├── ExamInterface.jsx
│           ├── ExamCompletion.jsx
│           └── AdminDashboard.jsx
└── README.md
```

---

## Key Features Implemented

### 1. Candidate Registration & System Readiness
- Candidate registration/login via Name & Email.
- Browser MediaDevices API webcam permission request & live mirrored preview.
- Live AI face-detection verification before the exam can start.
- Explicit webcam monitoring consent (required) and optional multiple-face event snapshot consent.
- System readiness checklist gating the **Start Proctored Examination** button.

### 2. Online Examination Interface
- 30 sample MCQs spanning **Aptitude**, **Logical Reasoning**, **Programming**, and **Computer Science**.
- Left-side Question Navigation Palette displaying **Answered**, **Unanswered**, and **Marked for Review** states.
- Next / Previous navigation, Clear Selection, Mark for Review, countdown timer, automatic submission on timeout, and manual submission confirmation modal.
- Compact floating webcam preview panel showing real-time face status, head orientation, and approximate gaze.

### 3. AI-Based Webcam Monitoring (`backend/app/ai_proctoring.py`)
- **Face Detection** (`MediaPipe FaceDetector`): Detects single face, face absence, absence duration, extended absence alerts, and multiple faces.
- **Head Movement Estimation** (`MediaPipe FaceLandmarker` + `cv2.solvePnP`): Estimates 3D yaw & pitch (`Center`, `Head Turned Left`, `Head Turned Right`, `Looking Upward`, `Looking Downward`) and detects unusual repeated shifts over a sliding window without classifying normal movement as cheating.
- **Approximate Eye Gaze Estimation** (`MediaPipe FaceLandmarker` iris landmarks): Estimates approximate gaze direction (`Looking Toward Screen`, `Looking Left/Right/Upward/Downward (Approximate)`). Clearly marked as approximate.
- **Multiple Person Detection**: Warns immediately and saves a snapshot **only if** the candidate granted optional snapshot consent.
- **Camera Monitoring**: Detects frozen camera feeds (pixel-difference analysis) and webcam disconnection/unavailability events.

### 4. Browser Activity Monitoring
Listens strictly to browser-observable DOM/Window events:
- `document.visibilityState` (`tab_switch`)
- `window.blur` / `window.focus`
- `fullscreenchange` (`fullscreen_exit`)
- `copy` / `paste` / `contextmenu`
- Restricted keyboard shortcuts (`F12`, `Ctrl+Shift+I/J/C`, `Ctrl+C/V/X/U/P/S`)
- Clearly informs candidates and proctors that desktop/OS applications outside the browser are **not** monitored.

### 5. Configurable Suspicious Activity Scoring & Admin Dashboard
- Configurable weights & thresholds (`0–20: Low`, `21–50: Medium`, `51–100: High`).
- Real-time WebSocket updates (`/ws/admin`) streaming telemetry, authorized webcam preview frames, event timelines, category/severity charts, and human review controls.
- Downloadable PDF Examination & Proctoring Report via ReportLab (`/api/reports/{exam_id}/pdf`).
- Full data deletion endpoints (`DELETE /api/admin/examinations/{id}`, `DELETE /api/admin/candidates/{id}`) for privacy compliance.

---

## Ethical & Privacy Safeguards

- **Explicit Consent**: Monitoring cannot start without explicit candidate consent.
- **Transparent Indicators**: Candidates always see when AI monitoring is active.
- **No Facial Recognition**: Does not extract or match biometric identity embeddings.
- **No Emotion or Dishonesty Inference**: Does not infer mood, stress, or intent.
- **Human-in-the-Loop**: Risk scores are non-definitive indicators for human review, never automated rejection.
- **Data Deletion**: Candidates and admins can permanently delete examination and monitoring records.

---

## Local Installation & Running

### 1. Backend Setup (FastAPI + Python)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

> Note: On first startup, `ai_proctoring.py` ensures MediaPipe's `blaze_face_short_range.tflite` and `face_landmarker.task` models exist in `backend/storage/models/`.

### 2. Frontend Setup (React + Vite + Tailwind CSS)

Open a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Visit **http://localhost:5173** in Chrome or Edge.
- Use the **Candidate Portal** tab to register, verify your webcam, grant consent, and take the exam.
- Open **Admin / Proctor Dashboard** (in the same window or a second browser tab side-by-side) to watch real-time WebSocket telemetry, risk scores, charts, event filters, and download PDF reports.

### 3. Running Automated Tests

```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```
