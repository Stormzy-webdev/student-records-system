import { Router } from 'express';
import { query } from '../db.js';
import { parseTermCode } from '../lib/http.js';
import { businessDate } from '../lib/businessDate.js';

export const catalogRouter = Router();

// GET /api/terms  all terms, with flags derived from the business date
catalogRouter.get('/terms', async (_req, res) => {
  const asOf = businessDate();
  const { rows } = await query(
    `SELECT t.*,
            $1::date BETWEEN t.enrollment_open_date AND t.enrollment_close_date AS enrollment_open,
            t.end_date < $1::date AS ended
     FROM terms t ORDER BY t.start_date DESC`,
    [asOf],
  );
  res.json({ businessDate: asOf, terms: rows });
});

// GET /api/sections?term=  sections offered in a term with live seat counts
catalogRouter.get('/sections', async (req, res) => {
  const term = parseTermCode(req.query.term);
  const { rows } = await query(
    `SELECT sd.*,
            count(e.enrollment_id)::int AS enrolled,
            sd.capacity - count(e.enrollment_id)::int AS seats_available,
            (SELECT coalesce(string_agg(p.prereq_course_code, ', ' ORDER BY p.prereq_course_code), '')
               FROM course_prerequisites p WHERE p.course_code = sd.course_code) AS prerequisites
     FROM v_section_details sd
     LEFT JOIN enrollments e ON e.section_id = sd.section_id AND e.status = 'Enrolled'
     WHERE sd.term_code = $1
     GROUP BY sd.section_id, sd.term_code, sd.term_start_date, sd.course_code, sd.section_code, sd.course_title,
              sd.credits, sd.department_code, sd.course_effective_date, sd.capacity, sd.meeting_days,
              sd.start_time, sd.end_time, sd.venue, sd.lecturer
     ORDER BY sd.course_code, sd.section_code`,
    [term],
  );
  res.json({ sections: rows });
});
