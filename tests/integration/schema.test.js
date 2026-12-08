// The database defends itself: constraints and triggers reject bad data even
// when the application layer is bypassed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { query, closePool } from '../../server/db.js';
import { hasTestDatabase, resetDatabase, one } from './helpers.js';

describe.skipIf(!hasTestDatabase)('schema constraints and triggers (PostgreSQL)', () => {
  beforeAll(resetDatabase);
  afterAll(closePool);

  it('resolves the effective-dated course version for each term', async () => {
    const rows = (
      await query(
        "SELECT term_code, credits FROM v_section_details WHERE course_code = 'CSC111' AND section_code = 'A' ORDER BY term_code",
      )
    ).rows;
    expect(rows).toEqual([
      { term_code: '2025S1', credits: 12 },
      { term_code: '2026S1', credits: 16 },
      { term_code: '2027S1', credits: 16 },
    ]);
    const renamed = await one("SELECT (course_as_of('IFS212', '2025-07-21')).title AS before, (course_as_of('IFS212', '2026-07-20')).title AS after");
    expect(renamed).toEqual({ before: 'Enterprise Systems', after: 'Enterprise Resource Planning Systems' });
  });

  it('refuses to schedule a course that is inactive for the term', async () => {
    await expect(
      query(
        `INSERT INTO class_sections (term_code, course_code, section_code, capacity, meeting_days, start_time, end_time, venue, lecturer)
         VALUES ('2027S1', 'MAT113', 'A', 30, 'MW', '08:30', '10:15', 'Room 1', 'Dr X')`,
      ),
    ).rejects.toThrow(/MAT113 is inactive for term 2027S1/);
  });

  it('refuses a prerequisite that references an unknown course', async () => {
    await expect(
      query("INSERT INTO course_prerequisites (course_code, prereq_course_code) VALUES ('CSC311', 'XYZ999')"),
    ).rejects.toThrow(/XYZ999 does not exist/);
  });

  it('rejects marks outside 0-100 and derives pass/fail from the mark', async () => {
    const { enrollment_id } = await one(
      'SELECT e.enrollment_id FROM enrollments e LEFT JOIN grades g USING (enrollment_id) WHERE g.grade_id IS NULL LIMIT 1',
    );
    await expect(
      query("INSERT INTO grades (enrollment_id, mark, graded_by) VALUES ($1, 101, 'test')", [enrollment_id]),
    ).rejects.toThrow(/grades_mark_check/);
    const { passed } = await one(
      "INSERT INTO grades (enrollment_id, mark, graded_by) VALUES ($1, 49.99, 'test') RETURNING passed",
      [enrollment_id],
    );
    expect(passed).toBe(false);
  });

  it('keeps status and dropped_at consistent on enrollments', async () => {
    const { enrollment_id } = await one("SELECT enrollment_id FROM enrollments WHERE status = 'Enrolled' LIMIT 1");
    await expect(
      query("UPDATE enrollments SET status = 'Dropped' WHERE enrollment_id = $1", [enrollment_id]),
    ).rejects.toThrow(/enrollments_dropped_consistent/);
  });

  it('allows only one live enrollment per student per section', async () => {
    const { student_id, section_id } = await one("SELECT student_id, section_id FROM enrollments WHERE status = 'Enrolled' LIMIT 1");
    await expect(
      query('INSERT INTO enrollments (student_id, section_id) VALUES ($1, $2)', [student_id, section_id]),
    ).rejects.toThrow(/enrollments_one_live_per_section/);
  });

  it('records grade changes in the audit log with the operator name', async () => {
    const { grade_id } = await one('SELECT grade_id FROM grades ORDER BY grade_id LIMIT 1');
    const client = await (await import('../../server/db.js')).getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_user', 'lecturer.smit', true)");
      await client.query('UPDATE grades SET mark = mark + 1 WHERE grade_id = $1', [grade_id]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const audit = await one(
      "SELECT * FROM audit_log WHERE table_name = 'grades' AND record_id = $1 AND action = 'UPDATE'",
      [grade_id],
    );
    expect(audit.changed_by).toBe('lecturer.smit');
    expect(audit.changed_columns).toContain('mark');
    expect(Number(audit.new_data.mark)).toBe(Number(audit.old_data.mark) + 1);
  });

  it('does not audit an UPDATE that changes nothing', async () => {
    const { grade_id } = await one('SELECT grade_id FROM grades ORDER BY grade_id DESC LIMIT 1');
    const before = await one('SELECT count(*) AS n FROM audit_log');
    await query('UPDATE grades SET mark = mark WHERE grade_id = $1', [grade_id]);
    expect(await one('SELECT count(*) AS n FROM audit_log')).toEqual(before);
  });

  it('makes the audit log append-only', async () => {
    await expect(query("UPDATE audit_log SET changed_by = 'someone-else'")).rejects.toThrow(/append-only/);
    await expect(query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
  });
});
