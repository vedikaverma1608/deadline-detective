const state = {
  items: [],
  attendance: [],
  summary: {},
  filter: 'all',
  search: '',
  geminiKey: localStorage.getItem('dd_gemini_key') || '',
};

const el = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function showToast(message, isError = false) {
  const toast = el('ingestToast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add('hidden'), 5000);
}

function updateState(data) {
  state.items = data.items || [];
  state.attendance = data.attendance || [];
  state.summary = data.summary || {};
  renderAll();
}

function renderKPIs() {
  const s = state.summary;
  el('kpiDueToday').textContent = s.dueToday ?? 0;
  el('kpiActive').textContent = s.totalActive ?? 0;
  el('kpiExams').textContent = s.examsCount ?? 0;
  el('kpiAttendance').textContent = s.attendanceAlerts ?? 0;

  const aiBtn = el('aiStatusBtn');
  const aiText = el('aiStatusText');
  if (s.geminiConfigured || state.geminiKey) {
    aiBtn.classList.add('ai-active');
    aiText.textContent = 'Gemini AI Ready';
  } else {
    aiBtn.classList.remove('ai-active');
    aiText.textContent = 'Smart Parser Active';
  }
}

function renderAttendance() {
  const container = el('attendanceList');
  if (!state.attendance.length) {
    container.innerHTML = `<div class="empty-state">No subjects tracked yet. Add one below or paste attendance like <code>DBMS: 17/25</code>.</div>`;
    return;
  }

  container.innerHTML = state.attendance
    .map((att) => {
      const target = att.target || 75;
      const adviceText =
        att.status === 'critical'
          ? `Attend next ${att.mustAttend} class${att.mustAttend === 1 ? '' : 'es'} to hit ${target}%`
          : att.canSkip > 0
          ? `Safe to skip ${att.canSkip} class${att.canSkip === 1 ? '' : 'es'} (stay ≥ ${target}%)`
          : `On the border — don't miss the next class`;

      return `
        <div class="att-card" data-id="${escapeHtml(att.id)}">
          <div class="att-top">
            <span class="att-subject">${escapeHtml(att.subject)}</span>
            <div class="att-meta">
              <span class="att-ratio">${att.attended}/${att.total}</span>
              <span class="att-pct ${att.status}">${att.percentage}%</span>
            </div>
          </div>
          <div class="progress-track" title="Target: ${target}%">
            <div class="progress-fill ${att.status}" style="width: ${Math.min(100, att.percentage)}%"></div>
            <div class="threshold-marker" style="left: ${target}%"></div>
          </div>
          <div class="att-bottom">
            <span class="att-advice ${att.status}">${escapeHtml(adviceText)}</span>
            <div class="att-actions">
              <button class="mini-btn" data-att-action="attend" data-id="${escapeHtml(att.id)}" type="button">+ Attended</button>
              <button class="mini-btn" data-att-action="miss" data-id="${escapeHtml(att.id)}" type="button">+ Missed</button>
              <button class="mini-btn del" data-att-action="delete" data-id="${escapeHtml(att.id)}" type="button" title="Remove">&times;</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function formatDueBadge(item) {
  if (!item.dueDate) return 'No due date';
  let dayLabel = item.dueDate;
  if (item.daysLeft === 0) dayLabel = 'Today';
  else if (item.daysLeft === 1) dayLabel = 'Tomorrow';
  else if (item.daysLeft < 0) dayLabel = `${Math.abs(item.daysLeft)}d overdue`;
  else if (item.daysLeft <= 7) dayLabel = `In ${item.daysLeft}d (${item.dueDate.slice(5)})`;

  return item.dueTime ? `${dayLabel} • ${item.dueTime}` : dayLabel;
}

function getScoreTier(score) {
  if (score >= 75) return { cls: 'score-critical', label: `P${score} • Critical` };
  if (score >= 55) return { cls: 'score-high', label: `P${score} • High` };
  if (score >= 35) return { cls: 'score-medium', label: `P${score} • Medium` };
  return { cls: 'score-low', label: `P${score} • FYI` };
}

function renderActionPlan() {
  const container = el('actionPlanList');
  const query = state.search.trim().toLowerCase();

  const filtered = state.items.filter((item) => {
    if (state.filter === 'completed') {
      if (!item.completed) return false;
    } else {
      if (item.completed) return false;
      if (state.filter === 'today' && item.bucket !== 'today') return false;
      if (state.filter === 'week' && !['today', 'week'].includes(item.bucket)) return false;
      if (['exam', 'assignment', 'project', 'announcement'].includes(state.filter) && item.category !== state.filter) {
        return false;
      }
    }

    if (query) {
      const hay = `${item.title} ${item.course} ${item.notes} ${item.source}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">No matching items in this view. Drop updates on the left or switch filters!</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((item) => {
      const tier = getScoreTier(item.priorityScore);
      return `
        <article class="plan-card ${item.completed ? 'completed' : ''}">
          <button
            class="check-btn ${item.completed ? 'checked' : ''}"
            data-item-action="toggle"
            data-id="${escapeHtml(item.id)}"
            data-completed="${item.completed}"
            type="button"
            title="Mark as ${item.completed ? 'active' : 'completed'}"
          >${item.completed ? '✓' : ''}</button>

          <div>
            <div class="plan-badges">
              <span class="badge badge-${escapeHtml(item.category)}">${escapeHtml(item.category)}</span>
              <span class="badge badge-course">${escapeHtml(item.course)}</span>
              <span class="badge badge-source">${escapeHtml(item.source)}</span>
            </div>
            <h3 class="plan-title">${escapeHtml(item.title)}</h3>
            ${item.notes ? `<p class="plan-notes">${escapeHtml(item.notes)}</p>` : ''}
            <div class="plan-reason">${escapeHtml(item.priorityReason)}</div>
          </div>

          <div class="plan-right">
            <span class="score-pill ${tier.cls}">${tier.label}</span>
            <span class="due-text">${escapeHtml(formatDueBadge(item))}</span>
            <button class="mini-btn del" data-item-action="delete" data-id="${escapeHtml(item.id)}" type="button" title="Delete">Remove</button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderAll() {
  renderKPIs();
  renderAttendance();
  renderActionPlan();
}

// Event Listeners
el('sampleBtn').addEventListener('click', () => {
  el('feedInput').value = [
    'WhatsApp CS Group: DBMS Quiz 2 scheduled tomorrow 10:00 AM in LH-1 (Module 3 & 4)',
    'LMS Notice: Submit Computer Networks Socket Programming Assignment by Dec 22 11:59 PM',
    'Capstone Team Update: Final UI walkthrough & deployment demo on Dec 23 at 4:00 PM',
    'College Circular: Winter Tech Symposium & Hackathon registration closes in 4 days',
    'DBMS: 17/25',
    'CN: 14/22',
    'Physics: 21/25',
  ].join('\n');
});

el('analyzeBtn').addEventListener('click', async () => {
  const text = el('feedInput').value.trim();
  if (!text) {
    showToast('Paste some updates or load the sample chaos first.', true);
    return;
  }

  const btn = el('analyzeBtn');
  const btnText = el('analyzeBtnText');
  btn.disabled = true;
  btnText.textContent = 'Detecting...';

  try {
    const data = await api('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ text, apiKey: state.geminiKey || undefined }),
    });
    updateState(data);
    el('feedInput').value = '';
    const { addedItems, updatedAttendance, mode, fallbackUsed } = data.extraction;
    const modeLabel = mode === 'gemini-2.5-flash' ? 'Gemini 2.5 Flash' : 'Smart Parser';
    showToast(
      `Extracted ${addedItems} new deadline(s) & ${updatedAttendance} attendance record(s) via ${modeLabel}${fallbackUsed ? ' (fallback)' : ''}.`
    );
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btnText.textContent = 'Detect & Prioritize';
  }
});

// File upload & drag-drop
el('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const content = await file.text();
  el('feedInput').value = content;
  showToast(`Loaded "${file.name}". Click "Detect & Prioritize" to extract items.`);
  e.target.value = '';
});

const dropZone = el('dropZone');
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    const content = await file.text();
    el('feedInput').value = content;
    showToast(`Loaded "${file.name}". Click "Detect & Prioritize" to extract items.`);
  }
});

// Attendance inline add
el('attendanceForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const subject = el('attSubject').value.trim();
  const attended = Number(el('attAttended').value);
  const total = Number(el('attTotal').value);
  try {
    const data = await api('/api/attendance', {
      method: 'POST',
      body: JSON.stringify({ subject, attended, total, target: 75 }),
    });
    updateState(data);
    e.target.reset();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Attendance card buttons
el('attendanceList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-att-action]');
  if (!btn) return;
  const action = btn.dataset.attAction;
  const id = btn.dataset.id;

  try {
    let data;
    if (action === 'delete') {
      data = await api(`/api/attendance/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } else {
      data = await api(`/api/attendance/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
    }
    updateState(data);
  } catch (err) {
    showToast(err.message, true);
  }
});

// Action plan buttons
el('actionPlanList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-item-action]');
  if (!btn) return;
  const action = btn.dataset.itemAction;
  const id = btn.dataset.id;

  try {
    let data;
    if (action === 'toggle') {
      const completed = btn.dataset.completed !== 'true';
      data = await api(`/api/items/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ completed }),
      });
    } else if (action === 'delete') {
      data = await api(`/api/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
    updateState(data);
  } catch (err) {
    showToast(err.message, true);
  }
});

// Filters & Search
el('filterBar').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
  chip.classList.add('active');
  state.filter = chip.dataset.filter;
  renderActionPlan();
});

el('searchInput').addEventListener('input', (e) => {
  state.search = e.target.value;
  renderActionPlan();
});

// Modals
function openModal(id) {
  el(id).classList.remove('hidden');
}
function closeModal(id) {
  el(id).classList.add('hidden');
}

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

el('quickAddBtn').addEventListener('click', () => openModal('quickAddModal'));
el('aiStatusBtn').addEventListener('click', () => {
  el('geminiKeyInput').value = state.geminiKey;
  openModal('aiModal');
});

el('quickAddForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/items', {
      method: 'POST',
      body: JSON.stringify({
        title: el('qaTitle').value.trim(),
        category: el('qaCategory').value,
        course: el('qaCourse').value.trim() || 'General',
        dueDate: el('qaDate').value || null,
        dueTime: el('qaTime').value.trim(),
        notes: el('qaNotes').value.trim(),
        source: 'Manual',
      }),
    });
    updateState(data);
    e.target.reset();
    closeModal('quickAddModal');
  } catch (err) {
    showToast(err.message, true);
  }
});

el('aiForm').addEventListener('submit', (e) => {
  e.preventDefault();
  state.geminiKey = el('geminiKeyInput').value.trim();
  if (state.geminiKey) localStorage.setItem('dd_gemini_key', state.geminiKey);
  else localStorage.removeItem('dd_gemini_key');
  renderKPIs();
  closeModal('aiModal');
});

el('clearKeyBtn').addEventListener('click', () => {
  state.geminiKey = '';
  localStorage.removeItem('dd_gemini_key');
  el('geminiKeyInput').value = '';
  renderKPIs();
  closeModal('aiModal');
});

el('resetBtn').addEventListener('click', async () => {
  try {
    const data = await api('/api/reset', { method: 'POST' });
    updateState(data);
    showToast('Demo data reset.');
  } catch (err) {
    showToast(err.message, true);
  }
});

// Boot
(async function init() {
  try {
    const data = await api('/api/state');
    updateState(data);
  } catch (err) {
    showToast(`Failed to load state: ${err.message}`, true);
  }
})();
