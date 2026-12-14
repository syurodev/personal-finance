import { eq } from 'drizzle-orm';
import { recordAudit } from '../audit/audit.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../db/request-context.js';
import { user } from '../db/schema/index.js';
import { CURRENCY_SCALE, type Currency, parseCurrency } from '../money/currency.js';

export type UserSettings = { timezone: string; baseCurrency: Currency };

export type SettingsView = {
  timezone: string;
  base_currency: Currency;
  supported_currencies: Currency[];
};

export function parseTimeZone(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new DomainError('VALIDATION_ERROR', 'timezone không được để trống (ví dụ "Asia/Ho_Chi_Minh").');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    throw new DomainError(
      'VALIDATION_ERROR',
      `Múi giờ "${input}" không hợp lệ (dùng tên IANA như "Asia/Ho_Chi_Minh", "Asia/Tokyo").`,
    );
  }
}

export async function getUserSettings(): Promise<UserSettings> {
  const { tx, userId } = currentContext();
  const [row] = await tx
    .select({ timezone: user.timezone, baseCurrency: user.baseCurrency })
    .from(user)
    .where(eq(user.id, userId));
  if (!row) throw new Error(`User ${userId} not found`);
  return {
    timezone: row.timezone ?? 'Asia/Ho_Chi_Minh',
    baseCurrency: parseCurrency(row.baseCurrency ?? 'VND'),
  };
}

export async function getSettingsView(): Promise<SettingsView> {
  const settings = await getUserSettings();
  return {
    timezone: settings.timezone,
    base_currency: settings.baseCurrency,
    supported_currencies: Object.keys(CURRENCY_SCALE) as Currency[],
  };
}

export async function updateUserSettings(patch: {
  timezone?: string;
  baseCurrency?: string;
}): Promise<SettingsView> {
  if (patch.timezone === undefined && patch.baseCurrency === undefined) {
    throw new DomainError('VALIDATION_ERROR', 'Truyền ít nhất timezone hoặc base_currency để cập nhật.');
  }
  const { tx, userId } = currentContext();
  const current = await getUserSettings();
  const timezone = patch.timezone !== undefined ? parseTimeZone(patch.timezone) : current.timezone;
  const baseCurrency = patch.baseCurrency !== undefined ? parseCurrency(patch.baseCurrency) : current.baseCurrency;

  await tx.update(user).set({ timezone, baseCurrency }).where(eq(user.id, userId));
  await recordAudit('user.update_settings', 'user', [userId]);

  return {
    timezone,
    base_currency: baseCurrency,
    supported_currencies: Object.keys(CURRENCY_SCALE) as Currency[],
  };
}
