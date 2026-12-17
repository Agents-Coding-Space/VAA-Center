import 'dotenv/config';
import readline from 'node:readline';
import { handleMcpJsonRpc } from './mcpServer.js';

const token = process.env.MCP_TOKEN || '';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const rpc = JSON.parse(trimmed);
    const response = await handleMcpJsonRpc(token, rpc);
    process.stdout.write(JSON.stringify(response) + '\n');
  } catch (err) {
    process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }) + '\n'
    );
  }
});
