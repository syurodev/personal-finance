import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FINANCE_READ } from '../../auth/constants.js';
import { ACCOUNT_TYPES } from '../../db/schema/index.js';
import { getAccountStatement, getNetWorthHistory } from '../../ledger/reports.js';
import { runTool } from '../tool-kit.js';
import { accountRef, dateInput, READ_ONLY } from './schemas.js';

export function registerReportTools(server: McpServer): void {
  server.registerTool(
    'get_account_statement',
    {
      title: 'Sao kê ví',
      description:
        'Tổng hợp toàn bộ biến động số dư của một ví trong khoảng from..to (mặc định từ đầu tháng tới hôm nay): số dư đầu kỳ, thu nhập, chi tiêu, chuyển khoản vào/ra, điều chỉnh đối soát, biến động ròng và số dư cuối kỳ. Dùng đúng số liệu trả về.',
      inputSchema: {
        account: accountRef,
        from: dateInput.optional().describe('YYYY-MM-DD; mặc định ngày 01 của tháng chứa to'),
        to: dateInput.optional().describe('YYYY-MM-DD; mặc định hôm nay theo múi giờ người dùng'),
      },
      outputSchema: {
        account: z.object({
          id: z.string(),
          name: z.string(),
          type: z.enum(ACCOUNT_TYPES),
          currency: z.string(),
          archived: z.boolean(),
        }),
        from: z.string(),
        to: z.string(),
        opening_balance: z.string(),
        closing_balance: z.string(),
        net_change: z.string(),
        income: z.string(),
        expense: z.string(),
        transfer_in: z.string(),
        transfer_out: z.string(),
        adjustment: z.string(),
        transaction_count: z.number(),
      },
      annotations: READ_ONLY,
    },
    async ({ account, from, to }) =>
      runTool(
        FINANCE_READ,
        () => getAccountStatement({ account, from, to }),
        (d) =>
          `${d.account.name} (${d.from}..${d.to}): đầu kỳ ${d.opening_balance}, cuối kỳ ${d.closing_balance} ${d.account.currency} (thu ${d.income}, chi ${d.expense}, vào ${d.transfer_in}, ra ${d.transfer_out}).`,
      ),
  );

  server.registerTool(
    'get_net_worth_history',
    {
      title: 'Biến động tài sản ròng',
      description:
        'Theo dõi tổng tài sản (ví dương), tổng nợ (ví âm như thẻ tín dụng/khoản vay) và tài sản ròng theo từng tháng, tuần hoặc ngày (mặc định 6 tháng gần nhất). Truyền account để xem biến động số dư của riêng một ví.',
      inputSchema: {
        from: dateInput.optional().describe('YYYY-MM-DD; mặc định đầu tháng của 5 tháng trước to'),
        to: dateInput.optional().describe('YYYY-MM-DD; mặc định hôm nay'),
        interval: z.enum(['month', 'week', 'day']).optional().describe('Mặc định month'),
        account: accountRef.optional().describe('Chỉ tính cho một ví cụ thể'),
      },
      outputSchema: {
        from: z.string(),
        to: z.string(),
        interval: z.enum(['month', 'week', 'day']),
        account: z.object({ id: z.string(), name: z.string() }).nullable(),
        points: z.array(
          z.object({
            date: z.string(),
            label: z.string(),
            by_currency: z.array(
              z.object({
                currency: z.string(),
                assets: z.string(),
                liabilities: z.string(),
                net_worth: z.string(),
              }),
            ),
          }),
        ),
        change: z.array(z.object({ currency: z.string(), net_change: z.string() })),
      },
      annotations: READ_ONLY,
    },
    async ({ from, to, interval, account }) =>
      runTool(
        FINANCE_READ,
        () => getNetWorthHistory({ from, to, interval, account }),
        (d) => {
          const delta = d.change.map((c) => `${c.net_change} ${c.currency}`).join(', ') || '0';
          return `${d.points.length} mốc (${d.from}..${d.to}); biến động tài sản ròng: ${delta}.`;
        },
      ),
  );
}
