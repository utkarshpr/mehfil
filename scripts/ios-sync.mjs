// Point the iOS app at a Mehfil server, build the web assets and copy them into the Xcode project.
//   npm run ios:sync -- https://your-app.vercel.app
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../capacitor.config.json', import.meta.url);
const config = JSON.parse(readFileSync(file, 'utf8'));
const url = (process.argv[2] || config.server?.url || '').replace(/\/+$/, '');
const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);
if (!local && !/^https:\/\/[a-z0-9.-]+$/i.test(url)) { console.error('Give the address of your deployed site, e.g.  npm run ios:sync -- https://your-app.vercel.app'); process.exit(1); }
config.server = { url, errorPath: 'offline.html', ...(local ? { cleartext: true } : {}) };
writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
execSync('npx vite build && npx cap sync ios', { stdio: 'inherit' });
console.log(`\niOS app now loads ${url}${local ? '  (simulator only — run `npm start` too)' : ''}`);
