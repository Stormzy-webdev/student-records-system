import { Router } from 'express';
import { query } from '../db.js';
import { NotFoundError } from '../lib/errors.js';
import { parseId, parseTermCode } from '../lib/http.js';

export const studentsRouter = Router();

// GET /api/students?q=  search by student number (prefix) or name (contains)
studentsRouter.get('/', async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);

  let where = 'TRUE';
  const params = [];
  if (/^\d+$/.test(q)) {
    params.push(`${escaped}%`);
    where = 's.student_number LIKE $1';
  } else if (q) {
    params.push(`%${escaped.toLowerCase()}%`);
    // Same expression as students_full_name_trgm_idx, so the index is usable.
    where = "lower(s.first_name || ' ' || s.last_name) LIKE $1";
  }

  const { rows } = await query(
    `SELECT s.student_id, s.student_number, s.first_name, s.last_name, s.programme, s.status, s.intake_year,
            tr.term_code AS latest_term, tr.academic_standing AS latest_standing, tr.cumulative_average
     FROM students s
     LEFT JOIN LATERAL (
       SELECT r.term_code, r.academic_standing, r.cumulative_average
       FROM term_results r JOIN terms t ON t.term_code = r.term_code
       WHERE r.student_id = s.student_id
       ORDER BY t.start_date DESC LIMIT 1
     ) tr ON true
     WHERE ${where}
     ORDER BY s.last_name, s.first_name
     LIMIT 25`,
    params,
  );
  res.json({ students: rows });
});

// GET /api/students/:id  student record: details, transcript, term results, audit trail
studentsRouter.get('/:id', async (req, res) => {
  const studentId = parseId(req.params.id, 'student id');

  const student = (
    await query(
      `SELECT s.*, d.department_name
       FROM students s JOIN departments d USING (department_code)
       WHERE s.student_id = $1`,
      [studentId],
    )
  ).rows[0];
  if (!student) throw new NotFoundError(`Student ${studentId} not found.`);

  const [enrollments, results, terms, audit] = await Promise.all([
    query(
      `SELECT enrollment_id, term_code, course_code, section_code, course_title, credits,
              enrollment_status, enrolled_at, dropped_at, mark, passed
       FROM v_enrollment_details
       WHERE student_id = $1
       ORDER BY term_start_date DESC, course_code`,
      [studentId],
    ),
    query('SELECT * FROM term_results WHERE student_id = $1', [studentId]),
    query('SELECT term_code, description, start_date FROM terms ORDER BY start_date DESC'),
    query(
      `SELECT a.audit_id, a.table_name, a.record_id, a.action, a.changed_by, a.changed_at,
              a.changed_columns, a.old_data, a.new_data,
              sd.course_code, sd.section_code, sd.term_code
       FROM audit_log a
       -- Enrollment rows are audited under their own id; grade rows carry
       -- their enrollment_id in the captured row data.
       JOIN enrollments e
              ON e.enrollment_id = CASE WHEN a.table_name = 'enrollments' THEN a.record_id
                                        ELSE (coalesce(a.new_data, a.old_data) ->> 'enrollment_id')::bigint END
       JOIN v_section_details sd ON sd.section_id = e.section_id
       WHERE a.table_name IN ('enrollments', 'grades') AND e.student_id = $1
       ORDER BY a.changed_at DESC, a.audit_id DESC
       LIMIT 50`,
      [studentId],
    ),
  ]);

  const resultByTerm = new Map(results.rows.map((r) => [r.term_code, r]));
  const transcript = terms.rows
    .map((t) => ({
      termCode: t.term_code,
      description: t.description,
      courses: enrollments.rows.filter((e) => e.term_code === t.term_code),
      result: resultByTerm.get(t.term_code) ?? null,
    }))
    .filter((t) => t.courses.length > 0);

  res.json({ student, transcript, audit: audit.rows });
});

// GET /api/students/:id/enrollments?term=  the student's enrollments in one term
studentsRouter.get('/:id/enrollments', async (req, res) => {
  const studentId = parseId(req.params.id, 'student id');
  const term = parseTermCode(req.query.term);
  const { rows } = await query(
    `SELECT enrollment_id, section_id, course_code, section_code, course_title, credits,
            meeting_days, start_time, end_time, enrollment_status, enrolled_at, dropped_at, mark
     FROM v_enrollment_details
     WHERE student_id = $1 AND term_code = $2
     ORDER BY enrollment_status DESC, course_code`,
    [studentId, term],
  );
  res.json({ enrollments: rows });
});
