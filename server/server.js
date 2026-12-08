// Local / long-running server entry point: `npm start` or `npm run dev:api`.
import app from './app.js';
import { closePool } from './db.js';

const port = Number(process.env.PORT ?? 3001);
const server = app.listen(port, () => {
  console.log(`Student Records API listening on http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => closePool().finally(() => process.exit(0)));
  });
}
