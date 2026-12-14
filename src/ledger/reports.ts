import { Decimal } from 'decimal.js';
import { and, asc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import { assertDateRange, parseIsoDate, todayIn } from '../common/dates.js';
import { addDays, addMonths, buildCheckpoints, type HistoryInterval, monthOf } from '../common/periods.js';
import { currentContext } from '../db/request-context.js';
import { type AccountType, ledgerTransaction } from '../db/schema/index.js';
import { type Currency, parseCurrency } from '../money/currency.js';
import { formatAmount } from '../money/money.js';
import { accountBalances, loadAccounts, resolveAccount } from './accounts.js';
import { getUserSettings } from './user-settings.js';

export type AccountStatement = {
  account: { id: string; name: string; type: AccountType; currency: string; archived: boolean };
  from: string;
  to: string;
  opening_balance: string;
  closing_balance: string;
  net_change: string;
  income: string;
  expense: string;
  transfer_in: string;
  transfer_out: string;
  adjustment: string;
  transaction_count: number;
};

export type NetWorthPointCurrency = {
  currency: string;
  assets: string;
  liabilities: string;
  net_worth: string;
};

export type NetWorthPoint = {
  date: string;
  label: string;
  by_currency: NetWorthPointCurrency[];
};

export type NetWorthHistory = {
  from: string;
  to: string;
  interval: HistoryInterval;
  account: { id: string; name: string } | null;
  points: NetWorthPoint[];
  change: Array<{ currency: string; net_change: string }>;
};

const t = ledgerTransaction;

async function resolveDateSpan(fromInput?: string, toInput?: string, defaultMonthsBack = 0): Promise<{ from: string; to: string }> {
  const today = todayIn((await getUserSettings()).timezone);
  const to = toInput ? parseIsoDate(toInput, 'to') : today;
  const from = fromInput
    ? parseIsoDate(fromInput, 'from')
    : `${defaultMonthsBack > 0 ? addMonths(monthOf(to), -defaultMonthsBack) : monthOf(to)}-01`;
  assertDateRange(from, to);
  return { from, to };
}

export async function getAccountStatement(input: {
  account: string;
  from?: string;
  to?: string;
}): Promise<AccountStatement> {
  const { tx } = currentContext();
  const account = await resolveAccount(input.account, { allowArchived: true });
  const { from, to } = await resolveDateSpan(input.from, input.to, 0);
  const currency = parseCurrency(account.currency);

  const [prior] = await tx
    .select({ total: sql<string>`coalesce(sum(${t.amount}), 0)::text` })
    .from(t)
    .where(and(eq(t.accountId, account.id), isNull(t.deletedAt), lt(t.occurredOn, from)));

  const [flows] = await tx
    .select({
      income: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.kind} = 'standard' and ${t.amount} > 0), 0)::text`,
      expense: sql<string>`coalesce(sum(-${t.amount}) filter (where ${t.kind} = 'standard' and ${t.amount} < 0), 0)::text`,
      transferIn: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.kind} = 'transfer' and ${t.amount} > 0), 0)::text`,
      transferOut: sql<string>`coalesce(sum(-${t.amount}) filter (where ${t.kind} = 'transfer' and ${t.amount} < 0), 0)::text`,
      adjustment: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.kind} = 'adjustment'), 0)::text`,
      count: sql<number>`count(*)::int`,
    })
    .from(t)
    .where(and(eq(t.accountId, account.id), isNull(t.deletedAt), gte(t.occurredOn, from), lte(t.occurredOn, to)));

  const opening = new Decimal(account.openingBalance).plus(prior?.total ?? '0');
  const income = new Decimal(flows?.income ?? '0');
  const expense = new Decimal(flows?.expense ?? '0');
  const transferIn = new Decimal(flows?.transferIn ?? '0');
  const transferOut = new Decimal(flows?.transferOut ?? '0');
  const adjustment = new Decimal(flows?.adjustment ?? '0');
  const netChange = income.minus(expense).plus(transferIn).minus(transferOut).plus(adjustment);
  const closing = opening.plus(netChange);

  return {
    account: {
      id: account.id,
      name: account.name,
      type: account.type,
      currency,
      archived: account.archivedAt !== null,
    },
    from,
    to,
    opening_balance: formatAmount(opening, currency),
    closing_balance: formatAmount(closing, currency),
    net_change: formatAmount(netChange, currency),
    income: formatAmount(income, currency),
    expense: formatAmount(expense, currency),
    transfer_in: formatAmount(transferIn, currency),
    transfer_out: formatAmount(transferOut, currency),
    adjustment: formatAmount(adjustment, currency),
    transaction_count: flows?.count ?? 0,
  };
}

export async function getNetWorthHistory(input: {
  from?: string;
  to?: string;
  interval?: HistoryInterval;
  account?: string;
}): Promise<NetWorthHistory> {
  const { tx } = currentContext();
  const { from, to } = await resolveDateSpan(input.from, input.to, 5);
  const interval: HistoryInterval = input.interval ?? 'month';
  const checkpoints = buildCheckpoints(from, to, interval);

  const target = input.account ? await resolveAccount(input.account, { allowArchived: true }) : null;
  const accounts = target ? [target] : await loadAccounts({ includeArchived: true });
  const initialBalances = await accountBalances(addDays(from, -1));

  const running = new Map<string, Decimal>();
  for (const acc of accounts) {
    running.set(acc.id, new Decimal(initialBalances.get(acc.id) ?? acc.openingBalance));
  }

  const deltas = await tx
    .select({
      accountId: t.accountId,
      occurredOn: t.occurredOn,
      delta: sql<string>`sum(${t.amount})::text`,
    })
    .from(t)
    .where(
      and(
        isNull(t.deletedAt),
        gte(t.occurredOn, from),
        lte(t.occurredOn, to),
        ...(target ? [eq(t.accountId, target.id)] : []),
      ),
    )
    .groupBy(t.accountId, t.occurredOn)
    .orderBy(asc(t.occurredOn));

  const activeCurrencies = new Set<Currency>();
  for (const acc of accounts) {
    if (target || acc.archivedAt === null) activeCurrencies.add(parseCurrency(acc.currency));
  }

  const rawPoints: Array<{
    date: string;
    label: string;
    totals: Map<Currency, { assets: Decimal; liabilities: Decimal; net: Decimal }>;
  }> = [];

  let deltaIndex = 0;
  for (const checkpoint of checkpoints) {
    while (deltaIndex < deltas.length && deltas[deltaIndex]!.occurredOn <= checkpoint.date) {
      const row = deltas[deltaIndex]!;
      const current = running.get(row.accountId);
      if (current !== undefined) running.set(row.accountId, current.plus(row.delta));
      deltaIndex += 1;
    }

    const totals = new Map<Currency, { assets: Decimal; liabilities: Decimal; net: Decimal }>();
    for (const acc of accounts) {
      const balance = running.get(acc.id) ?? new Decimal(0);
      const currency = parseCurrency(acc.currency);
      if (!activeCurrencies.has(currency) && balance.isZero()) continue;
      if (!balance.isZero()) activeCurrencies.add(currency);
      const bucket = totals.get(currency) ?? {
        assets: new Decimal(0),
        liabilities: new Decimal(0),
        net: new Decimal(0),
      };
      if (balance.greaterThan(0)) bucket.assets = bucket.assets.plus(balance);
      else if (balance.lessThan(0)) bucket.liabilities = bucket.liabilities.plus(balance.negated());
      bucket.net = bucket.net.plus(balance);
      totals.set(currency, bucket);
    }
    rawPoints.push({ date: checkpoint.date, label: checkpoint.label, totals });
  }

  const currencies = [...activeCurrencies].sort((a, b) => a.localeCompare(b));
  const points: NetWorthPoint[] = rawPoints.map((point) => ({
    date: point.date,
    label: point.label,
    by_currency: currencies.map((currency) => {
      const bucket = point.totals.get(currency);
      return {
        currency,
        assets: formatAmount(bucket?.assets ?? 0, currency),
        liabilities: formatAmount(bucket?.liabilities ?? 0, currency),
        net_worth: formatAmount(bucket?.net ?? 0, currency),
      };
    }),
  }));

  const first = rawPoints[0];
  const last = rawPoints[rawPoints.length - 1];
  const change = currencies.map((currency) => {
    const startNet = first?.totals.get(currency)?.net ?? new Decimal(0);
    const endNet = last?.totals.get(currency)?.net ?? new Decimal(0);
    return { currency, net_change: formatAmount(endNet.minus(startNet), currency) };
  });

  return {
    from,
    to,
    interval,
    account: target ? { id: target.id, name: target.name } : null,
    points,
    change,
  };
}
