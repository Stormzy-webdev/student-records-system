// End-to-end enrollment and drop against a real PostgreSQL database: rules,
// locking, the audit trigger and the "reject means nothing written" guarantee.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { enrollStudent, dropEnrollment } from '../../server/services/enrollmentService.js';
import { RuleViolationError } from '../../server/lib/errors.js';
import { query, closePool } from '../../server/db.js';
import { hasTestDatabase, resetDatabase, one, all, section } from './helpers.js';

const ASOF = '2026-12-08'; // inside the 2027S1 enrollment window
const operator = 'test.registrar';

async function rejectionOf(promise) {
  try {
    await promise;
  } catch (err) {
    if (err instanceof RuleViolationError) return err.errors.map((e) => e.rule);
    throw err;
  }
  throw new Error('Expected the request to be rejected');
}

// An active student with no 2027S1 enrollments who passed all of `courses`.
async function eligibleUnregisteredStudent(courses) {
  const row = await one(
    `SELECT s.student_id
     FROM students s
     WHERE s.status = 'Active'
       AND NOT EXISTS (SELECT 1 FROM v_enrollment_details d
                       WHERE d.student_id = s.student_id AND d.term_code = '2027S1' AND d.enrollment_status = 'Enrolled')
       AND (SELECT count(DISTINCT d.course_code) FROM v_enrollment_details d
            WHERE d.student_id = s.student_id AND d.passed AND d.course_code = ANY($1)) = cardinality($1::text[])
     ORDER BY s.student_id
     LIMIT 1`,
    [courses],
  );
  if (!row) throw new Error(`Seed has no unregistered student who passed ${courses}`);
  return row.student_id;
}

