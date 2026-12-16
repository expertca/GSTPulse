// Minifies synced JS & CSS assets inside android/app/src/main/assets/public/ using esbuild
const fs = require('fs');
const path = require('path');

let esbuild = null;
try {
  esbuild = require('esbuild');
} catch {
  console.log('[minify-build] esbuild not installed; skipping web asset minification.');
  process.exit(0);
}

const publicDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'public');
if (!fs.existsSync(publicDir)) {
  console.log('[minify-build] Android public assets directory not found; skipping.');
  process.exit(0);
}

let rawTotal = 0;
let minTotal = 0;
let fileCount = 0;

function walkAndMinify(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor' || entry.name === 'assets') continue;
      walkAndMinify(full);
      continue;
    }
    if (entry.name.endsWith('.js') && !entry.name.endsWith('.min.js')) {
      const src = fs.readFileSync(full, 'utf8');
      try {
        const res = esbuild.transformSync(src, {
          loader: 'js',
          minify: true,
          target: ['es2020'],
        });
        if (res && typeof res.code === 'string' && res.code.length > 0) {
          fs.writeFileSync(full, res.code, 'utf8');
          rawTotal += Buffer.byteLength(src, 'utf8');
          minTotal += Buffer.byteLength(res.code, 'utf8');
          fileCount++;
        }
      } catch (err) {
        console.warn(`[minify-build] Skipped ${entry.name}: ${err.message}`);
      }
    } else if (entry.name.endsWith('.css') && !entry.name.endsWith('.min.css')) {
      const src = fs.readFileSync(full, 'utf8');
      try {
        const res = esbuild.transformSync(src, {
          loader: 'css',
          minify: true,
        });
        if (res && typeof res.code === 'string' && res.code.length > 0) {
          fs.writeFileSync(full, res.code, 'utf8');
          rawTotal += Buffer.byteLength(src, 'utf8');
          minTotal += Buffer.byteLength(res.code, 'utf8');
          fileCount++;
        }
      } catch (err) {
        console.warn(`[minify-build] Skipped ${entry.name}: ${err.message}`);
      }
    }
  }
}

walkAndMinify(publicDir);
if (fileCount > 0) {
  const savedKb = ((rawTotal - minTotal) / 1024).toFixed(1);
  console.log(`[minify-build] Minified ${fileCount} Android web assets (${(rawTotal / 1024).toFixed(1)} KB -> ${(minTotal / 1024).toFixed(1)} KB, saved ${savedKb} KB)`);
}
