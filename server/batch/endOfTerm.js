// =============================================================================
// End-of-term batch process
// -----------------------------------------------------------------------------
// For one term, calculates each student's:
//   * term average        credit-weighted mean of the term's final marks
//   * cumulative average  credit-weighted mean of all final marks up to and
//                         including the term
//   * academic standing   Dean's List (term average >= 75)
//                         Academic Probation (term average < 50)
//                         Good Standing (otherwise)
// and writes them to term_results.
//
// Credits come from the course version in effect for each term (see
// v_section_details), so a course re-weighted in 2026 still counts with its
// 2025 credits on a 2025 enrollment.
//
// How a run works (like a scheduled process with a process monitor):
//   1. A batch_runs row is created with status 'Running' and committed
//      straight away, so the run is visible while it executes. A partial
//      unique index allows only one running instance per term.
//   2. All calculation and writing happens in ONE transaction: delete the
//      term's existing results, then insert fresh ones. Re-running therefore
//      gives the same result (idempotent), and a failure rolls back to the
//      previous results.
//   3. The batch_runs row is finished as 'Success' (rows processed, warnings)
//      or 'Error' (message). The run is recorded even when processing fails.
// =============================================================================
import { query, withTransaction } from '../db.js';
import { AppError, NotFoundError } from '../lib/errors.js';
import { businessDate } from '../lib/businessDate.js';

export const PROCESS_NAME = 'END_OF_TERM';
export const DEANS_LIST_MIN = 75;
export const PROBATION_BELOW = 50;
// A run still 'Running' after this long is treated as crashed.
const STALE_AFTER = '15 minutes';

/** The standing rule, also used (in SQL form) by the batch. */
export function academicStanding(termAverage) {
  if (termAverage >= DEANS_LIST_MIN) return "Dean's List";
  if (termAverage < PROBATION_BELOW) return 'Academic Probation';
  return 'Good Standing';
}

const CALCULATE_TERM_RESULTS = `
  WITH graded AS (
      -- Every live, graded enrollment with its effective-dated credits.
      SELECT d.student_id, d.term_code, d.term_start_date, d.mark, d.passed, d.credits
      FROM v_enrollment_details d
      WHERE d.enrollment_status = 'Enrolled'
        AND d.mark IS NOT NULL
  ),
  target AS (
      SELECT start_date FROM terms WHERE term_code = $1
  ),
  term_totals AS (
      SELECT student_id,
             sum(credits)                                      AS credits_attempted,
             coalesce(sum(credits) FILTER (WHERE passed), 0)  AS credits_earned,
             count(*) FILTER (WHERE NOT passed)               AS courses_failed,
             round(sum(mark * credits) / sum(credits), 2)     AS term_average
      FROM graded
      WHERE term_code = $1
      GROUP BY student_id
  ),
  cumulative AS (
      SELECT g.student_id,
             round(sum(g.mark * g.credits) / sum(g.credits), 2) AS cumulative_average
      FROM graded g, target
      WHERE g.term_start_date <= target.start_date
      GROUP BY g.student_id
  )
  INSERT INTO term_results (student_id, term_code, credits_attempted, credits_earned, courses_failed,
                            term_average, cumulative_average, academic_standing, batch_run_id)
  SELECT t.student_id, $1, t.credits_attempted, t.credits_earned, t.courses_failed,
         t.term_average, c.cumulative_average,
         CASE WHEN t.term_average >= $3 THEN 'Dean''s List'
              WHEN t.term_average <  $4 THEN 'Academic Probation'
              ELSE 'Good Standing' END,
         $2
  FROM term_totals t
  JOIN cumulative c USING (student_id)`;

async function finishRun(runId, { status, rowsProcessed = 0, warnings = [], errorMessage = null }) {
  const { rows } = await query(
    `UPDATE batch_runs
        SET status = $2, finished_at = clock_timestamp(), rows_processed = $3,
            warnings = $4::jsonb, error_message = $5
      WHERE run_id = $1
      RETURNING *`,
    [runId, status, rowsProcessed, JSON.stringify(warnings), errorMessage],
  );
  return rows[0];
}

/**
 * Runs end-of-term processing for a term and returns the finished batch_runs
 * row (status 'Success' or 'Error'). Throws only if the run could not start
 * (unknown term, or another run for the term is in progress).
 */
export async function runEndOfTerm({ termCode, triggeredBy, asOf = businessDate() }) {
  const term = (await query('SELECT * FROM terms WHERE term_code = $1', [termCode])).rows[0];
  if (!term) throw new NotFoundError(`Term ${termCode} not found.`);

  // Release any run left 'Running' by a crashed process.
  await query(
    `UPDATE batch_runs
        SET status = 'Error', finished_at = clock_timestamp(),
            error_message = 'Abandoned: the process stopped without finishing.'
      WHERE process_name = $1 AND term_code = $2 AND status = 'Running'
        AND started_at < now() - $3::interval`,
    [PROCESS_NAME, termCode, STALE_AFTER],
  );

  let run;
  try {
    run = (
      await query(
        `INSERT INTO batch_runs (process_name, term_code, triggered_by) VALUES ($1, $2, $3) RETURNING *`,
        [PROCESS_NAME, termCode, triggeredBy],
      )
    ).rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(409, `End-of-term processing for ${termCode} is already running.`);
    }
    throw err;
  }

  try {
    if (term.end_date >= asOf) {
      throw new Error(`Term ${termCode} has not ended yet (ends ${term.end_date}); end-of-term processing is not allowed.`);
    }

    const { rowsProcessed, warnings } = await withTransaction(
      async (db) => {
        const missing = await db.query(
          `SELECT student_number, course_code, section_code
           FROM v_enrollment_details
           WHERE term_code = $1 AND enrollment_status = 'Enrolled' AND mark IS NULL
           ORDER BY student_number, course_code`,
          [termCode],
        );
        await db.query('DELETE FROM term_results WHERE term_code = $1', [termCode]);
        const inserted = await db.query(CALCULATE_TERM_RESULTS, [termCode, run.run_id, DEANS_LIST_MIN, PROBATION_BELOW]);
        return {
          rowsProcessed: inserted.rowCount,
          warnings: missing.rows.map(
            (r) => `Student ${r.student_number.trim()}: no final mark for ${r.course_code} ${r.section_code}; excluded from averages.`,
          ),
        };
      },
      { operator: `batch:${PROCESS_NAME}` },
    );

    return await finishRun(run.run_id, { status: 'Success', rowsProcessed, warnings });
  } catch (err) {
    return finishRun(run.run_id, { status: 'Error', errorMessage: err.message });
  }
}

/** Standing counts for a term, for run summaries. */
export async function standingSummary(termCode) {
  const { rows } = await query(
    `SELECT academic_standing, count(*)::int AS students
     FROM term_results WHERE term_code = $1
     GROUP BY academic_standing ORDER BY academic_standing`,
    [termCode],
  );
  return Object.fromEntries(rows.map((r) => [r.academic_standing, r.students]));
}
