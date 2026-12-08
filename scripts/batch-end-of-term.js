// Command-line entry point for the end-of-term batch process, suitable for a
// scheduler (cron, a CI schedule, a job runner):
//
//   npm run batch:end-of-term -- --term=2026S2
//
// Exit code 0 on success, 1 on failure, so a scheduler can alert on errors.
import { runEndOfTerm, standingSummary } from '../server/batch/endOfTerm.js';
import { closePool } from '../server/db.js';
import { parseTermCode } from '../server/lib/http.js';

function arg(name) {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

async function main() {
  const termCode = parseTermCode(arg('term'));
  console.log(`END_OF_TERM  term=${termCode}  starting...`);

  const run = await runEndOfTerm({ termCode, triggeredBy: 'cli' });
  const seconds = ((new Date(run.finished_at) - new Date(run.started_at)) / 1000).toFixed(2);

  console.log(`Run #${run.run_id}  status=${run.status}  rows=${run.rows_processed}  duration=${seconds}s`);
  for (const w of run.warnings) console.log(`  warning: ${w}`);
  if (run.status === 'Success') {
    for (const [standing, n] of Object.entries(await standingSummary(termCode))) {
      console.log(`  ${standing.padEnd(20)} ${n}`);
    }
  } else {
    console.error(`  error: ${run.error_message}`);
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(`END_OF_TERM failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(closePool);
