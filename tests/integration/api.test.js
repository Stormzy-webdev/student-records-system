// HTTP layer: status codes, error shapes and input validation.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../server/app.js';
import { closePool } from '../../server/db.js';
import { hasTestDatabase, resetDatabase, one, section } from './helpers.js';

describe.skipIf(!hasTestDatabase)('HTTP API (PostgreSQL)', () => {
  const app = createApp();
  beforeAll(resetDatabase);
  afterAll(closePool);

  it('reports health', async () => {
    await request(app).get('/api/health').expect(200, { status: 'ok' });
  });

  it('searches students by number prefix and by name', async () => {
    const s = await one("SELECT student_number, first_name, last_name FROM students WHERE last_name = 'Naidoo'");
    const byNumber = await request(app).get('/api/students').query({ q: s.student_number.slice(0, 5) }).expect(200);
    expect(byNumber.body.students.some((r) => r.student_number === s.student_number)).toBe(true);

    const byName = await request(app).get('/api/students').query({ q: 'priya naid' }).expect(200);
    expect(byName.body.students).toHaveLength(1);
    expect(byName.body.students[0].last_name).toBe('Naidoo');
  });

  it('treats LIKE wildcards in the search text literally', async () => {
    const res = await request(app).get('/api/students').query({ q: '%' }).expect(200);
    expect(res.body.students).toEqual([]);
  });

  it('returns a student record with a transcript grouped by term', async () => {
    const { student_id } = await one("SELECT student_id FROM students WHERE intake_year = 2025 AND status = 'Active' LIMIT 1");
    const res = await request(app).get(`/api/students/${student_id}`).expect(200);
    expect(res.body.student.student_id).toBe(student_id);
    expect(res.body.transcript.map((t) => t.termCode)).toEqual(expect.arrayContaining(['2025S1', '2026S2']));
    expect(res.body.audit.length).toBeGreaterThan(0);
  });

  it('returns 404 for an unknown student and 400 for a malformed id', async () => {
    await request(app).get('/api/students/999999').expect(404);
    await request(app).get('/api/students/abc').expect(400);
  });

  it('returns 422 with one entry per broken rule when enrollment is rejected', async () => {
    // The suspended 2026-intake student has taken neither CSC311 prerequisite.
    const { student_id } = await one("SELECT student_id FROM students WHERE status = 'Suspended' AND intake_year = 2026");
    const res = await request(app)
      .post('/api/enrollments')
      .send({ studentId: student_id, sectionId: await section('CSC311', 'A') })
      .expect(422);
    expect(res.body.error).toBe('Enrollment rejected.');
    expect(res.body.errors.map((e) => e.rule)).toEqual(['STUDENT_ACTIVE_TERM_OPEN', 'PREREQUISITES_MET', 'PREREQUISITES_MET']);
    expect(res.body.errors[0].message).toMatch(/Suspended/);
  });

  it('enrolls through the API and records the X-Operator in the audit log', async () => {
    const { student_id } = await one(
      `SELECT s.student_id FROM students s
       WHERE s.status = 'Active'
         AND NOT EXISTS (SELECT 1 FROM v_enrollment_details d WHERE d.student_id = s.student_id AND d.term_code = '2027S1')
       ORDER BY s.student_id LIMIT 1`,
    );
    const res = await request(app)
      .post('/api/enrollments')
      .set('X-Operator', 'api.tester')
      .send({ studentId: student_id, sectionId: await section('IFS111', 'A') });
    // IFS111 has no prerequisites; the student may already have passed it, which is fine for this check.
    expect(res.status).toBe(201);
    const audit = await one("SELECT changed_by FROM audit_log WHERE table_name = 'enrollments' AND record_id = $1", [
      res.body.enrollment.enrollment_id,
    ]);
    expect(audit.changed_by).toBe('api.tester');
  });

  it('validates the request body', async () => {
    await request(app).post('/api/enrollments').send({ studentId: 'x', sectionId: 1 }).expect(400);
    await request(app).post('/api/enrollments').set('Content-Type', 'application/json').send('{bad json').expect(400);
  });

  it('lists sections with live seat counts', async () => {
    const res = await request(app).get('/api/sections').query({ term: '2027S1' }).expect(200);
    const ifs311 = res.body.sections.find((s) => s.course_code === 'IFS311');
    expect(ifs311).toMatchObject({ capacity: 8, enrolled: 8, seats_available: 0, prerequisites: 'IFS212' });
  });

  it('rejects an invalid term code', async () => {
    await request(app).get('/api/sections').query({ term: '2027-1' }).expect(400);
  });
});
