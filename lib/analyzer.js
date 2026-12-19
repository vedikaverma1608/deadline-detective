/**
 * Deadline Detective - Extraction, Attendance & Prioritization Engine
 * Supports Gemini 2.5 Flash API when GEMINI_API_KEY is available,
 * with a deterministic local parser fallback so the app always works.
 */

const CATEGORY_WEIGHTS = {
  exam: 34,
  assignment: 26,
  project: 22,
  announcement: 10,
};

const MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const WEEKDAYS = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

function makeId(prefix = 'item') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseNaturalDate(text, refDate = new Date()) {
  const lower = text.toLowerCase();
  const base = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());

  // 1. ISO date YYYY-MM-DD
  const isoMatch = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (!Number.isNaN(d.getTime())) return toISODate(d);
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](20\d{2}|\d{2}))?\b/);
  if (dmyMatch && !text.match(/\b\d+\s*\/\s*\d+\s*(?:classes|attended|lectures|%)/i)) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    // Avoid confusing attendance ratios like 18/26 where month > 12
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let year = refDate.getFullYear();
      if (dmyMatch[3]) {
        year = dmyMatch[3].length === 2 ? 2000 + Number(dmyMatch[3]) : Number(dmyMatch[3]);
      }
      const d = new Date(year, month - 1, day);
      if (!Number.isNaN(d.getTime())) return toISODate(d);
    }
  }

  // 3. "Dec 21" or "21 Dec" or "December 21, 2026"
  const monthNames = Object.keys(MONTHS).join('|');
  const mdyRegex = new RegExp(`\\b(${monthNames})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(20\\d{2}))?\\b`, 'i');
  const dmyNameRegex = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})\\.?(?:,?\\s*(20\\d{2}))?\\b`, 'i');

  let mMatch = text.match(mdyRegex);
  if (mMatch) {
    const m = MONTHS[mMatch[1].toLowerCase()];
    const day = Number(mMatch[2]);
    const year = mMatch[3] ? Number(mMatch[3]) : refDate.getFullYear();
    const d = new Date(year, m, day);
    if (d < base && !mMatch[3] && (base - d) > 1000 * 60 * 60 * 24 * 180) {
      d.setFullYear(year + 1);
    }
    return toISODate(d);
  }

  mMatch = text.match(dmyNameRegex);
  if (mMatch) {
    const day = Number(mMatch[1]);
    const m = MONTHS[mMatch[2].toLowerCase()];
    const year = mMatch[3] ? Number(mMatch[3]) : refDate.getFullYear();
    const d = new Date(year, m, day);
    if (d < base && !mMatch[3] && (base - d) > 1000 * 60 * 60 * 24 * 180) {
      d.setFullYear(year + 1);
    }
    return toISODate(d);
  }

  // 4. Relative keywords
  if (/\btoday\b|\btonight\b/i.test(lower)) {
    return toISODate(base);
  }
  if (/\btomorrow\b|\btmrw\b/i.test(lower)) {
    const d = new Date(base);
    d.setDate(d.getDate() + 1);
    return toISODate(d);
  }
  const inDays = lower.match(/\bin\s+(\d{1,2})\s+days?\b/);
  if (inDays) {
    const d = new Date(base);
    d.setDate(d.getDate() + Number(inDays[1]));
    return toISODate(d);
  }

  // 5. Weekday names ("Monday", "next Fri")
  const wdNames = Object.keys(WEEKDAYS).join('|');
  const wdMatch = lower.match(new RegExp(`\\b(?:next\\s+)?(${wdNames})\\b`, 'i'));
  if (wdMatch) {
    const targetDay = WEEKDAYS[wdMatch[1].toLowerCase()];
    const d = new Date(base);
    let diff = (targetDay - d.getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    d.setDate(d.getDate() + diff);
    return toISODate(d);
  }

  return null;
}

function extractTime(text) {
  const match = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:AM|PM|am|pm))\b/);
  if (match) return match[1].toUpperCase();
  const hhmm = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (hhmm) return hhmm[0];
  return '';
}

function extractCourse(text) {
  // Match course codes like CS301, DBMS, OS, AI-101, MATH202
  const codeMatch = text.match(/\b([A-Z]{2,5}[-\s]?\d{2,4})\b/);
  if (codeMatch) return codeMatch[1].replace(/\s+/, '');

  const known = ['DBMS', 'OS', 'DSA', 'CN', 'ML', 'AI', 'SE', 'COA', 'TOC', 'Physics', 'Maths', 'Calculus', 'Python', 'Java', 'Web Dev', 'Capstone'];
  for (const k of known) {
    if (new RegExp(`\\b${k}\\b`, 'i').test(text)) {
      return k;
    }
  }
  return 'General';
}

function classifyLine(line) {
  const lower = line.toLowerCase();
  if (/\b(exam|mid-?sem|end-?sem|quiz|viva|test|midterm|final)\b/.test(lower)) return 'exam';
  if (/\b(assignment|homework|hw|lab\s*\d*|submit|submission|problem\s*set|report|worksheet)\b/.test(lower)) return 'assignment';
  if (/\b(project|sprint|milestone|capstone|prototype|demo|deploy|github|repo|presentation)\b/.test(lower)) return 'project';
  return 'announcement';
}

function parseAttendanceLine(line) {
  // Format 1: CSV "DBMS, 18, 26" or "CS301,18,26,75"
  const csvMatch = line.match(/^([A-Za-z0-9\s\-&]+),\s*(\d{1,3}),\s*(\d{1,3})(?:,\s*(\d{1,3}))?$/);
  if (csvMatch) {
    const subject = csvMatch[1].trim();
    if (/^subject|course/i.test(subject)) return null; // skip CSV header
    const attended = Number(csvMatch[2]);
    const total = Number(csvMatch[3]);
    const target = csvMatch[4] ? Number(csvMatch[4]) : 75;
    if (total > 0 && attended <= total) {
      return { subject, attended, total, target };
    }
  }

  // Format 2: "DBMS attendance: 18/26" or "OS - 20 out of 25 classes"
  const ratioMatch = line.match(/([A-Za-z][A-Za-z0-9\s\-&]{1,30}?)(?:\s*[:\-–]\s*|\s+attendance\s*[:\-–]?\s*)(\d{1,3})\s*(?:\/|out of)\s*(\d{1,3})/i);
  if (ratioMatch) {
    const subject = ratioMatch[1].replace(/\battendance\b/i, '').trim();
    const attended = Number(ratioMatch[2]);
    const total = Number(ratioMatch[3]);
    if (subject && total > 0 && attended <= total) {
      return { subject, attended, total, target: 75 };
    }
  }

  // Format 3: "Attendance warning in DBMS (68%)"
  const pctMatch = line.match(/(?:attendance|shortage).*?\b(?:in|for)\s+([A-Za-z0-9\s\-&]{2,25}?)\s*\(?(\d{1,3})%\)?/i);
  if (pctMatch) {
    const subject = pctMatch[1].trim();
    const pct = Math.min(100, Number(pctMatch[2]));
    const total = 25;
    const attended = Math.round((pct / 100) * total);
    return { subject, attended, total, target: 75 };
  }

  return null;
}

function smartParseFeed(rawText, refDate = new Date()) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s•\-\*\d\.\)]+/, '').trim())
    .filter((l) => l.length > 3);

  const items = [];
  const attendance = [];

  for (const line of lines) {
    const att = parseAttendanceLine(line);
    if (att) {
      attendance.push({
        id: makeId('att'),
        subject: att.subject,
        attended: att.attended,
        total: att.total,
        target: att.target || 75,
      });
      continue;
    }

    const category = classifyLine(line);
    const dueDate = parseNaturalDate(line, refDate);
    const dueTime = extractTime(line);
    const course = extractCourse(line);

    // Clean title: remove trailing source tags if present
    const title = line.length > 110 ? `${line.slice(0, 107)}...` : line;

    let source = 'Feed Import';
    if (/whatsapp|group|chat/i.test(line)) source = 'WhatsApp';
    else if (/dean|notice|college|circular|office/i.test(line)) source = 'College Notice';
    else if (/lms|classroom|moodle|canvas/i.test(line)) source = 'LMS';
    else if (/github|sprint|team/i.test(line)) source = 'Project Update';

    items.push({
      id: makeId('item'),
      title,
      category,
      course,
      dueDate,
      dueTime,
      source,
      notes: line !== title ? line : '',
      completed: false,
      createdAt: new Date().toISOString(),
    });
  }

  return { items, attendance, mode: 'smart-parser' };
}

async function analyzeWithGemini(rawText, apiKey, refDate = new Date()) {
  const todayISO = toISODate(refDate);
  const prompt = `You are Deadline Detective, an academic assistant. Today's date is ${todayISO}.
