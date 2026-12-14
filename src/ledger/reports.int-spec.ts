import { pool } from '../db/index.js';
import { asUser, createTestUser } from '../../test/fixtures.js';
import { createAccount, updateAccount } from './accounts.js';
import { getAccountStatement, getNetWorthHistory } from './reports.js';
import { reconcileAccount, recordTransactions, recordTransfer } from './transactions.js';

describe('reports: statement and net worth history', () => {
  let alice: string;

  beforeAll(async () => {
    alice = await createTestUser();
    await asUser(alice, async () => {
      await createAccount({ type: 'bank', name: 'VCB', openingBalance: '1000000' });
      await createAccount({ type: 'cash', name: 'Tiền mặt', openingBalance: '200000' });
      await createAccount({ type: 'credit_card', name: 'Thẻ Visa', openingBalance: '-500000' });
      await createAccount({ type: 'bank', name: 'Wise', currency: 'USD', openingBalance: '100' });

      // Tháng 9: thu 10tr vào VCB, tiêu 2tr bằng VCB, tiêu 1tr bằng thẻ.
      await recordTransactions([
        { amount: '10000000', type: 'income', account: 'VCB', category: 'Lương', occurredOn: '2026-09-05' },
        { amount: '2000000', type: 'expense', account: 'VCB', category: 'Ăn uống', occurredOn: '2026-09-20' },
        { amount: '1000000', type: 'expense', account: 'Thẻ Visa', category: 'Mua sắm', occurredOn: '2026-09-25' },
      ]);

      // Tháng 10: chuyển 3tr VCB -> Tiền mặt, trả nợ thẻ 1.5tr từ VCB, tiêu Tiền mặt 400k, đối soát Tiền mặt còn 3tr.
      await recordTransfer({ fromAccount: 'VCB', toAccount: 'Tiền mặt', amount: '3000000', occurredOn: '2026-10-02' });
      await recordTransfer({ fromAccount: 'VCB', toAccount: 'Thẻ Visa', amount: '1500000', occurredOn: '2026-10-05' });
      await recordTransactions([
        { amount: '400000', type: 'expense', account: 'Tiền mặt', category: 'Ăn uống', occurredOn: '2026-10-08' },
        { amount: '20', type: 'expense', account: 'Wise', category: 'Mua sắm', occurredOn: '2026-10-12' },
      ]);
      // Số dư Tiền mặt trước đối soát = 200k + 3tr - 400k = 2.8tr -> điều chỉnh +200k lên 3tr.
      await reconcileAccount({ account: 'Tiền mặt', actualBalance: '3000000', asOf: '2026-10-15' });
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('computes complete wallet statement with opening, flows, adjustment and closing balance', async () => {
    const vcb = await asUser(alice, () =>
      getAccountStatement({ account: 'VCB', from: '2026-10-01', to: '2026-10-31' }),
    );
    expect(vcb).toMatchObject({
      account: { name: 'VCB', type: 'bank', currency: 'VND', archived: false },
      opening_balance: '9000000',
      income: '0',
      expense: '0',
      transfer_in: '0',
      transfer_out: '4500000',
      adjustment: '0',
      net_change: '-4500000',
      closing_balance: '4500000',
      transaction_count: 2,
    });

    const cash = await asUser(alice, () =>
      getAccountStatement({ account: 'Tiền mặt', from: '2026-10-01', to: '2026-10-31' }),
    );
    expect(cash).toMatchObject({
      opening_balance: '200000',
      income: '0',
      expense: '400000',
      transfer_in: '3000000',
      transfer_out: '0',
      adjustment: '200000',
      net_change: '2800000',
      closing_balance: '3000000',
      transaction_count: 3,
    });

    const visa = await asUser(alice, () =>
      getAccountStatement({ account: 'Thẻ Visa', from: '2026-10-01', to: '2026-10-31' }),
    );
    expect(visa).toMatchObject({
      opening_balance: '-1500000',
      transfer_in: '1500000',
      closing_balance: '0',
      net_change: '1500000',
    });
  });

  it('tracks assets, liabilities and net worth across monthly checkpoints', async () => {
    const history = await asUser(alice, () =>
      getNetWorthHistory({ from: '2026-08-01', to: '2026-10-20', interval: 'month' }),
    );
    expect(history.points).toEqual([
      {
        date: '2026-08-31',
        label: '2026-08',
        by_currency: [
          { currency: 'USD', assets: '100.00', liabilities: '0.00', net_worth: '100.00' },
          { currency: 'VND', assets: '1200000', liabilities: '500000', net_worth: '700000' },
        ],
      },
      {
        date: '2026-09-30',
        label: '2026-09',
        by_currency: [
          { currency: 'USD', assets: '100.00', liabilities: '0.00', net_worth: '100.00' },
          { currency: 'VND', assets: '9200000', liabilities: '1500000', net_worth: '7700000' },
        ],
      },
      {
        date: '2026-10-20',
        label: '2026-10',
        by_currency: [
          { currency: 'USD', assets: '80.00', liabilities: '0.00', net_worth: '80.00' },
          { currency: 'VND', assets: '7500000', liabilities: '0', net_worth: '7500000' },
        ],
      },
    ]);
    expect(history.change).toEqual([
      { currency: 'USD', net_change: '-20.00' },
      { currency: 'VND', net_change: '6800000' },
    ]);

    // Hỗ trợ xem lịch sử cho riêng 1 ví (kể cả sau khi lưu trữ).
    await asUser(alice, () => updateAccount('Thẻ Visa', { archived: true }));
    const visaHistory = await asUser(alice, () =>
      getNetWorthHistory({ from: '2026-09-01', to: '2026-10-20', account: 'Thẻ Visa' }),
    );
    expect(visaHistory.account).toMatchObject({ name: 'Thẻ Visa' });
    expect(visaHistory.points.map((p) => p.by_currency[0]!.net_worth)).toEqual(['-1500000', '0']);
    expect(visaHistory.change).toEqual([{ currency: 'VND', net_change: '1500000' }]);
  });
});
