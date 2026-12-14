import { DomainError } from './domain-error.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;

export function parseMonth(input: string, field = 'month'): string {
  if (!MONTH.test(input)) throw new DomainError('VALIDATION_ERROR', `${field} phải có dạng YYYY-MM (nhận "${input}").`);
  return input;
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

function splitMonth(month: string): [number, number] {
  const [year, monthNumber] = month.split('-').map(Number);
  return [year!, monthNumber!];
}

export function addMonths(month: string, delta: number): string {
  const [year, monthNumber] = splitMonth(month);
  return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [year, monthNumber] = splitMonth(month);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

export function monthRange(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: `${month}-${String(daysInMonth(month)).padStart(2, '0')}` };
}

export function addDays(date: string, delta: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth] = splitMonth(from);
  const [toYear, toMonth] = splitMonth(to);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}

/** Kỳ liền trước: khoảng phủ trọn tháng → lùi đúng số tháng đó; khoảng bất kỳ → lùi cùng số ngày. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const wholeMonths = from.endsWith('-01') && to === monthRange(monthOf(to)).to;
  if (wholeMonths) {
    const span = monthsBetween(monthOf(from), monthOf(to)) + 1;
    return {
      from: `${addMonths(monthOf(from), -span)}-01`,
      to: monthRange(addMonths(monthOf(to), -span)).to,
    };
  }
  const length = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

/** Tháng mặc định để tổng kết: 7 ngày đầu tháng → tháng trước, còn lại → tháng hiện tại. */
export function reviewMonth(today: string): string {
  return Number(today.slice(8, 10)) <= 7 ? addMonths(monthOf(today), -1) : monthOf(today);
}

export type HistoryInterval = 'month' | 'week' | 'day';
export type PeriodCheckpoint = { date: string; label: string };

const MAX_CHECKPOINTS = 90;

/** Sinh các mốc cuối kỳ (tháng, tuần Chủ nhật, hoặc ngày) trong khoảng from..to, kẹp mốc cuối ở to. */
export function buildCheckpoints(from: string, to: string, interval: HistoryInterval): PeriodCheckpoint[] {
  const checkpoints: PeriodCheckpoint[] = [];

  if (interval === 'month') {
    let current = monthOf(from);
    const end = monthOf(to);
    while (current <= end) {
      if (checkpoints.length >= MAX_CHECKPOINTS) {
        throw new DomainError('VALIDATION_ERROR', `Khoảng thời gian vượt quá ${MAX_CHECKPOINTS} kỳ; hãy thu hẹp lại.`);
      }
      const endOfMonth = monthRange(current).to;
      checkpoints.push({ date: endOfMonth > to ? to : endOfMonth, label: current });
      current = addMonths(current, 1);
    }
    return checkpoints;
  }

  if (interval === 'week') {
    const dayOfWeek = new Date(`${from}T00:00:00Z`).getUTCDay();
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    let sunday = addDays(from, daysUntilSunday);
    while (sunday < to) {
      if (checkpoints.length >= MAX_CHECKPOINTS - 1) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `Khoảng thời gian vượt quá ${MAX_CHECKPOINTS} tuần; hãy dùng interval="month" hoặc thu hẹp lại.`,
        );
      }
      checkpoints.push({ date: sunday, label: sunday });
      sunday = addDays(sunday, 7);
    }
    checkpoints.push({ date: to, label: to });
    return checkpoints;
  }

  let current = from;
  while (current <= to) {
    if (checkpoints.length >= MAX_CHECKPOINTS) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `Khoảng thời gian vượt quá ${MAX_CHECKPOINTS} ngày; hãy dùng interval="week" hoặc "month".`,
      );
    }
    checkpoints.push({ date: current, label: current });
    current = addDays(current, 1);
  }
  return checkpoints;
}
