const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  makeId,
  smartParseFeed,
  analyzeWithGemini,
  computeAttendanceStats,
  prioritizeItems,
} = require('./lib/analyzer');
const { ensureStore, saveStore, getDefaultData } = require('./lib/store');

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function buildStateResponse(store) {
  const now = new Date();
  const attendance = (store.attendance || []).map(computeAttendanceStats);
  const items = prioritizeItems(store.items || [], store.attendance || [], now);

  const activeItems = items.filter((i) => !i.completed);
  const criticalAttendance = attendance.filter((a) => a.status === 'critical');

  return {
    items,
    attendance,
    summary: {
      totalActive: activeItems.length,
      dueToday: activeItems.filter((i) => i.bucket === 'today').length,
      examsCount: activeItems.filter((i) => i.category === 'exam').length,
      attendanceAlerts: criticalAttendance.length,
      completedCount: items.filter((i) => i.completed).length,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      lastAnalyzedAt: store.lastAnalyzedAt,
      lastMode: store.lastMode || 'ready',
    },
  };
}

function serveStatic(reqPath, res) {
  const safePath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath === '/' ? 'index.html' : safePath);

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'deadline-detective' });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const store = ensureStore();
      return sendJson(res, 200, buildStateResponse(store));
    }

    if (pathname === '/api/analyze' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const text = String(body.text || '').trim();
      if (!text) {
        return sendJson(res, 400, { error: 'Please paste or upload some text to analyze.' });
      }

      const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
      let result;
      let fallbackUsed = false;

      if (apiKey) {
        try {
          result = await analyzeWithGemini(text, apiKey, new Date());
        } catch (err) {
          console.warn('Gemini fallback triggered:', err.message);
          result = smartParseFeed(text, new Date());
          fallbackUsed = true;
        }
      } else {
        result = smartParseFeed(text, new Date());
      }

      const store = ensureStore();

      // Deduplicate by lowercase title
      const existingTitles = new Set((store.items || []).map((i) => i.title.toLowerCase()));
      let addedItems = 0;
      for (const item of result.items) {
        if (!existingTitles.has(item.title.toLowerCase())) {
          store.items.unshift(item);
          existingTitles.add(item.title.toLowerCase());
          addedItems++;
        }
      }

      // Upsert attendance by subject name
      let updatedAttendance = 0;
      for (const att of result.attendance) {
        const idx = store.attendance.findIndex(
          (a) => a.subject.toLowerCase() === att.subject.toLowerCase()
        );
        if (idx >= 0) {
          store.attendance[idx] = {
            ...store.attendance[idx],
            attended: att.attended,
            total: att.total,
            target: att.target || store.attendance[idx].target || 75,
          };
        } else {
          store.attendance.push(att);
        }
        updatedAttendance++;
      }

      store.lastAnalyzedAt = new Date().toISOString();
      store.lastMode = result.mode;
      saveStore(store);

      return sendJson(res, 200, {
        ...buildStateResponse(store),
        extraction: {
          addedItems,
          updatedAttendance,
          mode: result.mode,
          fallbackUsed,
        },
      });
    }

    if (pathname === '/api/items' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      if (!title) return sendJson(res, 400, { error: 'Title is required' });

      const store = ensureStore();
      store.items.unshift({
        id: makeId('item'),
        title,
        category: ['assignment', 'exam', 'project', 'announcement'].includes(body.category)
          ? body.category
          : 'assignment',
        course: String(body.course || 'General').trim() || 'General',
        dueDate: body.dueDate || null,
        dueTime: String(body.dueTime || '').trim(),
        source: String(body.source || 'Manual').trim(),
        notes: String(body.notes || '').trim(),
        completed: false,
        createdAt: new Date().toISOString(),
      });
      saveStore(store);
      return sendJson(res, 201, buildStateResponse(store));
    }

    if (pathname.startsWith('/api/items/') && req.method === 'PATCH') {
      const id = decodeURIComponent(pathname.replace('/api/items/', ''));
      const body = await readJsonBody(req);
      const store = ensureStore();
      const idx = store.items.findIndex((i) => i.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Item not found' });

      store.items[idx] = {
        ...store.items[idx],
        ...(typeof body.completed === 'boolean' ? { completed: body.completed } : {}),
        ...(body.title ? { title: String(body.title).trim() } : {}),
        ...(body.category ? { category: body.category } : {}),
        ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      };
      saveStore(store);
      return sendJson(res, 200, buildStateResponse(store));
    }

    if (pathname.startsWith('/api/items/') && req.method === 'DELETE') {
      const id = decodeURIComponent(pathname.replace('/api/items/', ''));
      const store = ensureStore();
      store.items = store.items.filter((i) => i.id !== id);
      saveStore(store);
      return sendJson(res, 200, buildStateResponse(store));
    }

    if (pathname === '/api/attendance' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const subject = String(body.subject || '').trim();
      const attended = Number(body.attended);
      const total = Number(body.total);
      const target = Number(body.target) || 75;

      if (!subject || Number.isNaN(attended) || Number.isNaN(total) || total <= 0 || attended < 0 || attended > total) {
        return sendJson(res, 400, { error: 'Valid subject, attended, and total classes are required.' });
      }

      const store = ensureStore();
      const idx = store.attendance.findIndex((a) => a.subject.toLowerCase() === subject.toLowerCase());
      if (idx >= 0) {
        store.attendance[idx] = { ...store.attendance[idx], subject, attended, total, target };
      } else {
        store.attendance.push({ id: makeId('att'), subject, attended, total, target });
      }
      saveStore(store);
      return sendJson(res, 201, buildStateResponse(store));
    }

    if (pathname.startsWith('/api/attendance/') && req.method === 'PATCH') {
      const id = decodeURIComponent(pathname.replace('/api/attendance/', ''));
      const body = await readJsonBody(req);
      const store = ensureStore();
      const idx = store.attendance.findIndex((a) => a.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Attendance record not found' });

      const rec = { ...store.attendance[idx] };
      if (body.action === 'attend') {
        rec.attended += 1;
        rec.total += 1;
      } else if (body.action === 'miss') {
        rec.total += 1;
      } else {
        if (body.attended !== undefined) rec.attended = Math.max(0, Number(body.attended));
        if (body.total !== undefined) rec.total = Math.max(1, Number(body.total));
        if (body.target !== undefined) rec.target = Math.min(99, Math.max(1, Number(body.target)));
      }
      if (rec.attended > rec.total) rec.attended = rec.total;

      store.attendance[idx] = rec;
      saveStore(store);
      return sendJson(res, 200, buildStateResponse(store));
    }

    if (pathname.startsWith('/api/attendance/') && req.method === 'DELETE') {
      const id = decodeURIComponent(pathname.replace('/api/attendance/', ''));
      const store = ensureStore();
      store.attendance = store.attendance.filter((a) => a.id !== id);
      saveStore(store);
      return sendJson(res, 200, buildStateResponse(store));
    }

    if (pathname === '/api/reset' && req.method === 'POST') {
      const fresh = getDefaultData();
      saveStore(fresh);
      return sendJson(res, 200, buildStateResponse(fresh));
    }

    if (!pathname.startsWith('/api/')) {
      return serveStatic(pathname, res);
    }

    sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Deadline Detective running at http://localhost:${PORT}`);
});
