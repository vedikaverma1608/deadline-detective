const fs = require('node:fs');
const path = require('node:path');
const { toISODate, makeId } = require('./analyzer');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function addDays(base, days) {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

function getDefaultData() {
  const now = new Date();
  return {
    items: [
      {
        id: makeId('item'),
        title: 'Submit Gemini 4 Build Day App on Google Cloud Run',
        category: 'project',
        course: 'Build Day',
        dueDate: toISODate(now),
        dueTime: '01:45 PM',
        source: 'WhatsApp',
        notes: 'Pick one track, ship it live on Google Cloud before 1:45 PM.',
        completed: false,
        createdAt: now.toISOString(),
      },
      {
        id: makeId('item'),
        title: 'DBMS Lab Assignment 4: B+ Tree Indexing & Normalization',
        category: 'assignment',
        course: 'DBMS',
        dueDate: addDays(now, 1),
        dueTime: '11:59 PM',
        source: 'LMS',
        notes: 'Upload PDF + SQL dump on Moodle.',
        completed: false,
        createdAt: now.toISOString(),
      },
      {
        id: makeId('item'),
        title: 'Operating Systems Mid-Sem Examination',
        category: 'exam',
        course: 'OS',
        dueDate: addDays(now, 3),
        dueTime: '09:30 AM',
        source: 'College Notice',
        notes: 'Syllabus: Process scheduling, Deadlocks, Virtual Memory. Hall B-204.',
        completed: false,
        createdAt: now.toISOString(),
      },
      {
        id: makeId('item'),
        title: 'Capstone Project Sprint 2 Demo & API Freeze',
        category: 'project',
        course: 'Capstone',
        dueDate: addDays(now, 5),
        dueTime: '04:00 PM',
        source: 'Project Update',
        notes: 'Merge PR #14 and prepare 3-minute live walkthrough.',
        completed: false,
        createdAt: now.toISOString(),
      },
      {
        id: makeId('item'),
        title: 'Dean Office Notice: Attendance Shortage List Publishing Soon',
        category: 'announcement',
        course: 'General',
        dueDate: addDays(now, 6),
        dueTime: '05:00 PM',
        source: 'College Notice',
        notes: 'Minimum 75% attendance required in each subject to sit for end-sem exams.',
        completed: false,
        createdAt: now.toISOString(),
      },
    ],
    attendance: [
      { id: makeId('att'), subject: 'DBMS', attended: 17, total: 25, target: 75 },
      { id: makeId('att'), subject: 'OS', attended: 21, total: 26, target: 75 },
      { id: makeId('att'), subject: 'DSA', attended: 24, total: 28, target: 75 },
      { id: makeId('att'), subject: 'CN', attended: 15, total: 21, target: 75 },
    ],
    lastAnalyzedAt: null,
    lastMode: 'ready',
  };
}

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial = getDefaultData();
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    const initial = getDefaultData();
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
}

function saveStore(data) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = {
  ensureStore,
  saveStore,
  getDefaultData,
};
