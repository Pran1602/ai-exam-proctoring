import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  Download,
  Eye,
  Filter,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sliders,
  Trash2,
  User,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../api';

function formatTime(iso) {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour12: false });
}

function getRiskBadgeClass(level) {
  if (level === 'High') return 'bg-rose-100 text-rose-800 border-rose-200';
  if (level === 'Medium') return 'bg-amber-100 text-amber-800 border-amber-200';
  return 'bg-emerald-100 text-emerald-800 border-emerald-200';
}

function getSeverityBadge(sev) {
  switch (sev) {
    case 'high':
      return 'bg-rose-100 text-rose-800';
    case 'medium':
      return 'bg-amber-100 text-amber-800';
    case 'low':
      return 'bg-sky-100 text-sky-800';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export default function AdminDashboard() {
  const [exams, setExams] = useState([]);
  const [selectedExamId, setSelectedExamId] = useState(null);
  const [events, setEvents] = useState([]);
  const [previewFrame, setPreviewFrame] = useState(null);
  const [eventFilter, setEventFilter] = useState('all');
  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(true);

  const [reviewStatus, setReviewStatus] = useState('Pending Review');
  const [reviewNotes, setReviewNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsForm, setSettingsForm] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [snapshotModalUrl, setSnapshotModalUrl] = useState(null);

  const fetchExams = useCallback(async () => {
    try {
      const list = await api.listExams();
      setExams(list);
      setSelectedExamId((prev) => {
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err) {
      console.error('Failed to fetch exams:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchExamDetail = useCallback(async (examId, filter = 'all') => {
    if (!examId) return;
    try {
      const [detail, filteredEvents] = await Promise.all([
        api.getExamDetail(examId),
        api.getExamEvents(examId, filter),
      ]);
      setEvents(filteredEvents);
      setPreviewFrame(detail.preview_frame || null);
      setReviewStatus(detail.examination.human_review_status || 'Pending Review');
      setReviewNotes(detail.examination.human_review_notes || '');
    } catch (err) {
      console.error('Failed to load exam details:', err);
    }
  }, []);

  useEffect(() => {
    fetchExams();
  }, [fetchExams]);

  useEffect(() => {
    if (selectedExamId) {
      fetchExamDetail(selectedExamId, eventFilter);
    } else {
      setEvents([]);
      setPreviewFrame(null);
    }
  }, [selectedExamId, eventFilter, fetchExamDetail]);

  // Real-time WebSocket subscription
  useEffect(() => {
    let ws;
    let reconnectTimer;
    let alive = true;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/admin`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (alive) setWsConnected(true);
      };

      ws.onclose = () => {
        if (!alive) return;
        setWsConnected(false);
        reconnectTimer = setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data);
          if (data.type === 'initial_state' && Array.isArray(data.examinations)) {
            setExams(data.examinations);
            setSelectedExamId((prev) =>
              prev || (data.examinations[0] ? data.examinations[0].id : null)
            );
          } else if (data.type === 'telemetry_update' || data.type === 'exam_update') {
            const updated = data.examination;
            if (!updated) return;
            setExams((prev) => {
              const exists = prev.some((e) => e.id === updated.id);
              const next = exists
                ? prev.map((e) => (e.id === updated.id ? updated : e))
                : [updated, ...prev];
              return next;
            });

            setSelectedExamId((currentSelected) => {
              const activeId = currentSelected || updated.id;
              if (activeId === updated.id) {
                if (data.preview_frame) {
                  setPreviewFrame(data.preview_frame);
                } else if (updated.status !== 'in_progress') {
                  setPreviewFrame(null);
                }
                if (Array.isArray(data.new_events) && data.new_events.length > 0) {
                  // Re-fetch filtered timeline cleanly or prepend when filter === 'all'
                  setEvents((prevEv) => {
                    const existingIds = new Set(prevEv.map((e) => e.id));
                    const fresh = data.new_events.filter((e) => !existingIds.has(e.id));
                    if (fresh.length === 0) return prevEv;
                    return [...fresh.reverse(), ...prevEv];
                  });
                }
              }
              return activeId;
            });
          } else if (data.type === 'exam_deleted') {
            setExams((prev) => prev.filter((e) => e.id !== data.examination_id));
            setSelectedExamId((prev) => (prev === data.examination_id ? null : prev));
          } else if (data.type === 'candidate_deleted') {
            fetchExams();
          }
        } catch {
          // ignore malformed ws message
        }
      };
    };

    connect();
    const pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
      }
    }, 20000);

    return () => {
      alive = false;
      clearTimeout(reconnectTimer);
      clearInterval(pingTimer);
      if (ws) ws.close();
    };
  }, [fetchExams]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  // Filtered events client-side sync when WebSocket prepends events
  const visibleEvents = useMemo(() => {
    if (eventFilter === 'all') return events;
    return events.filter((ev) => {
      if (eventFilter === 'face_camera') {
        return [
          'face_absent',
          'face_absent_extended',
          'face_returned',
          'multiple_faces_detected',
          'webcam_disconnected',
          'webcam_reconnected',
          'camera_frozen',
        ].includes(ev.event_type);
      }
      if (eventFilter === 'head_gaze') {
        return ['head_movement', 'repeated_head_movement', 'gaze_away'].includes(ev.event_type);
      }
      if (eventFilter === 'browser') return ev.source === 'browser';
      if (eventFilter === 'system') return ev.source === 'system';
      return true;
    });
  }, [events, eventFilter]);

  // Chart datasets
  const chartStats = useMemo(() => {
    const bySource = { webcam_ai: 0, browser: 0, system: 0 };
    const bySeverity = { high: 0, medium: 0, low: 0, info: 0 };
    for (const ev of events) {
      bySource[ev.source] = (bySource[ev.source] || 0) + 1;
      bySeverity[ev.severity] = (bySeverity[ev.severity] || 0) + 1;
    }
    const maxSource = Math.max(1, ...Object.values(bySource));
    const maxSev = Math.max(1, ...Object.values(bySeverity));
    return { bySource, bySeverity, maxSource, maxSev };
  }, [events]);

  const handleSaveHumanReview = async () => {
    if (!selectedExam) return;
    setSavingReview(true);
    try {
      const updated = await api.reviewExam(selectedExam.id, {
        human_review_status: reviewStatus,
        human_review_notes: reviewNotes,
      });
      setExams((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    } catch (err) {
      alert(`Failed to save review: ${err.message}`);
    } finally {
      setSavingReview(false);
    }
  };

  const handleToggleEventReviewed = async (ev) => {
    try {
      const updated = await api.reviewEvent(ev.id, {
        reviewed: !ev.reviewed,
        reviewer_note: ev.reviewer_note || '',
      });
      setEvents((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      alert(`Failed to update event: ${err.message}`);
    }
  };

  const handleDeleteExam = async (examId) => {
    if (!window.confirm(`Permanently delete Examination #${examId} and all associated proctoring logs & reports?`)) {
      return;
    }
    try {
      await api.deleteExamData(examId);
      setExams((prev) => prev.filter((e) => e.id !== examId));
      if (selectedExamId === examId) {
        setSelectedExamId(null);
      }
    } catch (err) {
      alert(`Failed to delete exam: ${err.message}`);
    }
  };

  const openSettings = async () => {
    try {
      const s = await api.getSettings();
      setSettingsForm(s);
      setShowSettingsModal(true);
    } catch (err) {
      alert(`Failed to load settings: ${err.message}`);
    }
  };

  const saveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await api.updateSettings(settingsForm);
      setSettingsForm(updated);
      setShowSettingsModal(false);
    } catch (err) {
      alert(`Settings error: ${err.message}`);
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Top Admin Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Admin / Proctor Monitoring Dashboard</h1>
          <p className="text-sm text-slate-600">
            Real-time candidate telemetry, event timeline, risk scoring, and human review console.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              wsConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            {wsConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {wsConnected ? 'Live WebSocket Connected' : 'Reconnecting WebSocket...'}
          </span>

          <button
            type="button"
            onClick={fetchExams}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          <button
            type="button"
            onClick={openSettings}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Sliders className="h-3.5 w-3.5" />
            Scoring Thresholds
          </button>
        </div>
      </div>

      {/* Ethical & Observational Boundary Banner */}
      <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <p>
          <strong>Proctor Review Policy:</strong> Risk scores and AI alerts are indicators for human review, <em>never</em> proof of cheating. Eye gaze estimation is approximate, and browser monitoring covers only browser-observable events.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Sidebar: Candidate Examination History */}
        <aside className="lg:col-span-4 xl:col-span-3">
          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Users className="h-4 w-4 text-indigo-600" />
                Candidate Sessions ({exams.length})
              </h2>
            </div>

            {loading ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading sessions...</div>
            ) : exams.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No examinations recorded yet. Start an examination from the Candidate Portal to observe live telemetry.
              </div>
            ) : (
              <div className="max-h-[75vh] divide-y divide-slate-100 overflow-y-auto">
                {exams.map((ex) => {
                  const isSelected = ex.id === selectedExamId;
                  return (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => setSelectedExamId(ex.id)}
                      className={`w-full p-4 text-left transition ${
                        isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">
                            {ex.candidate_name || `Candidate #${ex.candidate_id}`}
                          </div>
                          <div className="text-xs text-slate-500">
                            ID #{ex.candidate_id} • Exam #{ex.id}
                          </div>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getRiskBadgeClass(
                            ex.risk_level
                          )}`}
                        >
                          Risk {ex.risk_score}
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            ex.status === 'in_progress' ? 'text-emerald-700' : 'text-slate-600'
                          }`}
                        >
                          {ex.status === 'in_progress' && (
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                          )}
                          {ex.status === 'in_progress' ? 'Live In Progress' : ex.status.replace('_', ' ')}
                        </span>
                        <span className="text-slate-400">{formatTime(ex.start_time)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Main Monitoring Area */}
        <section className="space-y-6 lg:col-span-8 xl:col-span-9">
          {!selectedExam ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
              <Activity className="mx-auto h-10 w-10 text-slate-300" />
              <h3 className="mt-3 text-base font-semibold text-slate-900">No Session Selected</h3>
              <p className="mt-1 text-sm text-slate-500">
                Select a candidate examination from the list or start a new assessment in the Candidate Portal.
              </p>
            </div>
          ) : (
            <>
              {/* Candidate Header & Actions */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-indigo-100 text-indigo-700">
                      <User className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold text-slate-900">
                          {selectedExam.candidate_name}
                        </h2>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          Candidate #{selectedExam.candidate_id} • Exam #{selectedExam.id}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getRiskBadgeClass(
                            selectedExam.risk_level
                          )}`}
                        >
                          {selectedExam.risk_level} Risk ({selectedExam.risk_score}/100)
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {selectedExam.candidate_email} • Status:{' '}
                        <strong className="text-slate-700">{selectedExam.monitoring_status}</strong>
                        {selectedExam.status !== 'in_progress' && (
                          <> • Score: <strong>{selectedExam.score.toFixed(1)}%</strong> ({selectedExam.correct_count}/{selectedExam.total_questions})</>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <a
                      href={api.getPdfReportUrl(selectedExam.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download PDF Report
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDeleteExam(selectedExam.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Data
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Preview + Telemetry KPIs + Risk Gauge */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                {/* Authorized Live Webcam Preview */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm xl:col-span-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <Camera className="h-4 w-4 text-indigo-600" />
                      Live Webcam Preview
                    </h3>
                    <span className="text-[11px] font-medium text-slate-500">
                      {selectedExam.consent_webcam ? 'Consent Authorized' : 'Not Authorized'}
                    </span>
                  </div>

                  <div className="aspect-video overflow-hidden rounded-lg border border-slate-200 bg-slate-900">
                    {selectedExam.consent_webcam &&
                    selectedExam.status === 'in_progress' &&
                    previewFrame ? (
                      <img
                        src={previewFrame}
                        alt="Live consented candidate webcam preview"
                        className="h-full w-full -scale-x-100 object-cover"
                      />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-slate-400">
                        <Camera className="mb-2 h-8 w-8 text-slate-600" />
                        {selectedExam.status !== 'in_progress'
                          ? 'Examination completed — live video stream ended.'
                          : !selectedExam.consent_webcam
                          ? 'Live preview disabled (no candidate consent).'
                          : 'Waiting for incoming webcam frame...'}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Face Detection Status:</span>
                      <span
                        className={`font-semibold ${
                          selectedExam.current_face_status === 'Face Detected'
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {selectedExam.current_face_status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Head Orientation:</span>
                      <span className="font-semibold text-slate-800">
                        {selectedExam.current_head_orientation}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Estimated Gaze:</span>
                      <span className="font-semibold text-slate-800">
                        {selectedExam.current_gaze}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Risk Visualization & Counters */}
                <div className="space-y-4 xl:col-span-7">
                  {/* Risk Score Meter */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900">
                        Cumulative Risk Score (Human Review Indicator)
                      </h3>
                      <span className="text-xl font-extrabold text-slate-900">
                        {selectedExam.risk_score} / 100
                      </span>
                    </div>

                    <div className="mt-3 h-3.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full transition-all duration-500 ${
                          selectedExam.risk_level === 'High'
                            ? 'bg-rose-600'
                            : selectedExam.risk_level === 'Medium'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, selectedExam.risk_score)}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex justify-between text-[11px] text-slate-500">
                      <span>0–20: Low</span>
                      <span>21–50: Medium</span>
                      <span>51–100: High (Review Recommended)</span>
                    </div>
                  </div>

                  {/* Metric Counters */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <div className="text-xs text-slate-500">Tab Switches</div>
                      <div className="mt-1 text-2xl font-bold text-slate-900">
                        {selectedExam.tab_switch_count}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <div className="text-xs text-slate-500">Face Absences</div>
                      <div className="mt-1 text-2xl font-bold text-slate-900">
                        {selectedExam.face_absence_count}
                        <span className="ml-1.5 text-xs font-normal text-slate-500">
                          ({selectedExam.face_absence_duration_sec.toFixed(1)}s)
                        </span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <div className="text-xs text-slate-500">Multiple Faces</div>
                      <div className="mt-1 text-2xl font-bold text-slate-900">
                        {selectedExam.multiple_face_count}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <div className="text-xs text-slate-500">Fullscreen Exits</div>
                      <div className="mt-1 text-2xl font-bold text-slate-900">
                        {selectedExam.fullscreen_exit_count}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <div className="text-xs text-slate-500">Head Shifts</div>
                      <div className="mt-1 text-2xl font-bold text-slate-900">
                        {selectedExam.head_movement_count}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <div className="text-xs text-slate-500">Total Flagged Events</div>
                      <div className="mt-1 text-2xl font-bold text-indigo-700">
                        {selectedExam.total_suspicious_events}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Charts & Human Review Row */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                {/* Monitoring Event Charts */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-7">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <BarChart3 className="h-4 w-4 text-indigo-600" />
                    Monitoring Events Breakdown
                  </h3>

                  <div className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-2">
                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        By Source
                      </p>
                      <div className="space-y-2.5">
                        {[
                          { label: 'Webcam AI', val: chartStats.bySource.webcam_ai, color: 'bg-indigo-600' },
                          { label: 'Browser Events', val: chartStats.bySource.browser, color: 'bg-amber-500' },
                          { label: 'System Lifecycle', val: chartStats.bySource.system, color: 'bg-slate-500' },
                        ].map((row) => (
                          <div key={row.label}>
                            <div className="flex justify-between text-xs">
                              <span className="text-slate-700">{row.label}</span>
                              <span className="font-semibold text-slate-900">{row.val}</span>
                            </div>
                            <div className="mt-1 h-2 w-full rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${row.color}`}
                                style={{ width: `${(row.val / chartStats.maxSource) * 100}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        By Severity
                      </p>
                      <div className="space-y-2.5">
                        {[
                          { label: 'High', val: chartStats.bySeverity.high, color: 'bg-rose-600' },
                          { label: 'Medium', val: chartStats.bySeverity.medium, color: 'bg-amber-500' },
                          { label: 'Low', val: chartStats.bySeverity.low, color: 'bg-sky-500' },
                          { label: 'Info', val: chartStats.bySeverity.info, color: 'bg-slate-400' },
                        ].map((row) => (
                          <div key={row.label}>
                            <div className="flex justify-between text-xs">
                              <span className="text-slate-700">{row.label}</span>
                              <span className="font-semibold text-slate-900">{row.val}</span>
                            </div>
                            <div className="mt-1 h-2 w-full rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${row.color}`}
                                style={{ width: `${(row.val / chartStats.maxSev) * 100}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Human Review Decision Panel */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-5">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Human Proctor Review
                  </h3>
                  <div className="mt-3 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Review Determination
                      </label>
                      <select
                        value={reviewStatus}
                        onChange={(e) => setReviewStatus(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="Pending Review">Pending Review</option>
                        <option value="Cleared">Cleared (No Issue)</option>
                        <option value="Needs Follow-up">Needs Follow-up</option>
                        <option value="Flagged for Review">Flagged for Panel Review</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">
                        Reviewer Notes
                      </label>
                      <textarea
                        rows={2}
                        value={reviewNotes}
                        onChange={(e) => setReviewNotes(e.target.value)}
                        placeholder="Add human context (e.g., lighting glare, single accidental tab switch)..."
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveHumanReview}
                      disabled={savingReview}
                      className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingReview ? 'Saving...' : 'Save Human Review'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Real-Time Event Timeline with Filters */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Activity className="h-4 w-4 text-indigo-600" />
                    Real-Time Event Timeline ({visibleEvents.length})
                  </h3>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Filter className="mr-1 h-3.5 w-3.5 text-slate-400" />
                    {[
                      { id: 'all', label: 'All Events' },
                      { id: 'face_camera', label: 'Face & Camera' },
                      { id: 'head_gaze', label: 'Head & Gaze' },
                      { id: 'browser', label: 'Browser Activity' },
                      { id: 'system', label: 'System' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setEventFilter(f.id)}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          eventFilter === f.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {visibleEvents.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No monitoring events match the selected filter.
                  </p>
                ) : (
                  <div className="mt-4 max-h-96 space-y-2.5 overflow-y-auto pr-1">
                    {visibleEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:flex-row sm:items-center"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-700">
                              {formatTime(ev.timestamp)}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${getSeverityBadge(
                                ev.severity
                              )}`}
                            >
                              {ev.severity}
                            </span>
                            <span className="text-xs font-semibold text-slate-900">
                              {ev.event_type.replace(/_/g, ' ')}
                            </span>
                            {ev.risk_delta > 0 && (
                              <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                +{ev.risk_delta} risk
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-700">{ev.description}</p>
                          {ev.observable_note && (
                            <p className="text-[11px] text-slate-500">{ev.observable_note}</p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {ev.snapshot_path && (
                            <button
                              type="button"
                              onClick={() =>
                                setSnapshotModalUrl(`/api/snapshots/${ev.snapshot_path}`)
                              }
                              className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              <Eye className="h-3 w-3" />
                              Snapshot
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleToggleEventReviewed(ev)}
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium transition ${
                              ev.reviewed
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {ev.reviewed ? 'Reviewed ✓' : 'Mark Reviewed'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Consented Snapshot Viewer Modal */}
      {snapshotModalUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Consented Multiple-Face Event Snapshot
              </h3>
              <button
                type="button"
                onClick={() => setSnapshotModalUrl(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={snapshotModalUrl}
              alt="Consented proctoring event snapshot"
              className="w-full rounded-lg border border-slate-200"
            />
          </div>
        </div>
      )}

      {/* Configurable Risk Scoring Thresholds Modal */}
      {showSettingsModal && settingsForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={saveSettings}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Settings className="h-4 w-4 text-indigo-600" />
                Configure Proctoring Thresholds & Risk Weights
              </h3>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Face Absence Alert Threshold (sec)
                </label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={settingsForm.face_absent_threshold_sec}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      face_absent_threshold_sec: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Camera Freeze Threshold (sec)
                </label>
                <input
                  type="number"
                  step="1"
                  min="2"
                  value={settingsForm.camera_freeze_threshold_sec}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      camera_freeze_threshold_sec: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Exam Duration (minutes)
                </label>
                <input
                  type="number"
                  min="1"
                  value={settingsForm.exam_duration_minutes}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      exam_duration_minutes: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Repeated Head Movement Count
                </label>
                <input
                  type="number"
                  min="2"
                  value={settingsForm.head_movement_repeat_count}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      head_movement_repeat_count: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>

            <h4 className="mt-5 text-xs font-bold uppercase tracking-wider text-slate-500">
              Risk Weights
            </h4>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Object.entries(settingsForm.weights).map(([key, val]) => (
                <div key={key}>
                  <label className="block text-[11px] font-medium text-slate-700">
                    {key.replace(/_/g, ' ')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={val}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        weights: { ...settingsForm.weights, [key]: Number(e.target.value) },
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                  />
                </div>
              ))}
            </div>

            <h4 className="mt-5 text-xs font-bold uppercase tracking-wider text-slate-500">
              Risk Level Thresholds
            </h4>
            <div className="mt-2 grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700">Low Max (0–X)</label>
                <input
                  type="number"
                  value={settingsForm.thresholds.low_max}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      thresholds: { ...settingsForm.thresholds, low_max: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">Medium Max</label>
                <input
                  type="number"
                  value={settingsForm.thresholds.medium_max}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      thresholds: { ...settingsForm.thresholds, medium_max: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700">High Cap</label>
                <input
                  type="number"
                  value={settingsForm.thresholds.high_max}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      thresholds: { ...settingsForm.thresholds, high_max: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="rounded-lg bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                {savingSettings ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