Extract all assignment deadlines, exam dates, project updates, college announcements, and attendance records from the text below.

Return STRICT JSON with this exact schema:
{
  "items": [
    {
      "title": "short clear action title",
      "category": "assignment" | "exam" | "project" | "announcement",
      "course": "course code or subject name, or General",
      "dueDate": "YYYY-MM-DD or null",
      "dueTime": "e.g. 11:59 PM or empty string",
      "source": "WhatsApp | College Notice | LMS | Project Update | Email",
      "notes": "important context like venue, weightage, or deliverables"
    }
  ],
  "attendance": [
    {
      "subject": "subject name",
      "attended": number,
      "total": number,
      "target": 75
    }
  ]
}

Text to analyze:
"""
${rawText}
"""`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!textOut) throw new Error('Empty response from Gemini API');

  const parsed = JSON.parse(textOut);
  const items = Array.isArray(parsed.items)
    ? parsed.items.map((it) => ({
        id: makeId('item'),
        title: String(it.title || 'Untitled Task'),
        category: ['assignment', 'exam', 'project', 'announcement'].includes(it.category)
          ? it.category
          : 'announcement',
        course: String(it.course || 'General'),
        dueDate: it.dueDate || null,
        dueTime: String(it.dueTime || ''),
        source: String(it.source || 'AI Extract'),
        notes: String(it.notes || ''),
        completed: false,
        createdAt: new Date().toISOString(),
      }))
    : [];

  const attendance = Array.isArray(parsed.attendance)
    ? parsed.attendance
        .filter((a) => a && a.subject && Number(a.total) > 0)
        .map((a) => ({
          id: makeId('att'),
          subject: String(a.subject),
          attended: Number(a.attended) || 0,
          total: Number(a.total),
          target: Number(a.target) || 75,
        }))
    : [];

  return { items, attendance, mode: 'gemini-2.5-flash' };
}

function computeAttendanceStats(record) {
  const attended = Math.max(0, Number(record.attended) || 0);
  const total = Math.max(1, Number(record.total) || 1);
  const target = Math.min(99, Math.max(1, Number(record.target) || 75));
  const pct = (attended / total) * 100;
  const targetRatio = target / 100;

  let status = 'safe';
  if (pct < target) status = 'critical';
  else if (pct < target + 5) status = 'watch';

  // How many consecutive classes needed to reach target%?
  // (attended + x) / (total + x) >= targetRatio  =>  x >= (targetRatio * total - attended) / (1 - targetRatio)
  let mustAttend = 0;
  if (pct < target) {
    mustAttend = Math.ceil((targetRatio * total - attended) / (1 - targetRatio));
  }

  // How many classes can be skipped while staying >= target%?
  // attended / (total + y) >= targetRatio  =>  y <= (attended / targetRatio) - total
  let canSkip = 0;
  if (pct >= target) {
    canSkip = Math.max(0, Math.floor(attended / targetRatio - total));
  }

  return {
    ...record,
    percentage: Number(pct.toFixed(1)),
    status,
    mustAttend,
    canSkip,
  };
}

function prioritizeItems(items, attendanceRecords = [], refDate = new Date()) {
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const attStats = attendanceRecords.map(computeAttendanceStats);
  const criticalSubjects = new Set(
    attStats.filter((a) => a.status === 'critical').map((a) => a.subject.toLowerCase())
  );

  return items
    .map((item) => {
      let score = CATEGORY_WEIGHTS[item.category] || 15;
      const reasons = [];

      let daysLeft = null;
      if (item.dueDate) {
        const due = new Date(`${item.dueDate}T00:00:00`);
        if (!Number.isNaN(due.getTime())) {
          daysLeft = Math.round((due - today) / (1000 * 60 * 60 * 24));
          if (daysLeft < 0) {
            score += 55;
            reasons.push(`Overdue by ${Math.abs(daysLeft)}d`);
          } else if (daysLeft === 0) {
            score += 50;
            reasons.push('Due today');
          } else if (daysLeft === 1) {
            score += 42;
            reasons.push('Due tomorrow');
          } else if (daysLeft <= 3) {
            score += 32;
            reasons.push(`Due in ${daysLeft} days`);
          } else if (daysLeft <= 7) {
            score += 20;
            reasons.push(`Due in ${daysLeft} days`);
          } else if (daysLeft <= 14) {
            score += 10;
            reasons.push(`Due in ${daysLeft} days`);
          } else {
            reasons.push(`In ${daysLeft} days`);
          }
        }
      } else {
        reasons.push('No fixed date');
      }

      // Boost if course has critical attendance
      const courseLower = (item.course || '').toLowerCase();
      if (courseLower && criticalSubjects.has(courseLower)) {
        score += 15;
        reasons.push(`${item.course} attendance < 75%`);
      }

      if (item.category === 'exam') reasons.push('High exam impact');
      else if (item.category === 'project') reasons.push('Team milestone');

      if (item.completed) {
        score = Math.max(0, score - 60);
      }

      let bucket = 'fyi';
      if (item.completed) {
        bucket = 'completed';
      } else if (daysLeft !== null && daysLeft <= 1) {
        bucket = 'today';
      } else if (score >= 55 || (daysLeft !== null && daysLeft <= 5)) {
        bucket = 'week';
      } else if (item.category !== 'announcement' || (daysLeft !== null && daysLeft <= 14)) {
        bucket = 'upcoming';
      }

      return {
        ...item,
        daysLeft,
        priorityScore: Math.min(100, Math.round(score)),
        bucket,
        priorityReason: reasons.join(' • '),
      };
    })
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      return b.priorityScore - a.priorityScore;
    });
}

module.exports = {
  makeId,
  toISODate,
  smartParseFeed,
  analyzeWithGemini,
  computeAttendanceStats,
  prioritizeItems,
};
