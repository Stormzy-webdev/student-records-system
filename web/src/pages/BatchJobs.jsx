// End-of-term batch: run it for a term and watch the run history (the
// process monitor).
import { useState } from 'react';
import { api } from '../api.js';
import { useAsync, useTerms } from '../hooks.js';
import { Badge, Card, Empty, ErrorMessage, PageHeader } from '../components/ui.jsx';
import { dateTime } from '../format.js';

function RunResult({ result }) {
  const { run, summary } = result;
  return (
    <div className={`alert ${run.status === 'Success' ? 'alert-success' : 'alert-error'} run-result`} role="status">
      <strong>
        Run #{run.run_id} · {run.term_code} · {run.status}
      </strong>
      {run.status === 'Success' ? (
        <>
          <p>
            Processed {run.rows_processed} students.{' '}
            {Object.entries(summary)
              .map(([standing, n]) => `${standing}: ${n}`)
              .join(' · ')}
          </p>
          {run.warnings.length > 0 && (
            <ul>
              {run.warnings.map((w) => (
                <li key={w}>Warning: {w}</li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p>{run.error_message}</p>
      )}
    </div>
  );
}

export default function BatchJobs() {
  const { terms, businessDate } = useTerms();
  const ended = terms.filter((t) => t.ended);
  const [term, setTerm] = useState(ended[0]?.term_code ?? terms[0]?.term_code);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const runs = useAsync(() => api.batchRuns(), []);

  async function run() {
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      setResult(await api.runEndOfTerm(term));
    } catch (err) {
      // 422: the run happened and failed; the run record is in the body.
      if (err.body?.run) setResult(err.body);
      else setError(err);
    } finally {
      setRunning(false);
      runs.reload();
    }
  }

  return (
    <>
      <PageHeader
        title="End-of-term batch"
        subtitle="Calculates term and cumulative averages and assigns academic standing. Safe to re-run: each run replaces the term's results in one transaction."
      />

      <Card title="Run end-of-term processing">
        <div className="run-form">
          <label className="field" htmlFor="batch-term">
            <span>Term</span>
            <select id="batch-term" value={term} onChange={(e) => setTerm(e.target.value)}>
              {terms.map((t) => (
                <option key={t.term_code} value={t.term_code}>
                  {t.term_code} · {t.description} {t.ended ? '' : '(not ended)'}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" onClick={run} disabled={running || !term}>
            {running ? 'Running…' : 'Run now'}
          </button>
          <p className="muted small">
            Standing rules: Dean's List at a term average of 75%+, Academic Probation below 50%, otherwise Good
            Standing. Only terms that ended before the business date ({businessDate}) can be processed. CLI equivalent:{' '}
            <code>npm run batch:end-of-term -- --term={term}</code>
          </p>
        </div>
        {result && <RunResult result={result} />}
        <ErrorMessage error={error} />
      </Card>

      <Card
        title="Run history"
        actions={
          <button className="btn btn-sm" onClick={runs.reload}>
            Refresh
          </button>
        }
      >
        <ErrorMessage error={runs.error} />
        {runs.data && runs.data.runs.length === 0 && <Empty>No runs yet.</Empty>}
        {runs.data && runs.data.runs.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="num">Run</th>
                  <th>Process</th>
                  <th>Term</th>
                  <th>Status</th>
                  <th>Triggered by</th>
                  <th>Started</th>
                  <th className="num">Duration</th>
                  <th className="num">Rows</th>
                  <th>Warnings / error</th>
                </tr>
              </thead>
              <tbody>
                {runs.data.runs.map((r) => (
                  <tr key={r.run_id}>
                    <td className="num mono">{r.run_id}</td>
                    <td className="mono small">{r.process_name}</td>
                    <td>{r.term_code}</td>
                    <td>
                      <Badge>{r.status}</Badge>
                    </td>
                    <td className="mono small">{r.triggered_by}</td>
                    <td className="nowrap">{dateTime(r.started_at)}</td>
                    <td className="num">{r.duration_seconds === null ? '—' : `${r.duration_seconds.toFixed(2)}s`}</td>
                    <td className="num">{r.rows_processed}</td>
                    <td className="small">
                      {r.error_message ? (
                        <span className="text-red">{r.error_message}</span>
                      ) : r.warnings.length ? (
                        <details>
                          <summary>{r.warnings.length} warning(s)</summary>
                          <ul>
                            {r.warnings.map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        </details>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
