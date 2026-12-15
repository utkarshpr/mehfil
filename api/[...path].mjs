// Vercel serverless entry: every /api/* request is handled by the shared API in lib/app.mjs.
import { handleApi } from '../lib/app.mjs';
export default function handler(req, res) { return handleApi(req, res); }
