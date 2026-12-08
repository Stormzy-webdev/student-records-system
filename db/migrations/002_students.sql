-- =============================================================================
-- 002  Students
-- -----------------------------------------------------------------------------
-- One row per person admitted to the university. A surrogate key (student_id)
-- is used for joins; the 7-digit student_number is the business key that
-- staff type into the search box, so it is UNIQUE and format-checked.
-- =============================================================================

-- Trigram matching lets "contains" name searches (ILIKE '%naid%') use an index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE students (
    student_id       serial       PRIMARY KEY,
    student_number   char(7)      NOT NULL UNIQUE
                     CHECK (student_number ~ '^[0-9]{7}$'),
    first_name       varchar(50)  NOT NULL CHECK (btrim(first_name) <> ''),
    last_name        varchar(50)  NOT NULL CHECK (btrim(last_name) <> ''),
    email            varchar(120) NOT NULL UNIQUE
                     CHECK (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    date_of_birth    date         NOT NULL CHECK (date_of_birth > DATE '1900-01-01'),
    programme        varchar(80)  NOT NULL,
    department_code  varchar(4)   NOT NULL REFERENCES departments,
    intake_year      smallint     NOT NULL CHECK (intake_year BETWEEN 1950 AND 2100),
    -- Only 'Active' students may enroll (enforced by the enrollment rules).
    status           varchar(10)  NOT NULL DEFAULT 'Active'
                     CHECK (status IN ('Active', 'Suspended', 'Withdrawn', 'Graduated')),
    created_at       timestamptz  NOT NULL DEFAULT now()
);

-- Name search: "first last" contains the search text, case-insensitive.
-- The same expression is used in the API query so the planner can use this index.
CREATE INDEX students_full_name_trgm_idx
    ON students USING gin ((lower(first_name || ' ' || last_name)) gin_trgm_ops);

CREATE INDEX students_department_idx ON students (department_code);
