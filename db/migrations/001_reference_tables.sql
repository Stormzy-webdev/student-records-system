-- =============================================================================
-- 001  Reference tables: departments and terms
-- -----------------------------------------------------------------------------
-- These are the "setup" tables every other record hangs off. They change rarely
-- and are maintained by the registrar's office, not by students.
-- =============================================================================

-- Academic departments. A small lookup table so department codes on courses and
-- students are validated by a foreign key instead of free text.
CREATE TABLE departments (
    department_code  varchar(4)   PRIMARY KEY
                     CHECK (department_code ~ '^[A-Z]{2,4}$'),
    department_name  varchar(80)  NOT NULL UNIQUE,
    faculty          varchar(80)  NOT NULL
);

-- Academic terms (semesters). term_code is a natural key such as '2026S2'
-- (year + semester) because registrars, reports and the batch CLI all refer to
-- terms that way.
--
-- The date columns drive the business rules:
--   * enrollment is allowed only between enrollment_open_date and
--     enrollment_close_date (inclusive)
--   * a course may be dropped only on or before drop_deadline
--   * end-of-term processing may only run after end_date
-- max_credits is the per-term credit-load ceiling used by the enrollment rules.
CREATE TABLE terms (
    term_code              varchar(6)   PRIMARY KEY
                           CHECK (term_code ~ '^[0-9]{4}S[12]$'),
    description            varchar(40)  NOT NULL,
    start_date             date         NOT NULL,
    end_date               date         NOT NULL,
    enrollment_open_date   date         NOT NULL,
    enrollment_close_date  date         NOT NULL,
    drop_deadline          date         NOT NULL,
    max_credits            smallint     NOT NULL DEFAULT 72
                           CHECK (max_credits BETWEEN 1 AND 200),

    CONSTRAINT terms_dates_ordered      CHECK (start_date < end_date),
    CONSTRAINT terms_enrollment_window  CHECK (enrollment_open_date <= enrollment_close_date
                                               AND enrollment_close_date <= end_date),
    CONSTRAINT terms_drop_within_term   CHECK (drop_deadline BETWEEN start_date AND end_date)
);

-- Terms are almost always looked up "in date order" (cumulative averages,
-- prerequisite history), so index the start date.
CREATE INDEX terms_start_date_idx ON terms (start_date);
