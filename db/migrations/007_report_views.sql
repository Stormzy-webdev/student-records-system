-- =============================================================================
-- 007  Report views
-- -----------------------------------------------------------------------------
-- Each operational report is a view, so the logic lives in SQL, can be queried
-- directly by anyone with database access, and the API only adds filtering,
-- ordering and CSV export. All of them build on the effective-dated
-- v_section_details / v_enrollment_details views from migration 004.
-- =============================================================================

-- Class list: who is enrolled (live enrollments only) in each section.
CREATE VIEW v_report_class_list AS
SELECT
    d.term_code,
    d.section_id,
    d.course_code,
    d.section_code,
    d.course_title,
    sd.lecturer,
    sd.venue,
    d.student_number,
    d.last_name,
    d.first_name,
    st.programme,
    d.enrolled_at
FROM v_enrollment_details d
JOIN v_section_details sd ON sd.section_id = d.section_id
JOIN students st          ON st.student_id = d.student_id
WHERE d.enrollment_status = 'Enrolled';

-- At-risk students: per term, anyone on academic probation (from the
-- end-of-term batch) OR who failed two or more courses. The failure count is
-- computed from grades directly, so it works even before the batch has run.
CREATE VIEW v_report_at_risk AS
WITH per_term AS (
    SELECT
        d.student_id,
        d.term_code,
        count(*) FILTER (WHERE d.passed = false)                                       AS courses_failed,
        string_agg(d.course_code, ', ' ORDER BY d.course_code) FILTER (WHERE d.passed = false) AS failed_courses
    FROM v_enrollment_details d
    WHERE d.enrollment_status = 'Enrolled'
    GROUP BY d.student_id, d.term_code
)
SELECT
    p.term_code,
    s.student_id,
    s.student_number,
    s.last_name,
    s.first_name,
    s.programme,
    s.status                    AS student_status,
    p.courses_failed,
    coalesce(p.failed_courses, '') AS failed_courses,
    tr.term_average,
    tr.cumulative_average,
    tr.academic_standing,
    concat_ws('; ',
        CASE WHEN tr.academic_standing = 'Academic Probation' THEN 'Academic probation' END,
        CASE WHEN p.courses_failed >= 2 THEN 'Failed ' || p.courses_failed || ' courses' END
    )                           AS risk_reasons
FROM per_term p
JOIN students s           ON s.student_id = p.student_id
LEFT JOIN term_results tr ON tr.student_id = p.student_id AND tr.term_code = p.term_code
WHERE tr.academic_standing = 'Academic Probation'
   OR p.courses_failed >= 2;

-- Course pass rates per term (all sections of a course combined; only graded
-- live enrollments count).
CREATE VIEW v_report_course_pass_rates AS
SELECT
    d.term_code,
    d.course_code,
    d.course_title,
    d.credits,
    count(*)                                         AS students_graded,
    count(*) FILTER (WHERE d.passed)                 AS passed,
    count(*) FILTER (WHERE NOT d.passed)             AS failed,
    round(100.0 * count(*) FILTER (WHERE d.passed) / count(*), 1) AS pass_rate_pct,
    round(avg(d.mark), 1)                            AS average_mark,
    min(d.mark)                                      AS lowest_mark,
    max(d.mark)                                      AS highest_mark
FROM v_enrollment_details d
WHERE d.enrollment_status = 'Enrolled'
  AND d.mark IS NOT NULL
GROUP BY d.term_code, d.course_code, d.course_title, d.credits;

-- Enrollment numbers against capacity for every section (including empty ones).
CREATE VIEW v_report_section_capacity AS
SELECT
    sd.term_code,
    sd.section_id,
    sd.course_code,
    sd.section_code,
    sd.course_title,
    sd.meeting_days,
    sd.start_time,
    sd.end_time,
    sd.lecturer,
    sd.capacity,
    count(e.enrollment_id)                                  AS enrolled,
    sd.capacity - count(e.enrollment_id)                    AS seats_available,
    round(100.0 * count(e.enrollment_id) / sd.capacity, 1)  AS fill_pct,
    CASE
        WHEN count(e.enrollment_id) >= sd.capacity       THEN 'Full'
        WHEN count(e.enrollment_id) >= 0.9 * sd.capacity THEN 'Nearly full'
        ELSE 'Open'
    END                                                     AS seat_status
FROM v_section_details sd
LEFT JOIN enrollments e ON e.section_id = sd.section_id AND e.status = 'Enrolled'
GROUP BY sd.term_code, sd.section_id, sd.course_code, sd.section_code, sd.course_title,
         sd.meeting_days, sd.start_time, sd.end_time, sd.lecturer, sd.capacity;
