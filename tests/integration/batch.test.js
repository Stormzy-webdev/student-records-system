// End-of-term batch against PostgreSQL: results, idempotency, transactional
// rollback, run tracking and single-instance protection.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { runEndOfTerm, academicStanding } from '../../server/batch/endOfTerm.js';
import { createApp } from '../../server/app.js';
import { query, closePool } from '../../server/db.js';
import { hasTestDatabase, resetDatabase, one, all } from './helpers.js';

const TERM = '2026S2';
const ASOF = '2026-12-08';

const results = () =>
  all(
    `SELECT student_id, credits_attempted, credits_earned, courses_failed, term_average,
            cumulative_average, academic_standing
     FROM term_results WHERE term_code = $1 ORDER BY student_id`,
    [TERM],
  );

describe.skipIf(!hasTestDatabase)('end-of-term batch (PostgreSQL)', () => {
  beforeAll(resetDatabase);
  afterAll(closePool);

  it('seed processed the historical terms but not 2026S2', async () => {
    const rows = await all('SELECT term_code, count(*)::int AS n FROM term_results GROUP BY 1 ORDER BY 1');
    expect(rows.map((r) => r.term_code)).toEqual(['2025S1', '2025S2', '2026S1']);
  });

  it('calculates results for every student graded in the term and records a successful run', async () => {
    const run = await runEndOfTerm({ termCode: TERM, triggeredBy: 'test', asOf: ASOF });
    expect(run.status).toBe('Success');
    expect(run.finished_at).not.toBeNull();
    expect(run.error_message).toBeNull();

    const { graded } = await one(
      "SELECT count(DISTINCT student_id)::int AS graded FROM v_enrollment_details WHERE term_code = $1 AND mark IS NOT NULL AND enrollment_status = 'Enrolled'",
      [TERM],
    );
    expect(run.rows_processed).toBe(graded);
    expect(await results()).toHaveLength(graded);
  });

  it('warns about enrollments with no final mark', async () => {
    const run = await one("SELECT * FROM batch_runs WHERE term_code = $1 AND status = 'Success' ORDER BY run_id DESC LIMIT 1", [TERM]);
    expect(run.warnings).toHaveLength(1);
    expect(run.warnings[0]).toMatch(/no final mark for MAT112 A; excluded from averages/);
  });

  it('matches an independent calculation using effective-dated credits', async () => {
    // Pick a 2025-intake student: their history includes CSC111 at its old 12-credit weighting.
    const { student_id } = await one(
      "SELECT student_id FROM v_enrollment_details WHERE course_code = 'CSC111' AND term_code = '2025S1' AND mark IS NOT NULL LIMIT 1",
    );
    const rows = await all(
      "SELECT term_code, term_start_date, mark, credits FROM v_enrollment_details WHERE student_id = $1 AND mark IS NOT NULL AND enrollment_status = 'Enrolled'",
      [student_id],
    );
    const weighted = (rs) => Math.round((rs.reduce((s, r) => s + r.mark * r.credits, 0) / rs.reduce((s, r) => s + r.credits, 0)) * 100) / 100;
    const termRows = rows.filter((r) => r.term_code === TERM);
    const target = termRows[0].term_start_date;

    const result = await one('SELECT * FROM term_results WHERE student_id = $1 AND term_code = $2', [student_id, TERM]);
    expect(result.term_average).toBeCloseTo(weighted(termRows), 2);
    expect(result.cumulative_average).toBeCloseTo(weighted(rows.filter((r) => r.term_start_date <= target)), 2);
    expect(result.academic_standing).toBe(academicStanding(result.term_average));
    expect(rows.find((r) => r.term_code === '2025S1' && r.credits === 12)).toBeDefined();
  });

  it('assigns all three standings across the cohort', async () => {
    const standings = await all('SELECT DISTINCT academic_standing FROM term_results ORDER BY 1');
    expect(standings.map((r) => r.academic_standing)).toEqual(['Academic Probation', "Dean's List", 'Good Standing']);
  });

  it('is idempotent: re-running produces identical results and a second run record', async () => {
    const before = await results();
    const run = await runEndOfTerm({ termCode: TERM, triggeredBy: 'test', asOf: ASOF });
    expect(run.status).toBe('Success');
    expect(await results()).toEqual(before);
    const { runs } = await one("SELECT count(*)::int AS runs FROM batch_runs WHERE term_code = $1 AND status = 'Success'", [TERM]);
    expect(runs).toBe(2);
  });

  it('picks up corrected marks on a re-run', async () => {
    const { enrollment_id, student_id } = await one(
      "SELECT enrollment_id, student_id FROM v_enrollment_details WHERE term_code = $1 AND mark IS NOT NULL AND mark < 90 LIMIT 1",
      [TERM],
    );
    const before = await one('SELECT term_average FROM term_results WHERE student_id = $1 AND term_code = $2', [student_id, TERM]);
    await query('UPDATE grades SET mark = mark + 10 WHERE enrollment_id = $1', [enrollment_id]);
    await runEndOfTerm({ termCode: TERM, triggeredBy: 'test', asOf: ASOF });
    const after = await one('SELECT term_average FROM term_results WHERE student_id = $1 AND term_code = $2', [student_id, TERM]);
    expect(after.term_average).toBeGreaterThan(before.term_average);
  });

  it('rolls back completely when processing fails, keeping the previous results', async () => {
    const before = await results();
    // Make every insert fail after the DELETE has already run inside the transaction.
    await query('ALTER TABLE term_results ADD CONSTRAINT test_force_failure CHECK (term_average < 0) NOT VALID');
    try {
      const run = await runEndOfTerm({ termCode: TERM, triggeredBy: 'test', asOf: ASOF });
      expect(run.status).toBe('Error');
      expect(run.error_message).toMatch(/test_force_failure/);
      expect(run.rows_processed).toBe(0);
    } finally {
      await query('ALTER TABLE term_results DROP CONSTRAINT test_force_failure');
    }
    expect(await results()).toEqual(before);
  });

  it('refuses to process a term that has not ended and records the failed run', async () => {
    const run = await runEndOfTerm({ termCode: '2027S1', triggeredBy: 'test', asOf: ASOF });
    expect(run.status).toBe('Error');
    expect(run.error_message).toMatch(/has not ended yet/);
    const { n } = await one("SELECT count(*)::int AS n FROM term_results WHERE term_code = '2027S1'");
    expect(n).toBe(0);
  });

  it('allows only one running instance per term', async () => {
    await query("INSERT INTO batch_runs (process_name, term_code, triggered_by) VALUES ('END_OF_TERM', $1, 'other-session')", [TERM]);
    await expect(runEndOfTerm({ termCode: TERM, triggeredBy: 'test', asOf: ASOF })).rejects.toThrow(/already running/);
    await query("UPDATE batch_runs SET status = 'Error', finished_at = clock_timestamp(), error_message = 'test cleanup' WHERE status = 'Running'");
  });

  it('recovers a run abandoned by a crashed process', async () => {
    await query(
      "INSERT INTO batch_runs (process_name, term_code, triggered_by, started_at) VALUES ('END_OF_TERM', $1, 'crashed', now() - interval '1 hour')",
      [TERM],
    );
    const run = await runEndOfTerm({ termCode: TERM, triggeredBy: 'test', asOf: ASOF });
    expect(run.status).toBe('Success');
    const abandoned = await one("SELECT * FROM batch_runs WHERE triggered_by = 'crashed'");
    expect(abandoned).toMatchObject({ status: 'Error', error_message: expect.stringMatching(/Abandoned/) });
  });

  it('can be triggered over HTTP and lists run history', async () => {
    const app = createApp();
    const res = await request(app).post('/api/batch/end-of-term').set('X-Operator', 'ui.tester').send({ term: TERM }).expect(201);
    expect(res.body.run).toMatchObject({ status: 'Success', triggered_by: 'ui.tester' });
    expect(Object.keys(res.body.summary).length).toBeGreaterThan(0);

    await request(app).post('/api/batch/end-of-term').send({ term: '2027S1' }).expect(422);
    await request(app).post('/api/batch/end-of-term').send({ term: '1999S1' }).expect(404);

    const history = await request(app).get('/api/batch/runs').expect(200);
    expect(history.body.runs[0].term_code).toBe('2027S1');
    expect(history.body.runs[0].status).toBe('Error');
  });
});
