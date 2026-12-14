import {
  addDays,
  addMonths,
  buildCheckpoints,
  daysInMonth,
  monthOf,
  monthRange,
  parseMonth,
  previousPeriod,
  reviewMonth,
} from './periods.js';

describe('periods', () => {
  it('parses months', () => {
    expect(parseMonth('2026-10')).toBe('2026-10');
    expect(() => parseMonth('2026-13')).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    expect(() => parseMonth('2026-1')).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
  });

  it('does month arithmetic across years', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-10', 3)).toBe('2027-01');
    expect(monthOf('2026-10-20')).toBe('2026-10');
  });

  it('knows month lengths including leap years', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(monthRange('2026-09')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
  });

  it('adds days across month boundaries', () => {
    expect(addDays('2026-10-01', -1)).toBe('2026-09-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('previous period of whole months is the previous whole months', () => {
    expect(previousPeriod('2026-10-01', '2026-10-31')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(previousPeriod('2026-03-01', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousPeriod('2026-09-01', '2026-10-31')).toEqual({ from: '2026-07-01', to: '2026-08-31' });
  });

  it('previous period of an arbitrary range has the same length', () => {
    expect(previousPeriod('2026-10-10', '2026-10-16')).toEqual({ from: '2026-10-03', to: '2026-10-09' });
  });

  it('review month is last month during the first week, otherwise this month', () => {
    expect(reviewMonth('2026-10-05')).toBe('2026-09');
    expect(reviewMonth('2026-10-20')).toBe('2026-10');
  });

  it('builds month, week and day checkpoints clamped to `to`', () => {
    expect(buildCheckpoints('2026-01-15', '2026-03-10', 'month')).toEqual([
      { date: '2026-01-31', label: '2026-01' },
      { date: '2026-02-28', label: '2026-02' },
      { date: '2026-03-10', label: '2026-03' },
    ]);
    // 2026-10-01 là Thứ Năm → Chủ nhật đầu là 2026-10-04; Chủ nhật tiếp theo 2026-10-11 > 2026-10-10 nên kẹp về 2026-10-10.
    expect(buildCheckpoints('2026-10-01', '2026-10-10', 'week')).toEqual([
      { date: '2026-10-04', label: '2026-10-04' },
      { date: '2026-10-10', label: '2026-10-10' },
    ]);
    expect(buildCheckpoints('2026-10-01', '2026-10-03', 'day')).toEqual([
      { date: '2026-10-01', label: '2026-10-01' },
      { date: '2026-10-02', label: '2026-10-02' },
      { date: '2026-10-03', label: '2026-10-03' },
    ]);
    expect(() => buildCheckpoints('2026-01-01', '2026-05-01', 'day')).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
  });
});
