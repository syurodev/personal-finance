import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ALL_TOOLS } from '../../test/mcp-client.js';
import { createMcpServer } from './mcp-server.factory.js';

describe('createMcpServer', () => {
  it('registers every tool with valid schemas matching ALL_TOOLS', async () => {
    const server = createMcpServer();
    const client = new Client({ name: 'unit', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...ALL_TOOLS].sort());
      const { prompts } = await client.listPrompts();
      expect(prompts.map((p) => p.name)).toContain('month_end_review');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
