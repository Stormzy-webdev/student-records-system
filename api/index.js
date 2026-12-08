// Vercel serverless entry point: the whole Express API runs as one function.
// vercel.json rewrites /api/* here; Express routes on the original path.
export { default } from '../server/app.js';
