import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FINANCE_READ, FINANCE_WRITE } from '../../auth/constants.js';
import { CATEGORY_KINDS } from '../../db/schema/index.js';
import { createCategory, listCategories, updateCategory } from '../../ledger/categories.js';
import { runTool } from '../tool-kit.js';
import { categoryRef, categoryView, READ_ONLY, WRITE } from './schemas.js';

export function registerCategoryTools(server: McpServer): void {
  server.registerTool(
    'list_categories',
    {
      title: 'Danh sách danh mục',
      description:
        'Liệt kê danh mục thu/chi (dạng phẳng kèm parent_id và archived). Dùng include_archived=true để xem cả danh mục đã lưu trữ.',
      inputSchema: {
        include_archived: z.boolean().optional().describe('Mặc định false'),
        kind: z.enum(CATEGORY_KINDS).optional().describe('Lọc theo expense hoặc income'),
      },
      outputSchema: {
        categories: z.array(categoryView),
      },
      annotations: READ_ONLY,
    },
    async ({ include_archived, kind }) =>
      runTool(
        FINANCE_READ,
        () => listCategories({ includeArchived: include_archived, kind }),
        (d) => `Có ${d.categories.length} danh mục.`,
      ),
  );

  server.registerTool(
    'create_category',
    {
      title: 'Tạo danh mục',
      description: 'Tạo danh mục thu hoặc chi; có thể đặt dưới một danh mục cấp 1 (tối đa 2 cấp). Hỏi người dùng trước khi tạo.',
      inputSchema: {
        name: z.string(),
        kind: z.enum(CATEGORY_KINDS).describe('expense = danh mục chi, income = danh mục thu'),
        parent: categoryRef.optional().describe('Danh mục cha cấp 1, cùng loại'),
      },
      outputSchema: categoryView.shape,
      annotations: WRITE,
    },
    async ({ name, kind, parent }) =>
      runTool(FINANCE_WRITE, () => createCategory({ name, kind, parent }), (c) => `Đã tạo danh mục "${c.name}".`),
  );

  server.registerTool(
    'update_category',
    {
      title: 'Sửa danh mục',
      description: 'Đổi tên, đổi danh mục cha (parent=null để thành cấp 1), lưu trữ hoặc mở lại danh mục.',
      inputSchema: {
        category: categoryRef,
        name: z.string().optional(),
        parent: categoryRef.nullable().optional(),
        archived: z.boolean().optional(),
      },
      outputSchema: categoryView.shape,
      annotations: WRITE,
    },
    async ({ category, name, parent, archived }) =>
      runTool(
        FINANCE_WRITE,
        () => updateCategory(category, { name, parent, archived }),
        (c) => `Đã cập nhật danh mục "${c.name}".`,
      ),
  );
}
