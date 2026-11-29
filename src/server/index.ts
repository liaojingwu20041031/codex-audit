import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, getUiCapability, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { registerPrivateTools } from './tools';
import {startAutoScheduler,stopAutoScheduler}from'./auto';

const server = new McpServer({ name: 'codex-audit', version: '0.3.0' });
const uri = 'ui://codex-audit/panel.html';
registerAppTool(server, 'open_audit', {
  title: 'Codex 独立科研与工程审核',
  description: '打开中文审核侧栏。选择线程、核对任务工程，点击开始后由 Gemini 按需取证，用户确认交接后，GPT 核验成立部分直接下发明确主线程。打开面板不调用模型。',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  _meta: { ui: { resourceUri: uri }, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Codex 独立审核' }] } },
}, async () => ({ content: [{ type: 'text', text: '审核侧栏已就绪。请选择 Codex 对话，核对显示的任务工程后开始独立审核；Gemini 按需取证，用户确认交接后，GPT 侧边聊天核验成立部分并直接下发明确主线程。' }] }));
registerAppResource(server, '中文审核面板', uri, { mimeType: RESOURCE_MIME_TYPE }, async () => ({ contents: [{
  uri, mimeType: RESOURCE_MIME_TYPE,
  text: await readFile(path.join(process.env.PLUGIN_ROOT ?? process.cwd(), 'panel.html'), 'utf8'),
  _meta: { ui: { prefersBorder: false, permissions: { clipboardWrite: {} } } },
}] }));

server.server.oninitialized = () => {
  const caps = server.server.getClientCapabilities();
  const extensions = caps?.extensions as Record<string, unknown> | undefined;
  const agy = extensions?.['com.google.antigravity/ui'] as { entrypoints?: string[] } | undefined;
  const compatible = !!getUiCapability(caps) && !!agy?.entrypoints?.includes('aux_pane');
  if (!compatible) return;
  registerPrivateTools(server);
  void startAutoScheduler().catch(e=>console.error('自动审核恢复失败：',e instanceof Error?e.message:'未知错误'));
};
process.stdin.on('end',stopAutoScheduler);
server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error('审核服务启动失败：', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
