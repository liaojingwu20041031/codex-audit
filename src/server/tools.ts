import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { discoverThreads, getSettings, addHome, reviewContexts } from './sessions';
import { bindProject, startAudit, readThread, readProject, readSubagent, ensureAudit, publicAudit, getAudit } from './audit';
import {getProposal,stageProposal,copyHandoff}from'./proposal';
import {sidechatTargets,forwardToSidechat,previewSidechat}from'./codex';
import { hostConnection, dispatchAudit } from './host';
import { redact } from './privacy';
import {configureAuto,autoStatus,tickAuto,submitAutoReview,rememberAutoFiles}from'./auto';
import {threadKey}from'../shared';

export function registerPrivateTools(server: McpServer) {
  function tool(name: string, description: string, schema: Record<string, any>, handler: (args: any, signal: AbortSignal) => Promise<unknown> | unknown, appOnly=true, readOnly=true) {
    registerAppTool(server,name,{
      title:description.split('。')[0],description,inputSchema:schema,
      _meta:{ui:{visibility:appOnly?['app']:['model','app']}},
      annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint:name==='audit_dispatch'},
    },async(args,extra)=>{
      try {
        const input={...args};if(schema.auditId){const scope=await ensureAudit(input.reviewId??input.auditId,name==='continue_codex_review');input.auditId=scope.id;input.reviewId=scope.reviewId;}
        const data=await handler(input,extra.signal);
        return {content:[{type:'text' as const,text:appOnly?'面板操作完成。':JSON.stringify(data)}],_meta:{audit:data}};
      }catch(e){return {isError:true,content:[{type:'text' as const,text:redact(e instanceof Error?e.message:'操作失败。').text}],_meta:{audit:{deliveryState:(e as {deliveryState?:string}).deliveryState??'not-sent',...((e as {code?:string}).code==='AUDIT_SCOPE_EXPIRED'?{code:'AUDIT_SCOPE_EXPIRED'}:{})}}};}
    });
  }
  tool('audit_status','读取面板连接状态。不会调用模型。',{},async()=>({settings:await getSettings(),canDispatch:!!await hostConnection()}));
  tool('audit_auto_status','读取本主线程自动审核状态、动态倒计时依据与有限最近记录，不发起模型。',{threadId:z.string().min(1).max(100),sourceId:z.string().max(300)},a=>autoStatus(a.threadId,a.sourceId));
  tool('audit_auto_save','用户保存本任务自动审核间隔及两个独立人工锚点。开启即表达红线内调控授权，GPT侧聊按实际宿主权限亲自下发；暂停不撤回已经发送的消息。',{reviewId:z.string().uuid(),enabled:z.boolean(),intervalMinutes:z.number().positive().max(525600),goal:z.string().max(20000),reviewGuidance:z.string().max(20000).optional(),taskFile:z.string().max(1000).optional(),targetId:z.string().max(100).optional(),pauseOnly:z.boolean().default(false)},a=>configureAuto(a),true,false);
  tool('audit_auto_now','用户立即发起本任务自动审核，绕过无变化预检和冷却，仍遵守模型实际完成的单飞锁。',{threadId:z.string().min(1).max(100),sourceId:z.string().max(300)},async a=>{await tickAuto(threadKey({id:a.threadId,sourceId:a.sourceId}),true);return autoStatus(a.threadId,a.sourceId);},true,false);
  tool('submit_auto_review','提交本runId的完整自动审核分析。OK不转GPT；NEED_ACTION由已启用自动审核的本任务通道全文交GPT复核。不要写人工草稿。',{runId:z.string().uuid(),verdict:z.enum(['OK','NEED_ACTION']),analysis:z.string().min(1).max(200000),waitingUntil:z.iso.datetime({offset:true}).optional()},a=>submitAutoReview(a.runId,a.verdict,a.analysis,a.waitingUntil),false,false);
  tool('list_codex_threads','列出 Windows 和已运行 WSL 的最近 Codex 主线程元数据。不会唤醒已停止的发行版；后续取证沿用本审核会话的 reviewId，不要求用户重复打开面板。',{
    refresh:z.boolean().default(false),includeChildren:z.boolean().default(false),
  },async(a,s)=>{const r=await discoverThreads(a.refresh,s);return JSON.parse(JSON.stringify({...r,threads:r.threads.filter(t=>a.includeChildren||!t.subagent).slice(0,100)},(_key,value)=>typeof value==='string'?redact(value).text:value));},false);
  tool('audit_add_home','添加本插件的会话来源。',{home:z.string().min(1).max(1000)},async a=>{await addHome(a.home);return {ok:true};},true,false);
  tool('audit_select','绑定用户选定线程的工作区。',{threadId:z.string().min(1).max(100),sourceId:z.string().max(300).optional(),root:z.string().max(1000).optional()},a=>bindProject(a.threadId,a.root,a.sourceId),true,false);
  tool('audit_start','用户点击开始后创建审核范围与本轮人工意见。',{threadId:z.string().min(1).max(100),sourceId:z.string().max(300).optional(),mode:z.enum(['progress','innovation']),opinion:z.string().max(4000).default(''),root:z.string().max(1000).optional(),forceFull:z.boolean().default(false),replaceSession:z.boolean().default(false),reviewId:z.string().uuid().optional(),focusChildren:z.array(z.string().max(100)).max(30).default([])},a=>startAudit(a.threadId,a.mode,a.opinion,a.root,a.sourceId,a.forceFull,a.focusChildren,a.replaceSession,a.reviewId),true,false);
  tool('read_codex_thread','优先读取当前任务与最新用户纠偏，再看进展及子代理花名册。view=users 可完整分页取用户原话；historyQuery 从近期命中开始，direction 可选 forward。按 next 的 cursor/textOffset 继续，不能把有界窗口或上次快照当完整已审核历史。view=progress 可继续取近期摘要之外的进展。默认不返回工具调用脚本。',{
    auditId:z.string().uuid().optional(),reviewId:z.string().uuid().optional(),historyQuery:z.string().max(200).optional(),view:z.enum(['summary','users','history','progress']).default('summary'),cursor:z.number().int().nonnegative().optional(),textOffset:z.number().int().nonnegative().optional(),direction:z.enum(['backward','forward']).default('backward'),
  },(a,s)=>readThread(a.auditId,a.historyQuery,s,a),false);
  tool('read_codex_subagent','按需钻取本次主线程明确关联且同来源的子代理。childId 只能来自 read_codex_thread 的花名册；返回必要工具参数、执行错误现场及有界覆盖范围，不接受任意子线程。',{
    auditId:z.string().uuid().optional(),reviewId:z.string().uuid().optional(),childId:z.string().min(1).max(100),cursor:z.number().int().nonnegative().optional(),direction:z.enum(['backward','forward']).default('backward'),
  },(a,s)=>readSubagent(a.auditId,a.childId,a.cursor,s,a.direction),false);
  tool('read_project_diff','读取审核线程绑定工作区的 Git HEAD、状态与有界 Diff。需要核对方案、已提交代码或实验日志时，以 files 指定最多 8 个相对文件路径；无 Git 项目仍可读指定文件。不扫描全部源码，拒绝敏感文件与越界。',{
    auditId:z.string().uuid().optional(),reviewId:z.string().uuid().optional(),files:z.array(z.string().max(1000)).max(8).default([]),
  },async(a,s)=>{const result=await readProject(a.auditId,a.files,s);await rememberAutoFiles(a.auditId,a.files);return result;},false);
  tool('continue_codex_review','在本原生聊天中按需开始新一轮取证，恢复持续关联及当前工程，不调用模型、不发送消息。使用首条审核消息里的 reviewId（也兼容旧 auditId），用户无需手输ID；纯数学或方案讨论不必调用。',{auditId:z.string().uuid().optional(),reviewId:z.string().uuid().optional()},a=>publicAudit(getAudit(a.auditId)),false,false);
  tool('audit_reviews','只读列出所选主线程已有的独立审核会话。',{threadId:z.string().min(1).max(100),sourceId:z.string().max(300)},a=>reviewContexts(a.threadId,a.sourceId));
  tool('audit_dispatch','用户点击开始后通过官方接口发起或接续 Gemini 审核。仅发送本次已生成的短指令。',{auditId:z.string().uuid()},a=>dispatchAudit(a.auditId),true,false);
  tool('submit_audit_proposal','保存讨论中的草案或定稿；text 只提交纯技术方案正文，保留证据、推导、边界与验收要求，不加候选声明、授权规则或转发模板。按审核会话持久保存；final 不代表发送，用户可在面板确认草案或定稿作为正式调控方案。',{auditId:z.string().uuid().optional(),reviewId:z.string().uuid().optional(),text:z.string().min(1).max(20000),status:z.enum(['draft','final']).default('draft')},async a=>{const p=await stageProposal(a.auditId,a.text,'Gemini 候选',undefined,undefined,a.status);return {version:p.version,auditId:p.auditId,reviewId:p.reviewId,status:p.status,sent:false};},false,false);
  tool('read_audit_proposal','按本聊天持久关联读取已保存草案或定稿的正文、版本和状态；不发送。',{auditId:z.string().uuid().optional(),reviewId:z.string().uuid().optional()},async a=>{const scope=getAudit(a.auditId),r=await getProposal(scope.threadId,scope.sourceId,scope.reviewId,true),p=r.proposal;return {reviewId:scope.reviewId,proposal:p?{version:p.version,status:p.status,body:p.body,opinion:p.opinion,updatedAt:p.updatedAt}:undefined};},false);
  tool('audit_get_proposal','读取所选审核会话持久保存的草案/定稿和转发状态。',{threadId:z.string().min(1).max(100),sourceId:z.string().max(300),reviewId:z.string().uuid().optional(),metadataOnly:z.boolean().default(false)},a=>getProposal(a.threadId,a.sourceId,a.reviewId,a.metadataOnly));
  tool('audit_stage_proposal','用户导入或修订定稿，显式保存本版人工意见；不发送。',{auditId:z.string().uuid(),text:z.string().min(1).max(20000),opinion:z.string().max(4000).optional(),status:z.enum(['draft','final']).default('draft'),expectedVersion:z.number().int().nonnegative()},a=>stageProposal(a.auditId,a.text,'用户导入或修订',a.expectedVersion,a.opinion,a.status),true,false);
  tool('audit_confirm_export','用户确认当前同版本文本后准备复制；不自动发送；用户可在接收聊天明确交接。',{auditId:z.string().uuid(),version:z.number().int().positive(),text:z.string().min(1).max(40000),previewId:z.string().uuid().optional(),confirmation:z.literal('用户确认当前定稿仅复制，不发送')},a=>copyHandoff(a.auditId,a.version,a.text,a.previewId));
  tool('audit_sidechats','只读自动发现当前主线程直接关联的 GPT 侧聊，并经桌面客户端核对。历史转交仅作兼容来源，不按目录或标题猜测，不发送。',{auditId:z.string().uuid()},a=>sidechatTargets(a.auditId));
  tool('audit_preview_forward','从已保存的纯技术正文和实际绑定生成用户定稿交接的完整预览，不发送。用户确认后发送此同一全文。',{auditId:z.string().uuid(),targetId:z.string().min(1).max(100),version:z.number().int().positive(),text:z.string().min(1).max(40000)},a=>previewSidechat(a.auditId,a.targetId,a.version,a.text));
  tool('audit_forward','用户确认版本、全文和 GPT 侧聊后，将本版作为正式调控方案转发同一全文。GPT 按已定方向校验工程现场并下发可执行任务；模型无此工具权限。',{auditId:z.string().uuid(),targetId:z.string().min(1).max(100),version:z.number().int().positive(),text:z.string().min(1).max(40000),previewId:z.string().uuid(),confirmation:z.literal('用户确认定稿和目标GPT侧聊并转发')},a=>forwardToSidechat(a.auditId,a.targetId,a.version,a.text,a.previewId),true,false);
}
