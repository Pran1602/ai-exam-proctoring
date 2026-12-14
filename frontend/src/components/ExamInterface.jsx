import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Maximize2,
  Minimize2,
  Send,
  Shield,
  Video,
} from 'lucide-react';
import { api } from '../api';

function formatTimer(seconds) {
  const mins = Math.floor(Math.max(0, seconds) / 60);
  const secs = Math.max(0, seconds) % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function ExamInterface({ candidate, exam, onSubmitted }) {
  const [questions, setQuestions] = useState([]);
  const [loadingQuestions, setLoadingQuestions] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [markedIds, setMarkedIds] = useState([]);
  const [remainingSec, setRemainingSec] = useState(30 * 60);
  const [totalDurationSec, setTotalDurationSec] = useState(30 * 60);

  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Live proctoring telemetry state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [telemetry, setTelemetry] = useState({
    faceStatus: 'Initializing...',
    headOrientation: 'Center',
    gazeDirection: 'Looking Toward Screen (Approximate)',
    riskScore: exam.risk_score || 0,
    riskLevel: exam.risk_level || 'Low',
  });
  const [alertBanner, setAlertBanner] = useState(null);
  const [miniPreviewCollapsed, setMiniPreviewCollapsed] = useState(false);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const submittedRef = useRef(false);
  const answersRef = useRef(answers);
  const markedRef = useRef(markedIds);
  const remainingRef = useRef(remainingSec);

  answersRef.current = answers;
  markedRef.current = markedIds;
  remainingRef.current = remainingSec;

  const showAlert = useCallback((message, severity = 'warning') => {
    setAlertBanner({ message, severity, ts: Date.now() });
  }, []);

  useEffect(() => {
    if (!alertBanner) return undefined;
    const t = setTimeout(() => setAlertBanner(null), 5000);
    return () => clearTimeout(t);
  }, [alertBanner]);

  // Load questions and configurable duration
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [qs, settings] = await Promise.all([
          api.getQuestions(),
          api.getSettings().catch(() => ({ exam_duration_minutes: 30 })),
        ]);
        if (!active) return;
        setQuestions(qs);
        const durSec = (settings.exam_duration_minutes || 30) * 60;
        setRemainingSec(durSec);
        setTotalDurationSec(durSec);
      } catch (err) {
        showAlert(`Failed to load questions: ${err.message}`, 'danger');
      } finally {
        if (active) setLoadingQuestions(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [showAlert]);

  const performSubmit = useCallback(
    async (autoSubmitted = false) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }

      try {
        const elapsed = Math.max(1, totalDurationSec - remainingRef.current);
        const summary = await api.submitExam(exam.id, {
          answers: answersRef.current,
          marked_for_review: markedRef.current,
          auto_submitted: autoSubmitted,
          duration_seconds: elapsed,
        });
        onSubmitted(summary);
      } catch (err) {
        submittedRef.current = false;
        setSubmitting(false);
        showAlert(`Submission error: ${err.message}`, 'danger');
      }
    },
    [exam.id, onSubmitted, showAlert, totalDurationSec]
  );

  // Countdown timer + auto-submit
  useEffect(() => {
    if (loadingQuestions) return undefined;
    const interval = setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          performSubmit(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [loadingQuestions, performSubmit]);

  // Start webcam monitoring stream
  useEffect(() => {
    let mounted = true;

    const startWebcam = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false,
        });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
        setCameraError('');

        const track = stream.getVideoTracks()[0];
        if (track) {
          track.onended = () => {
            if (submittedRef.current) return;
            setCameraActive(false);
            setCameraError('Webcam disconnected during examination.');
            showAlert('Webcam disconnected! Please reconnect your camera.', 'danger');
            api
              .reportCameraStatus({
                examination_id: exam.id,
                status: 'disconnected',
                reason: 'Video MediaStreamTrack ended unexpectedly.',
              })
              .catch(() => {});
          };
        }
      } catch (err) {
        if (!mounted) return;
        setCameraActive(false);
        setCameraError(`Webcam unavailable: ${err.message}`);
        showAlert('Webcam unavailable! Monitoring alert logged.', 'danger');
        api
          .reportCameraStatus({
            examination_id: exam.id,
            status: 'unavailable',
            reason: err.message,
          })
          .catch(() => {});
      }
    };

    startWebcam();

    const handleDeviceChange = () => {
      if (submittedRef.current) return;
      const track = streamRef.current?.getVideoTracks()?.[0];
      if (!track || track.readyState !== 'live') {
        setCameraActive(false);
        api
          .reportCameraStatus({
            examination_id: exam.id,
            status: 'disconnected',
            reason: 'Camera device change detected with no live video track.',
          })
          .catch(() => {});
      }
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      mounted = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [exam.id, showAlert]);

  // Stream webcam frames periodically to FastAPI + MediaPipe backend
  useEffect(() => {
    if (!cameraActive) return undefined;

    const sendFrame = async () => {
      if (submittedRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      canvas.width = 480;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageBase64 = canvas.toDataURL('image/jpeg', 0.65);

      try {
        const res = await api.analyzeFrame({
          examination_id: exam.id,
          image_base64: imageBase64,
          include_preview: true,
        });
        if (res.valid_frame) {
          setTelemetry({
            faceStatus: res.face_status,
            headOrientation: res.head_orientation,
            gazeDirection: res.gaze_direction,
            riskScore: res.risk_score,
            riskLevel: res.risk_level,
          });
          if (res.events_recorded && res.events_recorded.length > 0) {
            const top = res.events_recorded.find((e) => e.severity !== 'info');
            if (top) {
              showAlert(
                top.description,
                top.severity === 'high' ? 'danger' : 'warning'
              );
            }
          }
        }
      } catch {
        // Silent retry on transient network tick
      }
    };

    const interval = setInterval(sendFrame, 1800);
    return () => clearInterval(interval);
  }, [cameraActive, exam.id, showAlert]);

  // Browser Activity Monitoring (strictly browser-observable DOM/Window events)
  useEffect(() => {
    const logBrowserEvent = (eventType, description, severity) => {
      if (submittedRef.current) return;
      if (severity !== 'info') {
        showAlert(description, severity === 'medium' ? 'warning' : 'info');
      }
      api
        .reportBrowserEvent({
          examination_id: exam.id,
          event_type: eventType,
          description,
          severity,
        })
        .then((res) => {
          if (res && typeof res.risk_score === 'number') {
            setTelemetry((prev) => ({
              ...prev,
              riskScore: res.risk_score,
              riskLevel: res.risk_level,
            }));
          }
        })
        .catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        logBrowserEvent(
          'tab_switch',
          'Tab visibility changed to hidden (candidate switched tab or minimized browser).',
          'medium'
        );
      }
    };

    const onWindowBlur = () => {
      logBrowserEvent('window_blur', 'Browser examination window lost focus.', 'low');
    };

    const onWindowFocus = () => {
      logBrowserEvent('window_focus', 'Browser examination window regained focus.', 'info');
    };

    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        logBrowserEvent('fullscreen_exit', 'Candidate exited full-screen examination mode.', 'medium');
      }
    };

    const onCopy = (e) => {
      e.preventDefault();
      logBrowserEvent('copy_attempt', 'Copy action detected and blocked in examination window.', 'medium');
    };

    const onPaste = (e) => {
      e.preventDefault();
      logBrowserEvent('paste_attempt', 'Paste action detected and blocked in examination window.', 'medium');
    };

    const onContextMenu = (e) => {
      e.preventDefault();
      logBrowserEvent('right_click', 'Right-click context menu attempt detected.', 'low');
    };

    const onKeyDown = (e) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const isRestricted =
        e.key === 'F12' ||
        (mod && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        (mod && ['c', 'v', 'x', 'u', 'p', 's'].includes(key));

      if (isRestricted) {
        e.preventDefault();
        const combo = `${mod ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.key.toUpperCase()}`;
        logBrowserEvent(
          'restricted_shortcut',
          `Restricted keyboard shortcut detected (${combo}).`,
          'medium'
        );
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exam.id, showAlert]);

  const saveProgressDebounced = useCallback(
    (nextAnswers, nextMarked) => {
      api
        .saveProgress(exam.id, {
          answers: nextAnswers,
          marked_for_review: nextMarked,
        })
        .catch(() => {});
    },
    [exam.id]
  );

  const currentQuestion = questions[currentIndex];

  const handleSelectOption = (optionKey) => {
    if (!currentQuestion) return;
    const next = { ...answers, [String(currentQuestion.id)]: optionKey };
    setAnswers(next);
    saveProgressDebounced(next, markedIds);
  };

  const handleClearOption = () => {
    if (!currentQuestion) return;
    const next = { ...answers };
    delete next[String(currentQuestion.id)];
    setAnswers(next);
    saveProgressDebounced(next, markedIds);
  };

  const handleToggleMark = () => {
    if (!currentQuestion) return;
    const qid = currentQuestion.id;
    const next = markedIds.includes(qid)
      ? markedIds.filter((id) => id !== qid)
      : [...markedIds, qid];
    setMarkedIds(next);
    saveProgressDebounced(answers, next);
  };

  const stats = useMemo(() => {
    const answeredCount = questions.filter((q) => answers[String(q.id)]).length;
    const markedCount = markedIds.length;
    const unansweredCount = Math.max(0, questions.length - answeredCount);
    return { answeredCount, markedCount, unansweredCount };
  }, [questions, answers, markedIds]);

  const requestFullscreen = () => {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  if (loadingQuestions) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
          <p className="mt-3 text-sm font-medium text-slate-600">Loading 30 assessment questions...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-100 select-none">
      {/* Top Examination Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 sm:text-base">
                Technical & Aptitude Assessment
              </h1>
              <p className="text-xs text-slate-500">
                {candidate.name} • Exam #{exam.id}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Monitoring Status Indicator */}
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${
                cameraActive
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  cameraActive ? 'animate-pulse bg-emerald-500' : 'bg-rose-500'
                }`}
              />
              {cameraActive ? 'AI Monitoring Active (With Consent)' : 'Camera Attention Needed'}
            </div>

            {/* Countdown Timer */}
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold ${
                remainingSec <= 60
                  ? 'animate-pulse border-rose-300 bg-rose-50 text-rose-700'
                  : remainingSec <= 300
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-900'
              }`}
            >
              <Clock className="h-4 w-4" />
              {formatTimer(remainingSec)}
            </div>

            <button
              type="button"
              onClick={requestFullscreen}
              title="Enter Fullscreen"
              className="hidden rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 sm:inline-flex"
            >
              <Maximize2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Send className="h-4 w-4" />
              Submit Exam
            </button>
          </div>
        </div>
      </header>

      {/* Alert Toast Banner */}
      {alertBanner && (
        <div className="mx-auto mt-3 w-full max-w-7xl px-4 sm:px-6">
          <div
            className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-sm ${
              alertBanner.severity === 'danger'
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : alertBanner.severity === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : 'border-indigo-200 bg-indigo-50 text-indigo-800'
            }`}
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{alertBanner.message}</span>
          </div>
        </div>
      )}

      {/* Main Content Layout: Left Navigation + Center Question */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Left Question Navigation Panel */}
        <aside className="lg:col-span-4 xl:col-span-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900">Question Palette</h2>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-lg bg-emerald-50 p-2 text-emerald-800">
                <div className="text-base font-bold">{stats.answeredCount}</div>
                <div>Answered</div>
              </div>
              <div className="rounded-lg bg-slate-100 p-2 text-slate-700">
                <div className="text-base font-bold">{stats.unansweredCount}</div>
                <div>Unanswered</div>
              </div>
              <div className="rounded-lg bg-amber-50 p-2 text-amber-800">
                <div className="text-base font-bold">{stats.markedCount}</div>
                <div>Marked</div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-2">
              {questions.map((q, idx) => {
                const isAnswered = Boolean(answers[String(q.id)]);
                const isMarked = markedIds.includes(q.id);
                const isCurrent = idx === currentIndex;

                let btnClass = 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
                if (isMarked && isAnswered) {
                  btnClass = 'bg-indigo-600 text-white border-indigo-600';
                } else if (isMarked) {
                  btnClass = 'bg-amber-100 text-amber-900 border-amber-300';
                } else if (isAnswered) {
                  btnClass = 'bg-emerald-600 text-white border-emerald-600';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    className={`relative flex h-9 items-center justify-center rounded-lg border text-xs font-semibold transition ${btnClass} ${
                      isCurrent ? 'ring-2 ring-indigo-500 ring-offset-2' : ''
                    }`}
                  >
                    {idx + 1}
                    {isMarked && (
                      <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-white bg-amber-500" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-emerald-600" /> Answered
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-amber-100 ring-1 ring-amber-300" /> Marked for Review
              </div>
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded bg-slate-100 ring-1 ring-slate-300" /> Unanswered
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
              <strong>Transparency Notice:</strong> Only browser tab/focus, fullscreen, clipboard, and webcam events are monitored. External desktop apps are not inspected.
            </div>
          </div>
        </aside>

        {/* Center Question Card */}
        <section className="lg:col-span-8 xl:col-span-9">
          {currentQuestion && (
            <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-bold text-white">
                      Question {currentIndex + 1} of {questions.length}
                    </span>
                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                      {currentQuestion.category}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleMark}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      markedIds.includes(currentQuestion.id)
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    {markedIds.includes(currentQuestion.id) ? 'Marked for Review' : 'Mark for Review'}
                  </button>
                </div>

                <h2 className="mt-6 text-lg font-medium leading-relaxed text-slate-900">
                  {currentQuestion.question}
                </h2>

                <div className="mt-6 space-y-3">
                  {[
                    { key: 'A', text: currentQuestion.option_a },
                    { key: 'B', text: currentQuestion.option_b },
                    { key: 'C', text: currentQuestion.option_c },
                    { key: 'D', text: currentQuestion.option_d },
                  ].map((opt) => {
                    const selected = answers[String(currentQuestion.id)] === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleSelectOption(opt.key)}
                        className={`flex w-full items-center gap-4 rounded-xl border p-4 text-left transition ${
                          selected
                            ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                            : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${
                            selected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {opt.key}
                        </span>
                        <span className="text-sm font-medium text-slate-800">{opt.text}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
                <button
                  type="button"
                  onClick={handleClearOption}
                  disabled={!answers[String(currentQuestion.id)]}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  Clear Selection
                </button>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Previous
                  </button>

                  {currentIndex < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowSubmitModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Finish & Submit
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Floating Webcam Monitoring Panel */}
      <div className="fixed bottom-4 right-4 z-40 w-64 overflow-hidden rounded-xl border border-slate-300 bg-white shadow-xl">
        <div className="flex items-center justify-between bg-slate-900 px-3 py-2 text-white">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {cameraActive ? (
              <Video className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <CameraOff className="h-3.5 w-3.5 text-rose-400" />
            )}
            <span>Proctor Preview</span>
          </div>
          <button
            type="button"
            onClick={() => setMiniPreviewCollapsed((v) => !v)}
            className="text-slate-300 hover:text-white"
            title={miniPreviewCollapsed ? 'Expand' : 'Minimize'}
          >
            {miniPreviewCollapsed ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className={miniPreviewCollapsed ? 'hidden' : 'block'}>
          <div className="relative aspect-video bg-slate-950">
            <video
              ref={videoRef}
              muted
              playsInline
              className={`h-full w-full -scale-x-100 object-cover ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="flex h-full flex-col items-center justify-center p-2 text-center text-[11px] text-rose-300">
                <Camera className="mb-1 h-5 w-5" />
                {cameraError || 'Camera inactive'}
              </div>
            )}
            <canvas ref={canvasRef} className="hidden" />
          </div>

          <div className="space-y-1 p-2.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Face:</span>
              <span
                className={`font-semibold ${
                  telemetry.faceStatus === 'Face Detected'
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                {telemetry.faceStatus}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Head:</span>
              <span className="font-medium text-slate-800">{telemetry.headOrientation}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Gaze:</span>
              <span className="truncate pl-2 font-medium text-slate-700" title={telemetry.gazeDirection}>
                {telemetry.gazeDirection.replace(' (Approximate)', '')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Submission Confirmation Modal */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900">Submit Examination?</h3>
            <p className="mt-1 text-sm text-slate-600">
              Please review your question summary before finalizing your submission.
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-lg bg-emerald-50 p-3 text-emerald-800">
                <div className="text-lg font-bold">{stats.answeredCount}</div>
                <div>Answered</div>
              </div>
              <div className="rounded-lg bg-slate-100 p-3 text-slate-700">
                <div className="text-lg font-bold">{stats.unansweredCount}</div>
                <div>Unanswered</div>
              </div>
              <div className="rounded-lg bg-amber-50 p-3 text-amber-800">
                <div className="text-lg font-bold">{stats.markedCount}</div>
                <div>Marked</div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                disabled={submitting}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Continue Exam
              </button>
              <button
                type="button"
                onClick={() => performSubmit(false)}
                disabled={submitting}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Confirm Submit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
