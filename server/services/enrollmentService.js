// Enroll and drop: loads the rule context, runs the rules, writes the change,
// all inside ONE transaction.
//
// Concurrency: the student row and the section row are locked (SELECT ... FOR
// UPDATE) before anything is read. Two registrars enrolling different students
// into the last seat of a section therefore queue on the section lock, and two
// requests for the same student (clash, credit load, duplicate checks) queue on
// the student lock. The rules always see committed, current data.
import { withTransaction } from '../db.js';
import { validateEnrollment, validateDrop, hhmm } from '../rules/enrollmentRules.js';
import { NotFoundError, RuleViolationError } from '../lib/errors.js';
import { businessDate } from '../lib/businessDate.js';

const toMeeting = (r) => ({
  sectionId: r.section_id,
  courseCode: r.course_code,
  sectionCode: r.section_code,
  credits: r.credits,
  meetingDays: r.meeting_days,
  startTime: hhmm(r.start_time),
  endTime: hhmm(r.end_time),
});

/** Loads everything the enrollment rules need. Locks the student and section rows. */
export async function loadEnrollmentContext(db, { studentId, sectionId, asOf }) {
  const student = (
    await db.query('SELECT student_id, student_number, status FROM students WHERE student_id = $1 FOR UPDATE', [studentId])
  ).rows[0];
  if (!student) throw new NotFoundError(`Student ${studentId} not found.`);

  const locked = (await db.query('SELECT section_id FROM class_sections WHERE section_id = $1 FOR UPDATE', [sectionId])).rows[0];
  if (!locked) throw new NotFoundError(`Section ${sectionId} not found.`);

  const section = (
    await db.query(
      `SELECT sd.*,
              t.enrollment_open_date, t.enrollment_close_date, t.max_credits,
              (SELECT count(*) FROM enrollments e
                WHERE e.section_id = sd.section_id AND e.status = 'Enrolled') AS enrolled_count
       FROM v_section_details sd
       JOIN terms t ON t.term_code = sd.term_code
       WHERE sd.section_id = $1`,
      [sectionId],
    )
  ).rows[0];

  const prerequisites = (
    await db.query('SELECT prereq_course_code, min_mark FROM course_prerequisites WHERE course_code = $1 ORDER BY 1', [
      section.course_code,
    ])
  ).rows.map((r) => ({ courseCode: r.prereq_course_code, minMark: r.min_mark }));

  // Best graded mark per course in terms that started BEFORE this one
  // (retakes count; dropped enrollments do not).
  const completedCourses = (
    await db.query(
      `SELECT course_code, max(mark) AS best_mark
       FROM v_enrollment_details
       WHERE student_id = $1
         AND enrollment_status = 'Enrolled'
         AND mark IS NOT NULL
         AND term_start_date < $2
       GROUP BY course_code`,
      [studentId, section.term_start_date],
    )
  ).rows.map((r) => ({ courseCode: r.course_code, bestMark: r.best_mark }));

  const currentEnrollments = (
    await db.query(
      `SELECT section_id, course_code, section_code, credits, meeting_days, start_time, end_time
       FROM v_enrollment_details
       WHERE student_id = $1 AND term_code = $2 AND enrollment_status = 'Enrolled'
       ORDER BY course_code`,
      [studentId, section.term_code],
    )
  ).rows.map(toMeeting);

  return {
    asOf,
    student: { studentId: student.student_id, studentNumber: student.student_number.trim(), status: student.status },
    term: {
      termCode: section.term_code,
      enrollmentOpenDate: section.enrollment_open_date,
      enrollmentCloseDate: section.enrollment_close_date,
      maxCredits: section.max_credits,
    },
    section: { ...toMeeting(section), capacity: section.capacity, enrolledCount: section.enrolled_count },
    prerequisites,
    completedCourses,
    currentEnrollments,
  };
}

/** Enrolls a student in a section, or throws RuleViolationError listing every broken rule. */
export async function enrollStudent({ studentId, sectionId, operator, asOf = businessDate() }) {
  return withTransaction(
    async (db) => {
      const ctx = await loadEnrollmentContext(db, { studentId, sectionId, asOf });
      const result = validateEnrollment(ctx);
      if (!result.valid) throw new RuleViolationError(result.errors, 'Enrollment rejected.');

      const { rows } = await db.query(
        `INSERT INTO enrollments (student_id, section_id) VALUES ($1, $2) RETURNING *`,
        [studentId, sectionId],
      );
      return { enrollment: rows[0], section: ctx.section, term: ctx.term };
    },
    { operator },
  );
}

/** Drops an enrollment (kept as status 'Dropped'), or throws RuleViolationError. */
export async function dropEnrollment({ enrollmentId, operator, asOf = businessDate() }) {
  return withTransaction(
    async (db) => {
      const row = (
        await db.query(
          `SELECT e.enrollment_id, e.status, sd.course_code, sd.section_code, t.term_code, t.drop_deadline
           FROM enrollments e
           JOIN v_section_details sd ON sd.section_id = e.section_id
           JOIN terms t ON t.term_code = sd.term_code
           WHERE e.enrollment_id = $1
           FOR UPDATE OF e`,
          [enrollmentId],
        )
      ).rows[0];
      if (!row) throw new NotFoundError(`Enrollment ${enrollmentId} not found.`);

      const result = validateDrop({
        asOf,
        enrollment: { status: row.status, courseCode: row.course_code, sectionCode: row.section_code },
        term: { termCode: row.term_code, dropDeadline: row.drop_deadline },
      });
      if (!result.valid) throw new RuleViolationError(result.errors, 'Drop rejected.');

      const { rows } = await db.query(
        `UPDATE enrollments SET status = 'Dropped', dropped_at = now()
         WHERE enrollment_id = $1 RETURNING *`,
        [enrollmentId],
      );
      return { enrollment: rows[0] };
    },
    { operator },
  );
}
