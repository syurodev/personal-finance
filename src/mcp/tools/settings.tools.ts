import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FINANCE_READ, FINANCE_WRITE } from '../../auth/constants.js';
import { getSettingsView, updateUserSettings } from '../../ledger/user-settings.js';
import { runTool } from '../tool-kit.js';
import { READ_ONLY, WRITE } from './schemas.js';

const settingsShape = {
  timezone: z.string(),
  base_currency: z.string(),
  supported_currencies: z.array(z.string()),
};

export function registerSettingsTools(server: McpServer): void {
  server.registerTool(
    'get_settings',
    {
      title: 'Cài đặt người dùng',
      description: 'Xem múi giờ (IANA), tiền tệ mặc định (base_currency) và danh sách tiền tệ được hỗ trợ.',
      outputSchema: settingsShape,
      annotations: READ_ONLY,
    },
    async () =>
      runTool(
        FINANCE_READ,
        () => getSettingsView(),
        (d) => `Múi giờ ${d.timezone}, tiền tệ mặc định ${d.base_currency}.`,
      ),
  );

  server.registerTool(
    'update_settings',
    {
      title: 'Cập nhật cài đặt',
      description:
        'Đổi múi giờ (IANA, ví dụ "Asia/Ho_Chi_Minh", "Asia/Tokyo") hoặc tiền tệ mặc định cho ví mới và ngân sách (VND, USD, EUR, JPY, SGD, THB). Hỏi người dùng trước khi đổi.',
      inputSchema: {
        timezone: z.string().optional().describe('Tên múi giờ IANA'),
        base_currency: z.string().optional().describe('Mã tiền tệ mặc định'),
      },
      outputSchema: settingsShape,
      annotations: WRITE,
    },
    async ({ timezone, base_currency }) =>
      runTool(
        FINANCE_WRITE,
        () => updateUserSettings({ timezone, baseCurrency: base_currency }),
        (d) => `Đã cập nhật: múi giờ ${d.timezone}, tiền tệ mặc định ${d.base_currency}.`,
      ),
  );
}
