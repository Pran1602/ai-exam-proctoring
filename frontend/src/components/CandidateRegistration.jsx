import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  Lock,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { api } from '../api';

export default function CandidateRegistration({ onExamStarted }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consentWebcam, setConsentWebcam] = useState(false);
  const [consentSnapshot, setConsentSnapshot] = useState(false);

  const [cameraStatus, setCameraStatus] = useState('idle'); // idle, requesting, ready, error
  const [cameraError, setCameraError] = useState('');
  const [faceStatus, setFaceStatus] = useState({
    checked: false,
    face_detected: false,
    face_count: 0,
    message: 'Click "Enable & Verify Camera" to run webcam and face detection check.',
  });

  const [isStarting, setIsStarting] = useState(false);
  const [formError, setFormError] = useState('');

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const canvasRef = useRef(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopStream();
  }, []);

  const captureFrameBase64 = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return null;
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  };

  const runFaceCheck = async () => {
    const frameB64 = captureFrameBase64();
    if (!frameB64) return;
    try {
      const res = await api.checkFaceReadiness(frameB64);
      setFaceStatus({
        checked: true,
        face_detected: res.face_detected,
        face_count: res.face_count,
        message: res.message,
      });
    } catch (err) {
      setFaceStatus({
        checked: true,
        face_detected: false,
        face_count: 0,
        message: `AI verification error: ${err.message}`,
      });
    }
  };

  const enableCamera = async () => {
    setCameraError('');
    setCameraStatus('requesting');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraStatus('error');
      setCameraError(
        'Browser MediaDevices API is unavailable. Please use a modern browser over HTTPS or localhost.'
      );
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      if (videoInputs.length === 0) {
        setCameraStatus('error');
        setCameraError('No webcam device was found on this computer.');
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraStatus('ready');
      setTimeout(runFaceCheck, 600);
    } catch (err) {
      setCameraStatus('error');
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setCameraError(
          'Webcam permission was denied. Please allow camera access in your browser address bar and retry.'
        );
      } else if (err.name === 'NotFoundError') {
        setCameraError('No camera hardware detected.');
      } else {
        setCameraError(`Unable to access camera: ${err.message}`);
      }
    }
  };

  // Periodically refresh readiness face check while camera is active
  useEffect(() => {
    if (cameraStatus !== 'ready') return undefined;
    const id = setInterval(runFaceCheck, 2000);
    return () => clearInterval(id);
  }, [cameraStatus]);

  const isProfileValid = name.trim().length >= 2 && /\S+@\S+\.\S+/.test(email.trim());
  const allChecksPassed =
    isProfileValid &&
    cameraStatus === 'ready' &&
    faceStatus.face_detected &&
    consentWebcam;

  const handleStartExam = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!allChecksPassed) {
      setFormError('Please complete all system readiness checks and grant webcam consent.');
      return;
    }

    setIsStarting(true);
    try {
      const candidate = await api.registerCandidate({
        name: name.trim(),
        email: email.trim(),
      });
      const exam = await api.startExam({
        candidate_id: candidate.id,
        consent_webcam: consentWebcam,
        consent_snapshot: consentSnapshot,
      });

      // Attempt full-screen gracefully (browser may require user gesture — button click satisfies this)
      try {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fullscreen optional if blocked by browser policy
      }

      stopStream();
      onExamStarted({ candidate, exam });
    } catch (err) {
      setFormError(err.message);
    } finally {
      setIsStarting(false);
    }
  };

  const checklist = [
    {
      label: 'Candidate details entered (Name & Email)',
      ok: isProfileValid,
    },
    {
      label: 'Webcam permission granted & stream active',
      ok: cameraStatus === 'ready',
    },
    {
      label: 'Single face clearly detected by AI vision module',
      ok: faceStatus.face_detected,
    },
    {
      label: 'Explicit webcam monitoring consent accepted',
      ok: consentWebcam,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-8 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            Candidate Assessment Portal
          </span>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Online Technical & Aptitude Examination
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Complete identity registration, webcam verification, and consent before beginning your 30-question assessment.
          </p>
        </div>
      </div>

      <form onSubmit={handleStartExam} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Registration, Instructions, Privacy & Consent */}
        <div className="space-y-6 lg:col-span-7">
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <UserCheck className="h-5 w-5 text-indigo-600" />
              1. Candidate Registration
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700">Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="e.g. aarav@example.com"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">2. Examination Instructions</h2>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                <span>
                  The assessment consists of <strong>30 multiple-choice questions</strong> across Aptitude, Logical Reasoning, Programming, and Computer Science, with a <strong>30-minute countdown timer</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                <span>
                  You may navigate freely between questions, mark questions for review, and submit manually or allow automatic submission when time expires.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                <span>
                  <strong>Browser Activity Monitoring:</strong> This page listens only to browser-observable events (tab visibility changes, window blur/focus, full-screen exits, copy/paste, right-click, and restricted shortcuts). It cannot monitor other desktop applications or your broader system.
                </span>
              </li>
            </ul>
          </section>

          <section className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-6">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Lock className="h-4 w-4 text-indigo-600" />
              3. Ethical Proctoring & Explicit Consent
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              All computer-vision checks run locally for educational demonstration. We do <strong>not</strong> perform facial recognition, do <strong>not</strong> infer emotions or dishonesty, and never automatically reject candidates based on risk scores. Eye gaze estimation is approximate and flagged events are only indicators for human review.
            </p>

            <div className="mt-4 space-y-3">
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-white p-3.5 transition hover:border-indigo-300">
                <input
                  type="checkbox"
                  checked={consentWebcam}
                  onChange={(e) => setConsentWebcam(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-sm text-slate-700">
                  <strong className="text-slate-900">Required:</strong> I explicitly consent to live webcam monitoring (face presence, approximate head pose & gaze estimation) and transparent monitoring indicators during this exam.
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-white p-3.5 transition hover:border-indigo-300">
                <input
                  type="checkbox"
                  checked={consentSnapshot}
                  onChange={(e) => setConsentSnapshot(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-sm text-slate-700">
                  <strong className="text-slate-900">Optional:</strong> I consent to capturing a single event snapshot <em>only</em> if multiple faces are detected in frame, solely for human proctor review.
                </span>
              </label>
            </div>
          </section>
        </div>

        {/* Right Column: Camera Preview & Readiness Checklist */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <Camera className="h-5 w-5 text-indigo-600" />
                Webcam & Face Verification
              </h2>
              {cameraStatus === 'ready' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Live
                </span>
              )}
            </div>

            <div className="relative mt-4 aspect-video overflow-hidden rounded-lg border border-slate-200 bg-slate-900">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`h-full w-full -scale-x-100 object-cover ${
                  cameraStatus === 'ready' ? 'block' : 'hidden'
                }`}
              />
              {cameraStatus !== 'ready' && (
                <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-300">
                  <Camera className="mb-2 h-10 w-10 text-slate-500" />
                  <p className="text-sm font-medium">
                    {cameraStatus === 'requesting'
                      ? 'Requesting webcam permission...'
                      : 'Webcam preview inactive'}
                  </p>
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {cameraError && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{cameraError}</span>
              </div>
            )}

            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={enableCamera}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
              >
                <Camera className="h-4 w-4" />
                {cameraStatus === 'ready' ? 'Re-verify Camera' : 'Enable & Verify Camera'}
              </button>

              {cameraStatus === 'ready' && (
                <button
                  type="button"
                  onClick={runFaceCheck}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Check Face Now
                </button>
              )}
            </div>

            <div
              className={`mt-3 rounded-lg border p-3 text-xs ${
                faceStatus.face_detected
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : faceStatus.checked
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}
            >
              {faceStatus.message}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">System Readiness Checklist</h2>
            <ul className="mt-3 space-y-2.5">
              {checklist.map((item) => (
                <li key={item.label} className="flex items-center gap-2.5 text-sm">
                  {item.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-slate-300" />
                  )}
                  <span className={item.ok ? 'font-medium text-slate-800' : 'text-slate-500'}>
                    {item.label}
                  </span>
                </li>
              ))}
            </ul>

            {formError && (
              <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={!allChecksPassed || isStarting}
              className="mt-5 w-full rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
            >
              {isStarting ? 'Starting Assessment...' : 'Start Proctored Examination'}
            </button>
            {!allChecksPassed && (
              <p className="mt-2 text-center text-xs text-slate-500">
                All readiness checks and explicit consent must pass before starting.
              </p>
            )}
          </section>
        </div>
      </form>
    </div>
  );
}
