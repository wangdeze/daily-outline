const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(dateKey: string, delta: number): string {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + delta);
  return toDateKey(dt);
}

export function getTodayKey(): string {
  return toDateKey(new Date());
}

export function formatJournalHeading(dateKey: string, todayKey: string): {
  title: string;
  subtitle: string;
  tag?: 'today' | 'yesterday';
  tagLabel?: string;
} {
  const dt = parseDateKey(dateKey);
  const y = dt.getFullYear();
  const m = dt.getMonth() + 1;
  const d = dt.getDate();
  const weekday = WEEKDAYS[dt.getDay()];

  const yesterdayKey = addDays(todayKey, -1);

  if (dateKey === todayKey) {
    return { title: `${m}月${d}日`, subtitle: `${y} · ${weekday}`, tag: 'today', tagLabel: '今天' };
  }
  if (dateKey === yesterdayKey) {
    return { title: `${m}月${d}日`, subtitle: `${y} · ${weekday}`, tag: 'yesterday', tagLabel: '昨天' };
  }
  return { title: `${m}月${d}日`, subtitle: `${y} · ${weekday}` };
}

export interface CalendarCell {
  dateKey: string;
  day: number;
  inMonth: boolean;
}

export function buildMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const first = new Date(year, monthIndex, 1);
  const firstWeekday = (first.getDay() + 6) % 7;
  const start = new Date(year, monthIndex, 1 - firstWeekday);

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push({
      dateKey: toDateKey(dt),
      day: dt.getDate(),
      inMonth: dt.getMonth() === monthIndex,
    });
  }
  return cells;
}
