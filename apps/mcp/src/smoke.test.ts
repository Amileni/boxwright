import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('./server.ts', import.meta.url));
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe('MCP server', () => {
  it('lists its tools and designs a 2-way speaker end to end', { timeout: 60000 }, async () => {
    const client = new Client({ name: 'smoke', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(
      expect.arrayContaining([
        'search_drivers',
        'design_speaker',
        'analyse_project',
        'compare_crossovers',
      ]),
    );
    const found = JSON.parse(
      text(await client.callTool({ name: 'search_drivers', arguments: { kind: 'tweeter' } })),
    );
    expect(found.length).toBeGreaterThanOrEqual(3);
    const made = await client.callTool({
      name: 'design_speaker',
      arguments: { driver: 'PC83-4', tweeter: 'DC28F-8', format: 'bookshelf', load: 'vented' },
    });
    const out = JSON.parse(text(made));
    expect(out.summary.crossover.parts.length).toBeGreaterThan(0);
    expect(out.summary.impedance.nominalOhm).toBe(4);
    const cheaper = JSON.parse(
      text(
        await client.callTool({
          name: 'update_project',
          arguments: { project: out.project, changes: { crossover: { goal: 'cost' } } },
        }),
      ),
    );
    expect(cheaper.summary.crossover.totalEur).toBeLessThanOrEqual(out.summary.crossover.totalEur);
    const bad = await client.callTool({ name: 'get_driver', arguments: { id: 'nope' } });
    expect(bad.isError).toBe(true);
    await client.close();
  });
});
