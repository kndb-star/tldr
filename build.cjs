const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const web = path.join(root, 'web');
const out = process.env.FRONTEND_OUTPUT_DIR ? path.resolve(process.env.FRONTEND_OUTPUT_DIR) : path.join(root, 'dist');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const name of ['index.html', 'styles.css', 'app.js']) {
  fs.copyFileSync(path.join(web, name), path.join(out, name));
}
fs.cpSync(path.join(web, 'data'), path.join(out, 'data'), { recursive: true });
const cname = path.join(root, 'CNAME');
if (fs.existsSync(cname)) fs.copyFileSync(cname, path.join(out, 'CNAME'));
console.log('Built static frontend in dist/ with daily briefing data.');
