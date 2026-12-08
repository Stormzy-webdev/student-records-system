// Report views and the reports API (JSON and CSV).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../server/app.js';
import { closePool } from '../../server/db.js';
import { runEndOfTerm } from '../../server/batch/endOfTerm.js';
import { hasTestDatabase, resetDatabase, one, all, section } from './helpers.js';

describe.skipIf(!hasTestDatabase)('reports (PostgreSQL)', () => {
  const app = createApp();
  beforeAll(async () => {
    await resetDatabase();
    await runEndOfTerm({ termCode: '2026S2', triggeredBy: 'test', asOf: '2026-12-08' });
  });
  afterAll(closePool);

  it('lists the four reports', async () => {
    const res = await request(app).get('/api/reports').expect(200);
    expect(res.body.reports.map((r) => r.id)).toEqual(['class-list', 'at-risk', 'pass-rates', 'capacity']);
  });

  it('class list returns exactly the live enrollments of a section', async () => {
    const sectionId = await section('IFS311', 'A');
    const res = await request(app).get('/api/reports/class-list').query({ term: '2027S1', section: sectionId }).expect(200);
    expect(res.body.rows).toHaveLength(8);
    expect(new Set(res.body.rows.map((r) => r.course_code))).toEqual(new Set(['IFS311']));
  });

  it('class list requires a term', async () => {
    await request(app).get('/api/reports/class-list').expect(400);
  });

  it('at-risk lists every probation student and every student failing 2+ courses', async () => {
    const res = await request(app).get('/api/reports/at-risk').query({ term: '2026S2' }).expect(200);
    const expected = await all(
      `SELECT DISTINCT s.student_number FROM students s
       WHERE EXISTS (SELECT 1 FROM term_results r WHERE r.student_id = s.student_id AND r.term_code = '2026S2' AND r.academic_standing = 'Academic Probation')
          OR (SELECT count(*) FROM v_enrollment_details d WHERE d.student_id = s.student_id AND d.term_code = '2026S2' AND d.passed = false AND d.enrollment_status = 'Enrolled') >= 2`,
    );
    expect(res.body.rows.map((r) => r.student_number).sort()).toEqual(expected.map((r) => r.student_number).sort());
    expect(res.body.rows.length).toBeGreaterThan(0);
    for (const row of res.body.rows) expect(row.risk_reasons).not.toBe('');
  });

  it('pass rates add up', async () => {
    const res = await request(app).get('/api/reports/pass-rates').query({ term: '2026S2' }).expect(200);
    for (const r of res.body.rows) {
      expect(r.passed + r.failed).toBe(r.students_graded);
      expect(r.pass_rate_pct).toBeCloseTo((100 * r.passed) / r.students_graded, 1);
    }
  });

  it('capacity report flags the full section and includes empty sections', async () => {
    const res = await request(app).get('/api/reports/capacity').query({ term: '2027S1' }).expect(200);
    const ifs311 = res.body.rows.find((r) => r.course_code === 'IFS311');
    expect(ifs311).toMatchObject({ enrolled: 8, seats_available: 0, fill_pct: 100, seat_status: 'Full' });
    const { n } = await one("SELECT count(*)::int AS n FROM class_sections WHERE term_code = '2027S1'");
    expect(res.body.rows).toHaveLength(n);
  });

  it('exports CSV with a header row and a download filename', async () => {
    const res = await request(app).get('/api/reports/capacity').query({ term: '2027S1', format: 'csv' }).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="capacity_2027S1.csv"');
    const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Term,Course,Section,Title,Days,Start,End,Lecturer,Capacity,Enrolled,Available,Fill %,Status');
    expect(lines.length).toBeGreaterThan(5);
  });

  it('returns 404 for an unknown report', async () => {
    await request(app).get('/api/reports/salaries').expect(404);
    await request(app).get('/api/reports/__proto__').expect(404);
  });
});
