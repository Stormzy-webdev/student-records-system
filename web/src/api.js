// Thin client for the JSON API. Non-2xx responses throw ApiError, which
// carries the server's message and, for business-rule failures (422), the list
// of broken rules.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? `Request failed (${status})`);
    this.status = status;
    this.errors = body?.errors ?? [];
    this.body = body;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: 'Cannot reach the server. Check your connection and try again.' });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

const qs = (params) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return entries.length ? `?${new URLSearchParams(entries)}` : '';
};

export const api = {
  terms: () => request('/terms'),
  searchStudents: (q) => request(`/students${qs({ q })}`),
  student: (id) => request(`/students/${id}`),
  studentEnrollments: (id, term) => request(`/students/${id}/enrollments${qs({ term })}`),
  sections: (term) => request(`/sections${qs({ term })}`),
  enroll: (studentId, sectionId) => request('/enrollments', { method: 'POST', body: { studentId, sectionId } }),
  drop: (enrollmentId) => request(`/enrollments/${enrollmentId}/drop`, { method: 'POST' }),
  runEndOfTerm: (term) => request('/batch/end-of-term', { method: 'POST', body: { term } }),
  batchRuns: () => request('/batch/runs'),
  reports: () => request('/reports'),
  report: (id, params) => request(`/reports/${id}${qs(params)}`),
  reportCsvUrl: (id, params) => `/api/reports/${id}${qs({ ...params, format: 'csv' })}`,
};
