import { AppBridge, PostMessageTransport, McpUiMessageRequestSchema } from '@modelcontextprotocol/ext-apps/app-bridge';
const iframe = document.querySelector('iframe')!;
const params = new URLSearchParams(location.search);
const bridge = new AppBridge(null,{name:'Codex Audit 测试宿主',version:'0.1.0'},
  {serverTools:{},...(params.has('manual')?{}:{message:{text:{}}})},
  {hostContext:{theme:params.get('theme')==='dark'?'dark':'light',displayMode:'inline',locale:'zh-CN'}});
bridge.oncalltool = async (request) => {
  const response=await fetch('/tool',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
  return await response.json();
};
// Antigravity extends ui/message params with _meta; keep it in the synthetic host too.
bridge.setRequestHandler(McpUiMessageRequestSchema.extend({params:McpUiMessageRequestSchema.shape.params.passthrough()}), async (request) => {
  const response=await fetch('/message',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request.params)});
  return await response.json();
});
bridge.oninitialized=()=>bridge.sendToolResult({content:[{type:'text',text:'审核侧栏已就绪。'}]});
await bridge.connect(new PostMessageTransport(iframe.contentWindow!,iframe.contentWindow!));
iframe.src='/panel';
