const API_BASE = '/api';

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!res.ok) {
    let detail = `Request failed with status ${res.status}`;
    try {
      const data = await res.json();
      detail = data.detail || data.message || detail;
    } catch {
      // ignore non-json body
    }
    throw new Error(detail);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res;
}

export const api = {
  registerCandidate: (payload) =>
    request('/candidates/register', { method: 'POST', body: JSON.stringify(payload) }),

  checkFaceReadiness: (imageBase64) =>
    request('/proctoring/readiness-check', {
      method: 'POST',
      body: JSON.stringify({ image_base64: imageBase64 }),
    }),

  startExam: (payload) =>
    request('/exams/start', { method: 'POST', body: JSON.stringify(payload) }),

  getQuestions: () => request('/questions'),

  saveProgress: (examId, payload) =>
    request(`/exams/${examId}/progress`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  submitExam: (examId, payload) =>
    request(`/exams/${examId}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeFrame: (payload) =>
    request('/proctoring/frame', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reportBrowserEvent: (payload) =>
    request('/proctoring/browser-event', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reportCameraStatus: (payload) =>
    request('/proctoring/camera-status', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Admin & Reports
  listExams: () => request('/admin/examinations'),
  getExamDetail: (examId) => request(`/admin/examinations/${examId}`),
  getExamEvents: (examId, eventFilter = 'all') =>
    request(`/admin/examinations/${examId}/events?category=${encodeURIComponent(eventFilter)}`),

  reviewEvent: (eventId, payload) =>
    request(`/admin/events/${eventId}/review`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  reviewExam: (examId, payload) =>
    request(`/admin/examinations/${examId}/review`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getSettings: () => request('/admin/settings'),
  updateSettings: (payload) =>
    request('/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteExamData: (examId) =>
    request(`/admin/examinations/${examId}`, { method: 'DELETE' }),

  deleteCandidateData: (candidateId) =>
    request(`/admin/candidates/${candidateId}`, { method: 'DELETE' }),

  getPdfReportUrl: (examId) => `${API_BASE}/reports/${examId}/pdf`,
};
