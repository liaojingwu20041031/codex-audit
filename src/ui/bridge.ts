import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

export const app = new App({ name: 'Codex 独立审核', version: '0.3.1' }, {});
function theme(ctx: ReturnType<typeof app.getHostContext>) {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}
app.onhostcontextchanged = theme;
export async function connect() {
  await app.connect();
  theme(app.getHostContext());
  return app.getHostCapabilities();
}
export async function call<T>(name: string, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  const result = await app.callServerTool({ name, arguments: args }, { signal, timeout: 90000 });
  if (result.isError) throw Object.assign(new Error(result.content.filter(c => c.type === 'text').map(c => c.text).join('\n')),{deliveryState:(result._meta?.audit as {deliveryState?:string})?.deliveryState,code:(result._meta?.audit as {code?:string})?.code});
  return result._meta?.audit as T;
}
