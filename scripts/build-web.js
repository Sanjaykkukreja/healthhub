// Copies the live site files into www/, the folder Capacitor packages into the app.
// www/ is generated, never edited by hand, so the app can't fall behind the website.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const f of ['index.html', 'app.js', 'config.js', 'styles.css']) fs.copyFileSync(path.join(root, f), path.join(out, f));
console.log('www/ rebuilt from the current site files');
