-- =============================================================================
-- 006  Batch process tracking and term results
-- -----------------------------------------------------------------------------
-- batch_runs  : one row per execution of a batch process, the equivalent of a
--               process monitor entry (when it ran, who started it, how many rows
--               it processed, whether it succeeded, and any warnings or errors).
-- term_results: the output of the end-of-term process: each student's term
--               average, cumulative average and academic standing for a term.
-- =============================================================================

CREATE TABLE batch_runs (
    run_id          serial       PRIMARY KEY,
    process_name    varchar(30)  NOT NULL CHECK (process_name IN ('END_OF_TERM')),
    term_code       varchar(6)   NOT NULL REFERENCES terms,
    status          varchar(10)  NOT NULL DEFAULT 'Running'
                    CHECK (status IN ('Running', 'Success', 'Error')),
    triggered_by    varchar(60)  NOT NULL,          -- e.g. 'cli', 'registrar.web'
    started_at      timestamptz  NOT NULL DEFAULT clock_timestamp(),
    finished_at     timestamptz,
    rows_processed  integer      NOT NULL DEFAULT 0 CHECK (rows_processed >= 0),
    warnings        jsonb        NOT NULL DEFAULT '[]'::jsonb,  -- non-fatal issues
    error_message   text,                                       -- fatal error, if any

    CONSTRAINT batch_runs_finished_when_done CHECK ((status = 'Running') = (finished_at IS NULL)),
    CONSTRAINT batch_runs_error_has_message  CHECK (status <> 'Error' OR error_message IS NOT NULL),
    CONSTRAINT batch_runs_time_order         CHECK (finished_at IS NULL OR finished_at >= started_at)
);

-- Only one run of a given process for a given term may be in progress at a
-- time. A second concurrent start fails on this index instead of
-- double-processing.
CREATE UNIQUE INDEX batch_runs_one_running
    ON batch_runs (process_name, term_code)
    WHERE status = 'Running';

CREATE INDEX batch_runs_started_idx ON batch_runs (started_at DESC);

CREATE TABLE term_results (
    student_id          integer       NOT NULL REFERENCES students,
    term_code           varchar(6)    NOT NULL REFERENCES terms,
    credits_attempted   smallint      NOT NULL CHECK (credits_attempted > 0),
    credits_earned      smallint      NOT NULL CHECK (credits_earned >= 0),
    courses_failed      smallint      NOT NULL CHECK (courses_failed >= 0),
    term_average        numeric(5,2)  NOT NULL CHECK (term_average BETWEEN 0 AND 100),
    cumulative_average  numeric(5,2)  NOT NULL CHECK (cumulative_average BETWEEN 0 AND 100),
    academic_standing   varchar(20)   NOT NULL
                        CHECK (academic_standing IN ('Dean''s List', 'Good Standing', 'Academic Probation')),
    batch_run_id        integer       NOT NULL REFERENCES batch_runs,
    calculated_at       timestamptz   NOT NULL DEFAULT now(),

    PRIMARY KEY (student_id, term_code),
    CONSTRAINT term_results_earned_le_attempted CHECK (credits_earned <= credits_attempted)
);

CREATE INDEX term_results_term_standing_idx ON term_results (term_code, academic_standing);
