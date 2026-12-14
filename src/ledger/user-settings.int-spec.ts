import { pool } from '../db/index.js';
import { asUser, createTestUser } from '../../test/fixtures.js';
import { getSettingsView, updateUserSettings } from './user-settings.js';

describe('user settings', () => {
  let alice: string;

  beforeAll(async () => {
    alice = await createTestUser();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('reads defaults and updates timezone and base currency', async () => {
    const initial = await asUser(alice, () => getSettingsView());
    expect(initial).toMatchObject({ timezone: 'Asia/Ho_Chi_Minh', base_currency: 'VND' });

    const updated = await asUser(alice, () =>
      updateUserSettings({ timezone: 'Asia/Tokyo', baseCurrency: 'usd' }),
    );
    expect(updated).toMatchObject({ timezone: 'Asia/Tokyo', base_currency: 'USD' });

    const reloaded = await asUser(alice, () => getSettingsView());
    expect(reloaded).toMatchObject({ timezone: 'Asia/Tokyo', base_currency: 'USD' });
  });

  it('validates timezone, currency and empty patch', async () => {
    await expect(asUser(alice, () => updateUserSettings({}))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(asUser(alice, () => updateUserSettings({ timezone: 'Invalid/Zone' }))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(asUser(alice, () => updateUserSettings({ baseCurrency: 'XYZ' }))).rejects.toMatchObject({
      code: 'UNSUPPORTED_CURRENCY',
    });
  });
});
