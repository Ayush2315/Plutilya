/**
 * Parse a SQLite `datetime('now')` string ('YYYY-MM-DD HH:MM:SS') or ISO string
 * reliably as UTC so local timezone offsets (e.g. IST +05:30) render accurately.
 */
export function parseUtcTimestamp(ts: string): Date {
  const trimmed = ts.trim();
  if (!trimmed) return new Date();
  if (trimmed.includes('T') || trimmed.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
  const iso = `${trimmed.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/** Convert a JS Date into SQLite's UTC 'YYYY-MM-DD HH:MM:SS' format. */
export function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** Local calendar day key ('YYYY-MM-DD') for streak & daily goals. */
export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** UTC range strings ('YYYY-MM-DD HH:MM:SS') covering the current local calendar month. */
export function getLocalMonthUtcRange(now: Date = new Date()): {
  startUtc: string;
  endUtc: string;
} {
  const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  return {
    startUtc: toSqliteUtc(start),
    endUtc: toSqliteUtc(end),
  };
}

/** UTC start timestamp for the last 7 local days (midnight 6 days ago through now). */
export function getLocalWeekStartUtc(now: Date = new Date()): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
  return toSqliteUtc(start);
}

export function formatShortDate(ts: string): string {
  return parseUtcTimestamp(ts).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatFullDateTime(ts: string): string {
  return parseUtcTimestamp(ts).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatRelativeTime(ts: string): string {
  const ms = Date.now() - parseUtcTimestamp(ts).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 'Just now';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return formatShortDate(ts);
}
