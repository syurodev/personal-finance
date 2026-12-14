import { parseTimeZone } from './user-settings.js';

describe('parseTimeZone', () => {
  it('accepts valid IANA timezones and trims whitespace', () => {
    expect(parseTimeZone(' Asia/Ho_Chi_Minh ')).toBe('Asia/Ho_Chi_Minh');
    expect(parseTimeZone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(parseTimeZone('UTC')).toBe('UTC');
  });

  it('rejects empty or invalid timezone names', () => {
    expect(() => parseTimeZone('   ')).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    expect(() => parseTimeZone('Mars/Olympus')).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
  });
});
