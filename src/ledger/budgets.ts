import { Decimal } from 'decimal.js';
import { and, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { recordAudit } from '../audit/audit.js';
import { todayIn } from '../common/dates.js';
import { DomainError } from '../common/domain-error.js';
import { addMonths, daysInMonth, monthOf, monthRange, parseMonth } from '../common/periods.js';
import { currentContext } from '../db/request-context.js';
import { budget, ledgerTransaction } from '../db/schema/index.js';
import { type Currency, parseCurrency } from '../money/currency.js';
import { formatAmount, parseAmount } from '../money/money.js';
import { descendantIds, loadCategories, resolveCategory } from './categories.js';
import { getUserSettings } from './user-settings.js';

export type BudgetHealth = 'ok' | 'warning' | 'over';

export type BudgetMeasure = { limit: string; spent: string; remaining: string; percent: number; status: BudgetHealth };

export type BudgetItem = BudgetMeasure & { category: { id: string; name: string }; effective_from: string };

export type BudgetStatus = {
  month: string;
  currency: string;
  days_in_month: number;
  days_elapsed: number;
  items: BudgetItem[];
  total: BudgetMeasure | null;
};

export type BudgetSetting = {
  category: { id: string; name: string };
  effective_from: string;
  limit: string | null;
  currency: string;
};

/** Ngưỡng cảnh báo: đã chi từ 80% hạn mức. */
const WARNING_PERCENT = 80;

function measure(limit: Decimal, spent: Decimal, currency: Currency): BudgetMeasure {
  const percent = limit.isZero() ? 0 : spent.div(limit).times(100).toDecimalPlaces(1).toNumber();
  const status: BudgetHealth = spent.greaterThan(limit) ? 'over' : percent >= WARNING_PERCENT ? 'warning' : 'ok';
  return {
    limit: formatAmount(limit, currency),
    spent: formatAmount(spent, currency),
    remaining: formatAmount(limit.minus(spent), currency),
    percent,
    status,
  };
}

export async function setBudget(input: {
  category: string;
  amount: string | null;
  fromMonth?: string;
}): Promise<BudgetSetting> {
  const { tx, userId } = currentContext();
  const settings = await getUserSettings();
  const target = await resolveCategory(input.category, 'expense');
  const effectiveFrom = input.fromMonth
    ? parseMonth(input.fromMonth, 'from_month')
    : monthOf(todayIn(settings.timezone));
  const currency = settings.baseCurrency;
  const amount = input.amount === null ? null : parseAmount(input.amount, currency).toFixed();

  const [row] = await tx
    .insert(budget)
    .values({ userId, categoryId: target.id, amount, currency, effectiveFrom })
    .onConflictDoUpdate({
      target: [budget.userId, budget.categoryId, budget.effectiveFrom],
      set: { amount, currency, updatedAt: new Date() },
    })
    .returning();
  await recordAudit('budget.set', 'budget', [row!.id]);

  return {
    category: { id: target.id, name: target.name },
    effective_from: effectiveFrom,
    limit: amount === null ? null : formatAmount(amount, currency),
    currency,
  };
}

export async function getBudgetStatus(monthInput?: string): Promise<BudgetStatus> {
  const { tx } = currentContext();
  const t = ledgerTransaction;
  const settings = await getUserSettings();
  const today = todayIn(settings.timezone);
  const month = monthInput ? parseMonth(monthInput) : monthOf(today);
  const { from, to } = monthRange(month);
  const length = daysInMonth(month);
  const currentMonth = monthOf(today);
  const daysElapsed = month < currentMonth ? length : month === currentMonth ? Number(today.slice(8, 10)) : 0;

  // Dòng mới nhất (effective_from <= month) của mỗi danh mục quyết định hạn mức tháng đó.
  const rows = await tx.select().from(budget).where(lte(budget.effectiveFrom, month)).orderBy(desc(budget.effectiveFrom));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.categoryId)) latest.set(row.categoryId, row);

  const categories = new Map((await loadCategories()).map((c) => [c.id, c]));
  const active = [...latest.values()].filter((row) => row.amount !== null && categories.has(row.categoryId));

  const items: BudgetItem[] = [];
  for (const row of active) {
    const currency = parseCurrency(row.currency);
    const ids = await descendantIds(row.categoryId);
    const [spentRow] = await tx
      .select({ spent: sql<string>`coalesce(sum(-${t.amount}), 0)::text` })
      .from(t)
      .where(
        and(
          eq(t.kind, 'standard'),
          isNull(t.deletedAt),
          sql`${t.amount} < 0`,
          eq(t.currency, currency),
          gte(t.occurredOn, from),
          lte(t.occurredOn, to),
          inArray(t.categoryId, ids),
        ),
      );
    const target = categories.get(row.categoryId)!;
    items.push({
      category: { id: target.id, name: target.name },
      effective_from: row.effectiveFrom,
      ...measure(new Decimal(row.amount!), new Decimal(spentRow?.spent ?? '0'), currency),
    });
  }
  items.sort((a, b) => b.percent - a.percent || a.category.name.localeCompare(b.category.name));

  // Tổng không cộng ngân sách của danh mục con khi danh mục cha cũng có ngân sách.
  const budgeted = new Set(active.map((row) => row.categoryId));
  const counted = items.filter((item) => {
    const parentId = categories.get(item.category.id)?.parentId;
    return !(parentId && budgeted.has(parentId));
  });
  const baseCurrency = settings.baseCurrency;
  const total =
    counted.length === 0
      ? null
      : measure(
          counted.reduce((sum, item) => sum.plus(item.limit), new Decimal(0)),
          counted.reduce((sum, item) => sum.plus(item.spent), new Decimal(0)),
          baseCurrency,
        );

  return { month, currency: baseCurrency, days_in_month: length, days_elapsed: daysElapsed, items, total };
}

