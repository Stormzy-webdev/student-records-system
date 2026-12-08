import { Router } from 'express';
import { query } from '../db.js';
import { runEndOfTerm, standingSummary } from '../batch/endOfTerm.js';
import { parseTermCode, operatorOf } from '../lib/http.js';

export const batchRouter = Router();

// POST /api/batch/end-of-term  { term }
// 201 when the run succeeded, 422 when it ran and failed (the run record is
// returned either way), 409 if a run for the term is already in progress.
batchRouter.post('/end-of-term', async (req, res) => {
  const termCode = parseTermCode(req.body?.term);
  const run = await runEndOfTerm({ termCode, triggeredBy: operatorOf(req) });
  const summary = run.status === 'Success' ? await standingSummary(termCode) : {};
  res.status(run.status === 'Success' ? 201 : 422).json({ run, summary });
});

// GET /api/batch/runs  most recent runs first (the "process monitor")
batchRouter.get('/runs', async (_req, res) => {
  const { rows } = await query(
    `SELECT *, extract(epoch FROM finished_at - started_at)::float AS duration_seconds
     FROM batch_runs ORDER BY started_at DESC, run_id DESC LIMIT 50`,
  );
  res.json({ runs: rows });
});
