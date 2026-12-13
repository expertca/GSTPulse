// dev-proxy.js — Local Windows CORS Proxy using native curl.exe (Schannel + HTTP/2)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 8787);
const WWW_DIR = path.join(__dirname, 'www');
const ALLOWED_HOSTS = new Set([
  'services.gst.gov.in',
  'publicservices.gst.gov.in',
  'return.gst.gov.in',
  'payment.gst.gov.in',
  'www.gst.gov.in',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
};

let cookieJar = {};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-GST-Captcha-Token, X-Target-Host, X-Target-Url'
  );
  res.setHeader('Access-Control-Expose-Headers', 'X-GST-Captcha-Token');
}

function resolveTargetUrl(req) {
  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = parsed.pathname;
  const q = parsed.search;
  const hostHint = String(req.headers['x-target-host'] || '').trim().toLowerCase();

  if (p === '/proxy' && parsed.searchParams.has('url')) {
    return parsed.searchParams.get('url');
  }
  const pubIdx = p.indexOf('/publicservices/');
  if (pubIdx !== -1) {
    return `https://publicservices.gst.gov.in${p.slice(pubIdx)}${q}`;
  }
  if (p.endsWith('/trackarn')) {
    return `https://publicservices.gst.gov.in/publicservices/trackarn${q}`;
  }
  const ret2Idx = p.indexOf('/returns2/');
  if (ret2Idx !== -1) {
    return `https://return.gst.gov.in${p.slice(ret2Idx)}${q}`;
  }
  const retIdx = p.indexOf('/returns/');
  if (retIdx !== -1) {
    const host = hostHint === 'return.gst.gov.in' ? 'return.gst.gov.in' : 'services.gst.gov.in';
    return `https://${host}${p.slice(retIdx)}${q}`;
  }
  const foIdx = p.indexOf('/fomessage/');
  if (foIdx !== -1) {
    return `https://www.gst.gov.in${p.slice(foIdx)}${q}`;
  }
  const payIdx = p.indexOf('/payment/');
  if (payIdx !== -1) {
    return `https://payment.gst.gov.in${p.slice(payIdx)}${q}`;
  }
  if (p.endsWith('/allstates')) {
    return `https://payment.gst.gov.in/master/allstates${q}`;
  }
  const docIdx = p.indexOf('/document/');
  if (docIdx !== -1) {
    return `https://services.gst.gov.in${p.slice(docIdx)}${q}`;
  }
  const svcIdx = p.indexOf('/services/');
  if (svcIdx !== -1) {
    return `https://services.gst.gov.in${p.slice(svcIdx)}${q}`;
  }
  return null;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseCurlHeaders(rawText) {
  const blocks = rawText
    .split(/\r?\n\r?\n/)
    .map((b) => b.trim())
    .filter((b) => /^HTTP\//i.test(b));

  const setCookies = [];
  for (const block of blocks) {
    for (const line of block.split(/\r?\n/)) {
      const m = line.match(/^set-cookie:\s*(.+)$/i);
      if (m) setCookies.push(m[1].trim());
    }
  }

  const finalBlock = blocks[blocks.length - 1] || '';
  const lines = finalBlock.split(/\r?\n/);
  const statusMatch = (lines[0] || '').match(/^HTTP\/[\d.]+\s+(\d{3})/i);
  const status = statusMatch ? Number(statusMatch[1]) : 502;

  let contentType = 'application/octet-stream';
  for (let i = 1; i < lines.length; i++) {
    const m = lines[i].match(/^content-type:\s*(.+)$/i);
    if (m) contentType = m[1].trim();
  }

  return { status, contentType, setCookies };
}

function forwardViaCurl(targetUrl, method, headers, body, timeoutSec) {
  return new Promise((resolve, reject) => {
    const headerFile = path.join(os.tmpdir(), `gstpulse-hdr-${crypto.randomUUID()}.txt`);
    const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const args = [
      '-sS',
      '-4',
      '--compressed',
      '--max-time', String(timeoutSec),
      '-D', headerFile,
      '-X', method,
    ];

    for (const [key, value] of Object.entries(headers)) {
      args.push('-H', `${key}: ${value}`);
    }
    if (method === 'POST') {
      args.push('--data-binary', '@-');
    }
    args.push(targetUrl);

    const child = spawn(curlBin, args, { windowsHide: true });
    const outChunks = [];
    const errChunks = [];

    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => errChunks.push(chunk));

    child.on('error', (err) => {
      fs.unlink(headerFile, () => {});
      reject(err);
    });

    child.on('close', (code) => {
      const stderrText = Buffer.concat(errChunks).toString('utf8').trim();
      let rawHeaders = '';
      try {
        rawHeaders = fs.existsSync(headerFile) ? fs.readFileSync(headerFile, 'utf8') : '';
      } finally {
        fs.unlink(headerFile, () => {});
      }

      if (code !== 0) {
        const err = new Error(stderrText || `curl exited with code ${code}`);
        err.isTimeout = code === 28;
        return reject(err);
      }

      const parsed = parseCurlHeaders(rawHeaders);
      resolve({
        status: parsed.status,
        contentType: parsed.contentType,
        setCookies: parsed.setCookies,
        body: Buffer.concat(outChunks),
      });
    });

    if (method === 'POST') {
      if (body && body.length > 0) child.stdin.write(body);
      child.stdin.end();
    }
  });
}

async function handleProxy(req, res, targetUrl) {
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid target URL' }));
  }

  if (!ALLOWED_HOSTS.has(target.hostname)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: `Host not allowed: ${target.hostname}` }));
  }

  const isPublic = target.hostname === 'publicservices.gst.gov.in' || target.hostname === 'www.gst.gov.in';
  const isCaptcha = target.pathname.includes('/captcha');
  if (target.pathname.endsWith('/services/authenticate')) {
    delete cookieJar.AuthToken;
  }
  const body = req.method === 'POST' ? await readRequestBody(req) : Buffer.alloc(0);

  // Host-matched Origin and Referer so return.gst.gov.in & services.gst.gov.in both validate cleanly
  const refererUrl = isPublic
    ? 'https://www.gst.gov.in/'
    : target.origin;

  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: isCaptcha
      ? 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      : 'application/json, text/plain, */*',
    'Accept-Language': 'en-IN,en;q=0.9',
    Referer: refererUrl,
  };

  if (req.method === 'POST') {
    headers['Origin'] = target.origin;
    headers['Content-Type'] = req.headers['content-type'] || 'application/json;charset=UTF-8';
  }

  const incomingToken = req.headers['x-gst-captcha-token'];
  if (incomingToken) {
    const kv = incomingToken.includes('=') ? incomingToken : `CaptchaCookie=${incomingToken}`;
    const eq = kv.indexOf('=');
    if (eq > 0) cookieJar[kv.slice(0, eq)] = kv.slice(eq + 1);
  }

  const cookieHeader = Object.entries(cookieJar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  if (cookieHeader) {
    headers['Cookie'] = cookieHeader;
  }

  try {
    const upstream = await forwardViaCurl(
      target.toString(),
      req.method,
      headers,
      body,
      isPublic ? 28 : 20
    );

    for (const sc of upstream.setCookies) {
      const pair = sc.split(';')[0].trim();
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const ckName = pair.slice(0, eq).trim();
        const ckVal = pair.slice(eq + 1).trim();
        if (ckVal && ckVal.toLowerCase() !== 'deleted') {
          cookieJar[ckName] = ckVal;
        }
        if (ckName === 'CaptchaCookie') {
          res.setHeader('X-GST-Captcha-Token', pair);
        }
      }
    }

    res.writeHead(upstream.status, { 'Content-Type': upstream.contentType });
    res.end(upstream.body);
    console.log(`[${req.method}] ${upstream.status} -> ${target.hostname}${target.pathname}`);
  } catch (err) {
    console.error('[Proxy Error]', err.message);
    res.writeHead(err.isTimeout ? 504 : 502, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: err.isTimeout ? 'GST portal timeout' : 'Upstream GST request failed',
        detail: err.message,
      })
    );
  }
}

function serveStatic(req, res) {
  const cleanPath = req.url.split('?')[0];
  const relPath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const fullPath = path.resolve(WWW_DIR, relPath);

  if (!fullPath.startsWith(WWW_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer((req, res) => {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const targetUrl = resolveTargetUrl(req);
  if (targetUrl) {
    return handleProxy(req, res, targetUrl);
  }
  return serveStatic(req, res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`GSTPulse Dev Server + curl Proxy running at http://127.0.0.1:${PORT}`);
});