describe.skipIf(!hasTestDatabase)('enrollment service (PostgreSQL)', () => {
  beforeAll(resetDatabase);
  afterAll(closePool);

  it('enrolls an eligible student and records the change in the audit log', async () => {
    const studentId = await eligibleUnregisteredStudent(['CSC112']);
    const sectionId = await section('CSC211', 'B');

    const { enrollment } = await enrollStudent({ studentId, sectionId, operator, asOf: ASOF });
    expect(enrollment).toMatchObject({ student_id: studentId, section_id: sectionId, status: 'Enrolled' });

    const audit = await one(
      "SELECT * FROM audit_log WHERE table_name = 'enrollments' AND record_id = $1",
      [enrollment.enrollment_id],
    );
    expect(audit).toMatchObject({ action: 'INSERT', changed_by: operator });
    expect(audit.new_data).toMatchObject({ student_id: studentId, status: 'Enrolled' });
  });

  it('rejects a suspended student', async () => {
    const { student_id } = await one("SELECT student_id FROM students WHERE status = 'Suspended' LIMIT 1");
    const rules = await rejectionOf(enrollStudent({ studentId: student_id, sectionId: await section('CSC111', 'A'), operator, asOf: ASOF }));
    expect(rules).toContain('STUDENT_ACTIVE_TERM_OPEN');
  });

  it('rejects enrollment outside the enrollment window', async () => {
    const studentId = await eligibleUnregisteredStudent(['CSC112']);
    const rules = await rejectionOf(enrollStudent({ studentId, sectionId: await section('CSC211', 'B'), operator, asOf: '2027-03-01' }));
    expect(rules).toEqual(['STUDENT_ACTIVE_TERM_OPEN']);
  });

  it('rejects a student who has not passed the prerequisites', async () => {
    // 2026 intake students have not taken CSC211/CSC212, the CSC311 prerequisites.
    const { student_id } = await one("SELECT student_id FROM students WHERE intake_year = 2026 AND status = 'Active' LIMIT 1");
    const rules = await rejectionOf(enrollStudent({ studentId: student_id, sectionId: await section('CSC311', 'A'), operator, asOf: ASOF }));
    expect(rules).toContain('PREREQUISITES_MET');
  });

  it('rejects enrollment into a full section', async () => {
    const sectionId = await section('IFS311', 'A');
    const { enrolled, capacity } = await one(
      `SELECT count(*) AS enrolled, max(s.capacity) AS capacity
       FROM class_sections s JOIN enrollments e ON e.section_id = s.section_id AND e.status = 'Enrolled'
       WHERE s.section_id = $1`,
      [sectionId],
    );
    expect(enrolled).toBe(capacity); // the seed fills IFS311 A

    const studentId = await eligibleUnregisteredStudent(['IFS212']);
    const rules = await rejectionOf(enrollStudent({ studentId, sectionId, operator, asOf: ASOF }));
    expect(rules).toEqual(['SECTION_HAS_CAPACITY']);
  });

  it('rejects a timetable clash (CSC211 A overlaps MAT211 A)', async () => {
    const studentId = await eligibleUnregisteredStudent(['CSC112', 'MAT112']);
    await enrollStudent({ studentId, sectionId: await section('CSC211', 'A'), operator, asOf: ASOF });
    const rules = await rejectionOf(enrollStudent({ studentId, sectionId: await section('MAT211', 'A'), operator, asOf: ASOF }));
    expect(rules).toEqual(['NO_TIMETABLE_CLASH']);
    // The clash-free section of the same course is accepted.
    await expect(enrollStudent({ studentId, sectionId: await section('MAT211', 'B'), operator, asOf: ASOF })).resolves.toBeDefined();
  });

  it('rejects a second section of a course the student is already taking', async () => {
    const { student_id } = await one(
      "SELECT student_id FROM v_enrollment_details WHERE term_code = '2027S1' AND course_code = 'CSC211' AND section_code = 'A' AND enrollment_status = 'Enrolled' LIMIT 1",
    );
    const rules = await rejectionOf(enrollStudent({ studentId: student_id, sectionId: await section('CSC211', 'B'), operator, asOf: ASOF }));
    expect(rules).toContain('NOT_ALREADY_ENROLLED_IN_COURSE');
  });

  it('rejects a load above the 72-credit maximum', async () => {
    // CSC311 (30) + IFS311 (24) = 54; adding MAT311 (24) would make 78.
    const row = await one(
      `SELECT student_id FROM v_enrollment_details
       WHERE term_code = '2027S1' AND enrollment_status = 'Enrolled'
       GROUP BY student_id
       HAVING bool_or(course_code = 'CSC311') AND bool_or(course_code = 'IFS311') AND NOT bool_or(course_code = 'MAT311')
       LIMIT 1`,
    );
    const rules = await rejectionOf(enrollStudent({ studentId: row.student_id, sectionId: await section('MAT311', 'A'), operator, asOf: ASOF }));
    expect(rules).toContain('CREDIT_LOAD_WITHIN_MAXIMUM');
  });

  it('writes nothing when a request is rejected', async () => {
    const before = await one('SELECT (SELECT count(*) FROM enrollments) AS e, (SELECT count(*) FROM audit_log) AS a');
    const { student_id } = await one("SELECT student_id FROM students WHERE status = 'Suspended' LIMIT 1");
    await rejectionOf(enrollStudent({ studentId: student_id, sectionId: await section('CSC111', 'A'), operator, asOf: ASOF }));
    const after = await one('SELECT (SELECT count(*) FROM enrollments) AS e, (SELECT count(*) FROM audit_log) AS a');
    expect(after).toEqual(before);
  });

  it('gives the last seat to exactly one of two simultaneous requests', async () => {
    const sectionId = await section('CSC211', 'B');
    const { enrolled } = await one("SELECT count(*) AS enrolled FROM enrollments WHERE section_id = $1 AND status = 'Enrolled'", [sectionId]);
    await query('UPDATE class_sections SET capacity = $2 WHERE section_id = $1', [sectionId, enrolled + 1]);

    const candidates = await all(
      `SELECT s.student_id FROM students s
       WHERE s.status = 'Active'
         AND NOT EXISTS (SELECT 1 FROM v_enrollment_details d
                         WHERE d.student_id = s.student_id AND d.term_code = '2027S1' AND d.enrollment_status = 'Enrolled')
         AND EXISTS (SELECT 1 FROM v_enrollment_details d WHERE d.student_id = s.student_id AND d.course_code = 'CSC112' AND d.passed)
       ORDER BY s.student_id LIMIT 2`,
    );
    expect(candidates).toHaveLength(2);

    const results = await Promise.allSettled(
      candidates.map((c) => enrollStudent({ studentId: c.student_id, sectionId, operator, asOf: ASOF })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected.reason.errors.map((e) => e.rule)).toEqual(['SECTION_HAS_CAPACITY']);
  });

  it('drops an enrollment before the drop deadline and audits the update', async () => {
    const { enrollment_id } = await one(
      "SELECT enrollment_id FROM v_enrollment_details WHERE term_code = '2027S1' AND enrollment_status = 'Enrolled' LIMIT 1",
    );
    const { enrollment } = await dropEnrollment({ enrollmentId: enrollment_id, operator, asOf: ASOF });
    expect(enrollment.status).toBe('Dropped');
    expect(enrollment.dropped_at).toBeInstanceOf(Date);

    const audit = await one(
      "SELECT * FROM audit_log WHERE table_name = 'enrollments' AND record_id = $1 AND action = 'UPDATE'",
      [enrollment_id],
    );
    expect(audit.changed_columns).toEqual(['dropped_at', 'status']);
    expect(audit.old_data.status).toBe('Enrolled');
    expect(audit.new_data.status).toBe('Dropped');

    // Dropping it again is rejected.
    expect(await rejectionOf(dropEnrollment({ enrollmentId: enrollment_id, operator, asOf: ASOF }))).toEqual(['ENROLLMENT_IS_LIVE']);
  });

  it('rejects a drop after the drop deadline', async () => {
    const { enrollment_id } = await one(
      "SELECT enrollment_id FROM v_enrollment_details WHERE term_code = '2026S2' AND enrollment_status = 'Enrolled' LIMIT 1",
    );
    expect(await rejectionOf(dropEnrollment({ enrollmentId: enrollment_id, operator, asOf: ASOF }))).toEqual(['BEFORE_DROP_DEADLINE']);
  });

  it('lets a student re-enroll after dropping', async () => {
    const { enrollment_id, student_id, section_id } = await one(
      "SELECT enrollment_id, student_id, section_id FROM v_enrollment_details WHERE term_code = '2027S1' AND enrollment_status = 'Enrolled' AND course_code = 'IFS211' LIMIT 1",
    );
    await dropEnrollment({ enrollmentId: enrollment_id, operator, asOf: ASOF });
    const { enrollment } = await enrollStudent({ studentId: student_id, sectionId: section_id, operator, asOf: ASOF });
    expect(enrollment.enrollment_id).not.toBe(enrollment_id);
  });
});