export type BudgetHistoryEntry = {
  month: string;
  currency: string;
  limit: string | null;
  spent: string;
  remaining: string | null;
  percent: number | null;
  status: BudgetHealth | 'none';
};

export type BudgetHistory = {
  from_month: string;
  to_month: string;
  currency: string;
  category: { id: string; name: string } | null;
  months: BudgetHistoryEntry[];
  summary: {
    months_with_budget: number;
    months_over: number;
    months_warning: number;
    months_ok: number;
    average_spent: string;
  };
};

const MAX_BUDGET_HISTORY_MONTHS = 24;

function enumerateMonths(fromMonth: string, toMonth: string): string[] {
  if (fromMonth > toMonth) {
    throw new DomainError('INVALID_DATE_RANGE', `Khoảng tháng không hợp lệ: from_month (${fromMonth}) sau to_month (${toMonth}).`);
  }
  const months: string[] = [];
  let current = fromMonth;
  while (current <= toMonth) {
    if (months.length >= MAX_BUDGET_HISTORY_MONTHS) {
      throw new DomainError('VALIDATION_ERROR', `Chỉ xem lịch sử ngân sách tối đa ${MAX_BUDGET_HISTORY_MONTHS} tháng.`);
    }
    months.push(current);
    current = addMonths(current, 1);
  }
  return months;
}

