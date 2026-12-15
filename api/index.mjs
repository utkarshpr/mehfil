// Vercel serverless entry. vercel.json rewrites every /api/* request here (the original path arrives
// either as req.url or as ?path=), and lib/app.mjs handles it.
import { handleApi } from '../lib/app.mjs';
export default function handler(req, res) { return handleApi(req, res); }
