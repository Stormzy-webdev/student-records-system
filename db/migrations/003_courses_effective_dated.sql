-- =============================================================================
-- 003  Course catalogue (EFFECTIVE-DATED) and prerequisites
-- -----------------------------------------------------------------------------
-- EFFECTIVE DATING
-- ----------------
-- A course's attributes change over time: credits get re-weighted, titles are
-- renamed, courses are retired. We must never overwrite the old values, because
-- a 2025 transcript has to keep showing the credits and title that applied in
-- 2025.
--
-- So instead of one row per course, the catalogue holds one row per course PER
-- CHANGE. The key is (course_code, effective_date):
--
--   course_code | effective_date | status   | credits | title
--   CSC211      | 2015-01-01     | Active   | 16      | Object-Oriented Programming
--   CSC211      | 2027-01-01     | Active   | 20      | Object-Oriented Programming
--
-- To find the version "in effect" on a date D, take the row with the greatest
-- effective_date <= D. Rows are never updated or deleted to change history; a
-- change is a new row with a later effective date, and retiring a course is a
-- new row with status = 'Inactive'.
--
-- Throughout this system D is the term's start_date, so every term sees the
-- catalogue exactly as it was when that term began. The lookup is written as
--   ... WHERE course_code = :code AND effective_date <= :d
--       ORDER BY effective_date DESC LIMIT 1
-- which the primary key index answers with a single backwards index probe.
-- =============================================================================

CREATE TABLE courses (
    course_code      varchar(6)   NOT NULL CHECK (course_code ~ '^[A-Z]{3}[0-9]{3}$'),
    effective_date   date         NOT NULL,
    status           varchar(8)   NOT NULL CHECK (status IN ('Active', 'Inactive')),
    department_code  varchar(4)   NOT NULL REFERENCES departments,
    title            varchar(100) NOT NULL CHECK (btrim(title) <> ''),
    credits          smallint     NOT NULL CHECK (credits BETWEEN 1 AND 60),
    description      text,

    PRIMARY KEY (course_code, effective_date)
);

COMMENT ON TABLE courses IS
    'Effective-dated course catalogue: one row per course per change. The row in effect '
    'on date D is the one with the greatest effective_date <= D. Never update history; insert a new row.';

-- Convenience function for ad-hoc queries and the API: the course version in
-- effect on a date (returns NULLs if the course did not exist yet).
CREATE FUNCTION course_as_of(p_course_code varchar, p_as_of date)
RETURNS courses
LANGUAGE sql STABLE
AS $$
    SELECT c.*
    FROM courses c
    WHERE c.course_code = p_course_code
      AND c.effective_date <= p_as_of
    ORDER BY c.effective_date DESC
    LIMIT 1
$$;

-- Prerequisites link course CODES, not course versions: "CSC211 requires
-- CSC112" stays true when CSC112 is re-weighted. min_mark defaults to the
-- university pass mark of 50%.
CREATE TABLE course_prerequisites (
    course_code         varchar(6)    NOT NULL,
    prereq_course_code  varchar(6)    NOT NULL,
    min_mark            numeric(5,2)  NOT NULL DEFAULT 50
                        CHECK (min_mark BETWEEN 0 AND 100),

    PRIMARY KEY (course_code, prereq_course_code),
    CONSTRAINT prereq_not_self CHECK (course_code <> prereq_course_code)
);

-- Because course_code alone is not unique in an effective-dated table, a normal
-- FOREIGN KEY cannot point at it. This trigger performs the equivalent check:
-- both codes must exist in the catalogue.
CREATE FUNCTION assert_prerequisite_courses_exist()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM courses WHERE course_code = NEW.course_code) THEN
        RAISE EXCEPTION 'Course % does not exist in the catalogue', NEW.course_code
            USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM courses WHERE course_code = NEW.prereq_course_code) THEN
        RAISE EXCEPTION 'Prerequisite course % does not exist in the catalogue', NEW.prereq_course_code
            USING ERRCODE = 'foreign_key_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER course_prerequisites_course_exists
    BEFORE INSERT OR UPDATE ON course_prerequisites
    FOR EACH ROW EXECUTE FUNCTION assert_prerequisite_courses_exist();

-- "Which courses need X?" lookups (reverse direction of the primary key).
CREATE INDEX course_prerequisites_prereq_idx ON course_prerequisites (prereq_course_code);

-- Catalogue as it stands today (one row per course), for browsing.
CREATE VIEW v_courses_current AS
SELECT DISTINCT ON (c.course_code) c.*
FROM courses c
WHERE c.effective_date <= current_date
ORDER BY c.course_code, c.effective_date DESC;
