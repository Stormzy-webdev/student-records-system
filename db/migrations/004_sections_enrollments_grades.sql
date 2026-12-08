-- =============================================================================
-- 004  Class sections, enrollments and grades
-- -----------------------------------------------------------------------------
-- course (catalogue)  ->  class_section (an offering of a course in a term,
-- with a timetable slot and a capacity)  ->  enrollment (a student in a
-- section)  ->  grade (the final mark for that enrollment).
-- =============================================================================

-- A scheduled offering of a course in a term. A course can have several
-- sections in one term (A, B, ...) at different times.
--
-- meeting_days uses the registrar convention M T W R F (R = Thursday), always
-- in weekday order, e.g. 'MW' or 'TR'. The CHECK enforces that ordering so
-- 'WM' cannot sneak in, which keeps timetable-clash checks simple.
CREATE TABLE class_sections (
    section_id    serial       PRIMARY KEY,
    term_code     varchar(6)   NOT NULL REFERENCES terms,
    course_code   varchar(6)   NOT NULL,
    section_code  varchar(3)   NOT NULL CHECK (section_code ~ '^[A-Z][0-9]?$'),
    capacity      smallint     NOT NULL CHECK (capacity BETWEEN 1 AND 500),
    meeting_days  varchar(5)   NOT NULL
                  CHECK (meeting_days ~ '^M?T?W?R?F?$' AND meeting_days <> ''),
    start_time    time         NOT NULL,
    end_time      time         NOT NULL,
    venue         varchar(40)  NOT NULL,
    lecturer      varchar(80)  NOT NULL,

    CONSTRAINT class_sections_unique_per_term UNIQUE (term_code, course_code, section_code),
    CONSTRAINT class_sections_time_order      CHECK (start_time < end_time),
    CONSTRAINT class_sections_teaching_hours  CHECK (start_time >= TIME '07:00' AND end_time <= TIME '22:00')
);

CREATE INDEX class_sections_course_term_idx ON class_sections (course_code, term_code);

-- A section may only be scheduled for a course that is ACTIVE in the catalogue
-- version in effect when the term starts (see the effective-dating notes in
-- migration 003). This is the foreign key effective dating cannot express.
CREATE FUNCTION assert_section_course_offered()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_term_start date;
    v_status     varchar;
BEGIN
    SELECT start_date INTO v_term_start FROM terms WHERE term_code = NEW.term_code;

    SELECT c.status INTO v_status
    FROM courses c
    WHERE c.course_code = NEW.course_code
      AND c.effective_date <= v_term_start
    ORDER BY c.effective_date DESC
    LIMIT 1;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Course % is not in the catalogue for term % (no version effective by %)',
            NEW.course_code, NEW.term_code, v_term_start
            USING ERRCODE = 'foreign_key_violation';
    ELSIF v_status <> 'Active' THEN
        RAISE EXCEPTION 'Course % is inactive for term % and cannot be scheduled',
            NEW.course_code, NEW.term_code
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER class_sections_course_offered
    BEFORE INSERT OR UPDATE OF course_code, term_code ON class_sections
    FOR EACH ROW EXECUTE FUNCTION assert_section_course_offered();

-- A student's place in a section. Dropping keeps the row (status 'Dropped' plus
-- a dropped_at timestamp) so the history stays visible; nothing is deleted.
CREATE TABLE enrollments (
    enrollment_id  serial       PRIMARY KEY,
    student_id     integer      NOT NULL REFERENCES students,
    section_id     integer      NOT NULL REFERENCES class_sections,
    status         varchar(8)   NOT NULL DEFAULT 'Enrolled'
                   CHECK (status IN ('Enrolled', 'Dropped')),
    enrolled_at    timestamptz  NOT NULL DEFAULT now(),
    dropped_at     timestamptz,

    -- dropped_at is filled in exactly when the enrollment is dropped.
    CONSTRAINT enrollments_dropped_consistent CHECK ((status = 'Dropped') = (dropped_at IS NOT NULL)),
    CONSTRAINT enrollments_drop_after_enroll  CHECK (dropped_at IS NULL OR dropped_at >= enrolled_at)
);

-- At most one LIVE enrollment per student per section. Dropped rows are
-- excluded, so a student can drop and later re-enroll.
CREATE UNIQUE INDEX enrollments_one_live_per_section
    ON enrollments (student_id, section_id)
    WHERE status = 'Enrolled';

-- Seat counts (capacity rule, capacity report) only count live enrollments.
CREATE INDEX enrollments_live_by_section_idx
    ON enrollments (section_id)
    WHERE status = 'Enrolled';

CREATE INDEX enrollments_student_idx ON enrollments (student_id);

-- One final mark per enrollment. `passed` is a generated column so the pass
-- mark is defined in exactly one place in the database.
CREATE TABLE grades (
    grade_id       serial        PRIMARY KEY,
    enrollment_id  integer       NOT NULL UNIQUE REFERENCES enrollments,
    mark           numeric(5,2)  NOT NULL CHECK (mark BETWEEN 0 AND 100),
    passed         boolean       GENERATED ALWAYS AS (mark >= 50) STORED,
    graded_at      timestamptz   NOT NULL DEFAULT now(),
    graded_by      varchar(60)   NOT NULL
);

-- -----------------------------------------------------------------------------
-- Views that resolve the effective-dated course version for each section.
-- Everything else (transcripts, rules, batch, reports) reads through these, so
-- the effective-dating lookup is written once.
-- -----------------------------------------------------------------------------

-- A section together with the course version in effect at its term's start.
CREATE VIEW v_section_details AS
SELECT
    s.section_id,
    s.term_code,
    t.start_date        AS term_start_date,
    s.course_code,
    s.section_code,
    c.title             AS course_title,
    c.credits,
    c.department_code,
    c.effective_date    AS course_effective_date,
    s.capacity,
    s.meeting_days,
    s.start_time,
    s.end_time,
    s.venue,
    s.lecturer
FROM class_sections s
JOIN terms t ON t.term_code = s.term_code
JOIN LATERAL (
    SELECT c.*
    FROM courses c
    WHERE c.course_code = s.course_code
      AND c.effective_date <= t.start_date
    ORDER BY c.effective_date DESC
    LIMIT 1
) c ON true;

-- Every enrollment with its student, section, effective course version and
-- grade (if any).
CREATE VIEW v_enrollment_details AS
SELECT
    e.enrollment_id,
    e.student_id,
    st.student_number,
    st.first_name,
    st.last_name,
    e.status            AS enrollment_status,
    e.enrolled_at,
    e.dropped_at,
    sd.section_id,
    sd.term_code,
    sd.term_start_date,
    sd.course_code,
    sd.section_code,
    sd.course_title,
    sd.credits,
    sd.meeting_days,
    sd.start_time,
    sd.end_time,
    g.mark,
    g.passed,
    g.graded_at
FROM enrollments e
JOIN students st          ON st.student_id = e.student_id
JOIN v_section_details sd ON sd.section_id = e.section_id
LEFT JOIN grades g        ON g.enrollment_id = e.enrollment_id;