export async function getBudgetHistory(
  input: { fromMonth?: string; toMonth?: string; category?: string } = {},
): Promise<BudgetHistory> {
  const { tx } = currentContext();
  const t = ledgerTransaction;
  const settings = await getUserSettings();
  const currentMonth = monthOf(todayIn(settings.timezone));
  const toMonth = input.toMonth ? parseMonth(input.toMonth, 'to_month') : currentMonth;
  const fromMonth = input.fromMonth ? parseMonth(input.fromMonth, 'from_month') : addMonths(toMonth, -5);
  const months = enumerateMonths(fromMonth, toMonth);

  const target = input.category ? await resolveCategory(input.category, 'expense', { allowArchived: true }) : null;
  const targetDescendants = target ? await descendantIds(target.id) : null;

  const budgetRows = await tx
    .select()
    .from(budget)
    .where(and(lte(budget.effectiveFrom, toMonth), ...(target ? [eq(budget.categoryId, target.id)] : [])))
    .orderBy(desc(budget.effectiveFrom));

  const spanFrom = monthRange(fromMonth).from;
  const spanTo = monthRange(toMonth).to;
  const spentRows = await tx
    .select({
      month: sql<string>`to_char(${t.occurredOn}, 'YYYY-MM')`,
      categoryId: t.categoryId,
      currency: t.currency,
      spent: sql<string>`coalesce(sum(-${t.amount}), 0)::text`,
    })
    .from(t)
    .where(
      and(
        eq(t.kind, 'standard'),
        isNull(t.deletedAt),
        sql`${t.amount} < 0`,
        gte(t.occurredOn, spanFrom),
        lte(t.occurredOn, spanTo),
        ...(targetDescendants ? [inArray(t.categoryId, targetDescendants)] : []),
      ),
    )
    .groupBy(sql`to_char(${t.occurredOn}, 'YYYY-MM')`, t.categoryId, t.currency);

  const allCategories = await loadCategories({ includeArchived: true });
  const activeCategoryMap = new Map(allCategories.filter((c) => c.archivedAt === null).map((c) => [c.id, c]));
  const childrenByParent = new Map<string, string[]>();
  for (const cat of allCategories) {
    if (cat.parentId) {
      const list = childrenByParent.get(cat.parentId) ?? [];
      list.push(cat.id);
      childrenByParent.set(cat.parentId, list);
    }
  }

  // spentByKey: `${month}:${currency}:${categoryId}` -> Decimal
  const spentByKey = new Map<string, Decimal>();
  const spentByMonthCurrency = new Map<string, Decimal>();
  for (const row of spentRows) {
    const val = new Decimal(row.spent);
    const mcKey = `${row.month}:${row.currency}`;
    spentByMonthCurrency.set(mcKey, (spentByMonthCurrency.get(mcKey) ?? new Decimal(0)).plus(val));
    if (row.categoryId) {
      const key = `${row.month}:${row.currency}:${row.categoryId}`;
      spentByKey.set(key, (spentByKey.get(key) ?? new Decimal(0)).plus(val));
    }
  }

  const baseCurrency = settings.baseCurrency;
  const entries: BudgetHistoryEntry[] = [];

  for (const month of months) {
    if (target) {
      const activeRow = budgetRows.find((r) => r.effectiveFrom <= month);
      const effectiveRow = activeRow && activeRow.amount !== null ? activeRow : null;
      const currency = effectiveRow ? parseCurrency(effectiveRow.currency) : baseCurrency;
      const spent = spentByMonthCurrency.get(`${month}:${currency}`) ?? new Decimal(0);
      if (effectiveRow) {
        const measured = measure(new Decimal(effectiveRow.amount!), spent, currency);
        entries.push({ month, currency, ...measured });
      } else {
        entries.push({
          month,
          currency,
          limit: null,
          spent: formatAmount(spent, currency),
          remaining: null,
          percent: null,
          status: 'none',
        });
      }
      continue;
    }

    const latest = new Map<string, (typeof budgetRows)[number]>();
    for (const row of budgetRows) {
      if (row.effectiveFrom <= month && !latest.has(row.categoryId)) latest.set(row.categoryId, row);
    }
    const active = [...latest.values()].filter((row) => row.amount !== null && activeCategoryMap.has(row.categoryId));
    const budgetedIds = new Set(active.map((row) => row.categoryId));
    const counted = active.filter((row) => {
      const parentId = activeCategoryMap.get(row.categoryId)?.parentId;
      return !(parentId && budgetedIds.has(parentId));
    });

    if (counted.length === 0) {
      entries.push({
        month,
        currency: baseCurrency,
        limit: null,
        spent: formatAmount(0, baseCurrency),
        remaining: null,
        percent: null,
        status: 'none',
      });
      continue;
    }

    let totalLimit = new Decimal(0);
    let totalSpent = new Decimal(0);
    for (const row of counted) {
      totalLimit = totalLimit.plus(row.amount!);
      const ids = [row.categoryId, ...(childrenByParent.get(row.categoryId) ?? [])];
      for (const id of ids) {
        totalSpent = totalSpent.plus(spentByKey.get(`${month}:${row.currency}:${id}`) ?? 0);
      }
    }
    const measured = measure(totalLimit, totalSpent, baseCurrency);
    entries.push({ month, currency: baseCurrency, ...measured });
  }

  const averageSpent = entries
    .reduce((sum, item) => sum.plus(item.spent), new Decimal(0))
    .div(entries.length);

  return {
    from_month: fromMonth,
    to_month: toMonth,
    currency: baseCurrency,
    category: target ? { id: target.id, name: target.name } : null,
    months: entries,
    summary: {
      months_with_budget: entries.filter((m) => m.status !== 'none').length,
      months_over: entries.filter((m) => m.status === 'over').length,
      months_warning: entries.filter((m) => m.status === 'warning').length,
      months_ok: entries.filter((m) => m.status === 'ok').length,
      average_spent: formatAmount(averageSpent, baseCurrency),
    },
  };
}
