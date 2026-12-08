// The Express application. server.js runs it as a long-lived server; on
// Vercel, api/index.js exports it as a serverless function.
import express from 'express';
import { AppError } from './lib/errors.js';
import { query } from './db.js';
import { catalogRouter } from './routes/catalog.js';
import { studentsRouter } from './routes/students.js';
import { enrollmentsRouter } from './routes/enrollments.js';
import { batchRouter } from './routes/batch.js';
import { reportsRouter } from './routes/reports.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));

  app.get('/api/health', async (_req, res) => {
    await query('SELECT 1');
    res.json({ status: 'ok' });
  });

  app.use('/api', catalogRouter);
  app.use('/api/students', studentsRouter);
  app.use('/api/enrollments', enrollmentsRouter);
  app.use('/api/batch', batchRouter);
  app.use('/api/reports', reportsRouter);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  // Errors: known application errors carry their own status and message;
  // anything else is logged and reported as a generic 500.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message, ...err.details });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body is not valid JSON.' });
    }
    // A database constraint rejected the change (the last line of defence
    // behind the business rules).
    if (err.code?.startsWith?.('23')) {
      return res.status(409).json({ error: 'The change conflicts with existing data.', detail: err.detail ?? err.message });
    }
    console.error(err);
    return res.status(500).json({ error: 'Unexpected server error.' });
  });

  return app;
}

export default createApp();
