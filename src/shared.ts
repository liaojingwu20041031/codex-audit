export const modes = [
  { id: 'progress', name: '进展审核', description: '核对目标、路线、实现与实验，发现值得干预的问题' },
  { id: 'innovation', name: '探索创新', description: '从人工想法出发，寻找新表达、技术路线与最小实验' },
] as const;
export type ModeId = typeof modes[number]['id'];
// Codex timestamps: timezone-qualified ISO, 10-digit Unix seconds, or 13-digit milliseconds.
export function isoTime(value:unknown):string|undefined{
  if(typeof value!=='string'&&typeof value!=='number')return;
  const text=String(value);let milliseconds:number;
  if(/^\d{10}(?:\.\d{1,9})?$/.test(text))milliseconds=Number(text)*1000;
  else if(/^\d{13}(?:\.\d{1,3})?$/.test(text))milliseconds=Number(text);
  else if(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(text))milliseconds=Date.parse(text);
  else return;
  if(Number.isFinite(milliseconds)&&Math.abs(milliseconds)<=8640000000000000)return new Date(milliseconds).toISOString();
}
export type Source = { id: string; name: string; kind: 'windows' | 'wsl'; home?: string; distro?: string };
export type Thread = {
  id: string; title: string; project: string; cwd: string; sourceId: string;
  parentId?: string; forkedFrom?: string; subagent: boolean;
  lastActivity?: string; state: '最近有活动' | '已确认运行中' | '历史会话' | '状态未知' | '本轮已结束' | '本轮已中断';
  archived: boolean; notes: string[];
  childCount?: number; abnormalChildren?: number; taskSummary?: string; finalReport?: string; observedErrors?: number;
};
export const threadKey=(t: Pick<Thread,'id'|'sourceId'>)=>`${t.sourceId}|${t.id}`;
export type Section = { id: string; label: string; source: string; text: string; kind: 'goal' | 'user' | 'codex' | 'project' | 'history'; continuation?:{view:'users';direction:'forward'|'backward';cursor:number;textOffset:number} };
export type DeliveryState='not-sent'|'sent'|'unknown';
export type FileFrame = { size:number; end:number; dev:string; ino:string; birth:number; prefixLength:number; prefixHash:string; boundaryHash:string };
export type Baseline = { auditId:string; frame:FileFrame; evidenceAt:string; submittedAt:string; gitHead?:string;conversationId?:string };
export type ProjectBinding = { root:string; available:boolean; confirmed:boolean; gitState:'repository'|'unborn'|'non-git'|'unavailable'; note:string; candidates:{root:string;source:string}[]; baseline?:Baseline; baselineValid?:boolean };
export type ReviewSession={reviewId?:string;conversationId?:string;title:string;projectRoot:string;uncertain?:boolean};
export type ReviewContext=ReviewSession&{id:string;threadId:string;sourceId:string;threadFile:string;cwd:string;threadTitle:string;workspaceConfirmed:boolean;mode:ModeId;opinion:string;focusChildren:string[];auditIds:string[];updatedAt:string};
export type Audit = { id: string; reviewId:string; threadId: string; sourceId: string; title: string; projectRoot: string; workspaceConfirmed:boolean; gitState:ProjectBinding['gitState']; binding:ProjectBinding; mode: ModeId; opinion:string; prompt: string; conversationId?: string; reviewSession?:ReviewSession; reviewMode:'full'|'incremental'; baselineNote:string };
export type Proposal={status?:'draft'|'final';auditId:string;reviewId?:string;threadId:string;sourceId:string;projectRoot:string;version:number;body:string;opinion:string;text:string;origin:'Gemini 候选'|'用户导入或修订';updatedAt:string};
export type AutoResult={verdict:'APPLIED'|'REJECTED'|'NEEDS_USER'|'INCOMPLETE';reason:string;actions:string};
export type AutoRun={id:string;auditId:string;goal:string;reviewGuidance?:string;revision:number;startedAt:string;deadline:string;stage:'gemini'|'gpt';delivery?:DeliveryState;signature?:string;stalled?:boolean;observedRunning?:boolean;receiptFrom?:number;receiptCursor?:number;receipt?:string;gptRead?:{cursor?:string;itemCursor?:string;turnId?:string;status?:string};gemini?:{verdict:'OK'|'NEED_ACTION';analysis:string;waitingUntil?:string};gpt?:AutoResult};
export type AutoRecord={id:string;at:string;revision?:number;status:string;summary:string;analysis?:string;result?:AutoResult};
export type AutoReview={threadId:string;sourceId:string;reviewId:string;projectRoot:string;targetId:string;targetTitle:string;enabled:boolean;intervalMinutes:number;goal:string;reviewGuidance:string;taskFile?:string;revision:number;nextAt:string;status:string;summary:string;run?:AutoRun;records:AutoRecord[];signature?:string;pendingChanges?:boolean;frame?:FileFrame;scanCursor?:number;threadDigest?:string;progressAt?:string;quietChecks:number;stagnationSignature?:string;stagnationAt?:string;waitingUntil?:string;watchedFiles:string[];lastAction?:string};
export type Settings = { homes: string[]; projects: string[]; recent: string[]; bindings?:Record<string,string>; baselines?:Record<string,Baseline>;reviewSessions?:Record<string,ReviewSession>;reviews?:Record<string,ReviewContext>;proposals?:Record<string,Proposal>;forwardAttempts?:Record<string,{state:DeliveryState;targetId:string;updatedAt:string}>;autoReviews?:Record<string,AutoReview> };
export const modeAdvice: Record<ModeId, string> = {
  progress: '核对当前用户目标与硬约束、路线偏离、实际完成和验证证据。独立深查数学/算法/数值稳定性/实现；检查基线、消融、评价指标、原始数据与混杂因素；追溯失败路线，重审错误假设，不复读已证伪方案。不把口头宣称当实验观察。',
  innovation: '优先核验人工意见与创新设想，可反驳并延伸；探索跨域数学表达、论文、成熟开源路线。核验来源，保留反例、成立条件、预期收益与风险，给出低成本最小实验；不因实现困难否定潜力，不将假设写成事实。',
};
