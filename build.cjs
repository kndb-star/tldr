const fs = require('node:fs');
const path = require('node:path');

// Set DATA_API_URL in Render. Locally --local-env reads only this public entry.
let dataApiUrl = process.env.DATA_API_URL || '';
const root = __dirname;
const web = path.join(root, 'web');
if (!dataApiUrl && process.argv.includes('--local-env')) {
  const text = fs.readFileSync(path.join(root, '.env'), 'utf8');
  const match = text.match(/^\s*DATA_API_URL\s*=\s*(.*?)\s*$/m);
  if (match) dataApiUrl = match[1].replace(/^(['"])(.*)\1$/, '$2');
}
try {
  const url = new URL(dataApiUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.hostname.split('.')[1] !== 'apirest' || !url.hostname.endsWith('.neon.tech') || !url.pathname.replace(/\/$/, '').endsWith('/rest/v1')) throw new Error();
} catch {
  console.error('Set DATA_API_URL to the public HTTPS Neon Data API endpoint ending in /rest/v1. Never use a database connection string.');
  process.exit(1);
}
const out = process.env.FRONTEND_OUTPUT_DIR ? path.resolve(process.env.FRONTEND_OUTPUT_DIR) : path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });
const source = fs.readFileSync(path.join(web, 'app.js'), 'utf8');
const placeholder = "dataApiUrl: '',";
if (source.split(placeholder).length !== 2) throw new Error('Could not locate unique public configuration placeholder.');
fs.writeFileSync(path.join(out, 'app.js'), source.replace(placeholder, () => `dataApiUrl: ${JSON.stringify(dataApiUrl)},`));
// Remove only the obsolete generated account bundle from older builds.
fs.rmSync(path.join(out, 'auth-bundle.js'), { force: true });
for (const name of ['index.html', 'styles.css']) fs.copyFileSync(path.join(web, name), path.join(out, name));
console.log('Built static frontend in dist/ with public Data API endpoint.');
