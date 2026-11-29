import { readdir, readFile, realpath, mkdir, writeFile, rename, open, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { command } from './commands';
import { headRecords, tailRecords, visibleRecord, userTask, executionEvidence } from './jsonl';
import type { Thread, Source, Settings, Baseline, ReviewSession, ReviewContext, Proposal, DeliveryState } from '../shared';
import { threadKey } from '../shared';

export type LocatedThread = Thread & { file: string };
export const stateDirectory = process.env.CODEX_AUDIT_DATA ?? process.env.PLUGIN_DATA ?? path.join(os.homedir(), '.codex-audit');
let settings: Settings;
let loading:Promise<Settings>|undefined;
export function getSettings(){return loading??=loadSettings();}
async function loadSettings(): Promise<Settings> {
  if (!settings) {
    try {
      const v = JSON.parse(await readFile(path.join(stateDirectory, 'settings.json'), 'utf8'));
      settings = { homes: Array.isArray(v.homes) ? v.homes.filter((x: unknown) => typeof x === 'string') : [], projects: Array.isArray(v.projects) ? v.projects.filter((x: unknown) => typeof x === 'string') : [], recent: Array.isArray(v.recent) ? v.recent.filter((x: unknown) => typeof x === 'string') : [],bindings:v.bindings&&typeof v.bindings==='object'?Object.fromEntries(Object.entries(v.bindings).filter((entry):entry is [string,string]=>typeof entry[1]==='string')):{},baselines:v.baselines&&typeof v.baselines==='object'?v.baselines:{},reviewSessions:v.reviewSessions&&typeof v.reviewSessions==='object'?v.reviewSessions:{},reviews:v.reviews??{},proposals:v.proposals??{},forwardAttempts:v.forwardAttempts??{},autoReviews:v.autoReviews??{} };
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('插件设置无法读取，请检查本插件数据目录。'); settings = { homes: [], projects: [], recent: [] }; }
  }
  for(const c of Object.values(settings.autoReviews??{}))c.reviewGuidance??='';
  return settings;
}
let saving=Promise.resolve();
export async function saveSettings() {
  // MCP reads may finish concurrently; serialize writes to the same small settings file.
  saving=saving.catch(()=>{}).then(async()=>{
    await mkdir(stateDirectory,{recursive:true});const target=path.join(stateDirectory,'settings.json');
    await writeFile(`${target}.tmp`,JSON.stringify(settings,null,2),{mode:0o600});await rename(`${target}.tmp`,target);
  });
  return saving;
}
export async function confirmedProject(key:string){return (await getSettings()).bindings?.[key];}
export async function reviewSession(key:string):Promise<ReviewSession|undefined>{return (await getSettings()).reviewSessions?.[key];}
export async function saveReviewSession(key:string,value:ReviewSession){const s=await getSettings();(s.reviewSessions??={})[key]=value;await saveSettings();}
export async function reviewContext(ref:string){const s=await getSettings();return s.reviews?.[ref]??Object.values(s.reviews??{}).find(r=>r.auditIds.includes(ref));}
export async function saveReviewContext(value:ReviewContext){const s=await getSettings();(s.reviews??={})[value.id]=value;await saveSettings();}
export async function reviewContexts(threadId:string,sourceId:string){return Object.values((await getSettings()).reviews??{}).filter(r=>r.threadId===threadId&&r.sourceId===sourceId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
export async function proposalDelivery(reviewId:string,version:number){return (await getSettings()).forwardAttempts?.[reviewId+'|'+version];}
export async function saveProposalDelivery(reviewId:string,version:number,state:DeliveryState|undefined,targetId:string){
  const s=await getSettings(),key=reviewId+'|'+version;s.forwardAttempts??={};
  if(state)s.forwardAttempts[key]={state,targetId,updatedAt:new Date().toISOString()};else delete s.forwardAttempts[key];
  await saveSettings();
}
export async function confirmProject(key:string,root:string){const s=await getSettings();(s.bindings??={})[key]=root;await saveSettings();}
export const baselineKey=(t:Pick<Thread,'id'|'sourceId'>,root:string,reviewId?:string)=>JSON.stringify([t.sourceId,t.id,root,...(reviewId?[reviewId]:[])]);
export async function getBaseline(key:string):Promise<Baseline|undefined>{
  const b=(await getSettings()).baselines?.[key];
  return b&&typeof b.auditId==='string'&&typeof b.frame?.end==='number'&&typeof b.frame.prefixHash==='string'&&typeof b.frame.ino==='string'?b:undefined;
}
export async function saveBaseline(key:string,value:Baseline){
  const s=await getSettings();(s.baselines??={})[key]=value;
  const keys=Object.keys(s.baselines);for(const k of keys.slice(0,Math.max(0,keys.length-40)))delete s.baselines[k];
  await saveSettings();
}
export async function addHome(home: string) {
  const root = await realpath(home);
  if (!(await readdir(root)).includes('sessions')) throw new Error('请选择包含 sessions 文件夹的 CODEX_HOME。');
  const s = await getSettings();
  if (!s.homes.includes(root)) { s.homes.push(root); await saveSettings(); }
}
export async function authorizeProject(root: string) {
  const actual = await realpath(root);
  await readdir(actual);
  const s = await getSettings();
  if (!s.projects.includes(actual)) { s.projects.push(actual); await saveSettings(); }
  return actual;
}
export async function remember(id: string) {
  const s = await getSettings(); s.recent = [id, ...s.recent.filter(x => x !== id)].slice(0, 10); await saveSettings();
}
export async function sources(): Promise<{ sources: Source[]; notes: string[] }> {
  const s = await getSettings();
  const homes = [...new Set([process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), ...s.homes])];
  const result: Source[] = homes.map((home, i) => ({ id: `local-${i}`, name: i ? `自定义会话目录 ${i}` : 'Windows · Codex', kind: 'windows', home }));
  const notes: string[] = [];
  if (process.platform === 'win32') {
    try {
      const { text } = await command('wsl.exe', ['--list','--quiet'], { encoding: 'utf16le', timeout: 3000 });
      for (const distro of text.replaceAll('\0','').split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith('docker-'))) result.push({ id: `wsl:${distro}`, name: `WSL · ${distro}（选择后读取）`, kind: 'wsl', distro });
    } catch { notes.push('WSL 不可用，Windows 会话仍可正常使用。'); }
  }
  return { sources: result, notes };
}
const threads = new Map<string, LocatedThread>();
const cache = new Map<string, { time: number; threads: Thread[]; notes: string[] }>();
async function selectedHome(source: Source): Promise<string> {
  if (source.home) return source.home;
  if (!source.distro || !/^[\w .-]+$/.test(source.distro)) throw new Error('WSL 发行版名称无效。');
  // Fixed script only; selecting a WSL source is the explicit cold-start action.
  const { text } = await command('wsl.exe', ['--distribution', source.distro, '--exec', '/bin/sh', '-c', 'printf "%s" "${CODEX_HOME:-$HOME/.codex}"'], { timeout: 20000 });
  const linuxHome = text.trim();
  if (!linuxHome.startsWith('/') || linuxHome.includes('\n')) throw new Error('未取得 WSL CODEX_HOME，请通过自定义目录指定。');
  return `\\\\wsl.localhost\\${source.distro}${linuxHome.replaceAll('/', '\\')}`;
}
async function collectFiles(root: string, limit: number, signal?: AbortSignal) {
  const files: string[] = [];
  async function walk(dir: string, depth: number) {
    signal?.throwIfAborted();
    if (depth > 4 || files.length >= limit) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
    for (const entry of entries.sort((a,b) => b.name.localeCompare(a.name))) {
      if (files.length >= limit) break;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && /^\d{2,4}$/.test(entry.name)) await walk(file, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(file);
    }
  }
  await walk(root, 0); return files;
}
export async function listThreads(source: Source, archived = false, refresh = false, signal?: AbortSignal) {
  const sourceId=source.id;
  const key = `${sourceId}:${archived}`;
  const previous = cache.get(key);
  if (!refresh && previous && Date.now() - previous.time < 30000) return { threads: previous.threads, notes: previous.notes, cached: true };
  let home: string;
  try { home = await selectedHome(source); }
  catch (e) { throw new Error(`无法读取所选 WSL 环境：${e instanceof Error ? e.message : String(e)}。可在高级选项配置目录。`); }
  const files = await collectFiles(path.join(home, archived ? 'archived_sessions' : 'sessions'), 1600, signal);
  const notes: string[] = files.length === 1600 ? ['本次最多发现 1600 个会话；更早会话可通过独立 CODEX_HOME 缩小范围。'] : [];
  let titleMap = new Map<string, string>();
  try {
    const handle = await open(path.join(home, 'session_index.jsonl'), 'r');
    try {
      const size = (await handle.stat()).size; const start = Math.max(0, size - 512 * 1024);
      const buffer = Buffer.alloc(size - start); await handle.read(buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8').split('\n'); if (start) lines.shift();
      for (const line of lines) try { const row = JSON.parse(line); if (typeof row.id === 'string' && typeof row.thread_name === 'string') titleMap.set(row.id,row.thread_name); } catch { /* Partial index append. */ }
    } finally { await handle.close(); }
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') notes.push('会话标题索引不可用，使用用户任务摘要。'); }
  const found: LocatedThread[] = []; let failed = 0;
  for (let i = 0; i < files.length; i += 12) {
    signal?.throwIfAborted();
    const batch = await Promise.allSettled(files.slice(i,i+12).map(async file => {
      const row=await readLocatedThread(file,sourceId,archived,titleMap);
      threads.set(threadKey(row), row); found.push(row);
    }));
    failed += batch.filter(r => r.status === 'rejected').length;
  }
  if (failed) notes.push(`${failed} 个会话暂不可读取，未混入其他线程。`);
  const publicThreads = found.sort((a,b) => (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '')).map(({file, ...row}) => row);
  cache.set(key, { time: Date.now(), threads: publicThreads, notes });
  return { threads: publicThreads, notes, cached: false };
}
const fileCache=new Map<string,{size:number;mtime:number;row:LocatedThread}>();
async function readLocatedThread(file:string,sourceId:string,archived=false,titleMap=new Map<string,string>()){
  const info=await stat(file),cached=fileCache.get(sourceId+'|'+file);
  if(cached&&cached.size===info.size&&cached.mtime===info.mtimeMs)return {...cached.row,title:titleMap.get(cached.row.id)??cached.row.title};
  let head = await headRecords(file, 128 * 1024);
  if (!head.records.some(r=>r.type==='session_meta') && head.truncated) head=await headRecords(file,1024*1024);
  const meta = head.records.find(r => r.type === 'session_meta')?.payload;
  if (!meta || typeof meta.id !== 'string' || typeof meta.cwd !== 'string') throw new Error('未取得已知会话头部元数据。');
  const tail = await tailRecords(file, 8, 256 * 1024);
  const context = [...tail.records].reverse().find(r => r.type === 'turn_context' && typeof r.payload?.cwd === 'string');
  const cwd = context?.payload?.cwd ?? meta.cwd;
  const parent = meta.parent_thread_id ?? meta.source?.subagent?.thread_spawn?.parent_thread_id;
  const subagent = !!parent || (typeof meta.source === 'object' && !!meta.source?.subagent) || (typeof meta.source === 'string' && meta.source.startsWith('subagent'));
  const last = [...tail.records].reverse().find(r => r.timestamp)?.timestamp;
  const firstUser = head.records.map(visibleRecord).find(v => v&&userTask(v));
  const title = titleMap.get(meta.id) ?? firstUser?.text.replace(/\s+/g,' ').slice(0,85) ?? `会话 ${meta.id.slice(0,8)}`;
  const row: LocatedThread = { id: meta.id, title, cwd, project: path.win32.basename(cwd.replaceAll('/','\\')), sourceId, subagent, parentId: parent, forkedFrom: meta.forked_from_id, lastActivity: last, state: archived ? '历史会话' : last && Date.now() - Date.parse(last) < 15 * 60 * 1000 ? '最近有活动' : '状态未知', archived, file, notes: meta.history_base ? ['该线程包含分页历史，当前仅读取本地可见段；更早任务可能缺失。'] : [] };
  const report=[...tail.records].reverse().map(visibleRecord).find(v=>v?.role==='assistant');
  row.taskSummary=firstUser?.text.slice(0,240);row.finalReport=report?.text.slice(0,240);row.observedErrors=executionEvidence(tail.records).observedFailures;
  const terminal=[...tail.records].reverse().find(r=>r.type==='event_msg'&&['task_complete','turn_aborted','task_started'].includes(r.payload?.type));
  if(terminal?.payload?.type==='task_complete')row.state='本轮已结束';else if(terminal?.payload?.type==='turn_aborted')row.state='本轮已中断';

  fileCache.set(sourceId+'|'+file,{size:info.size,mtime:info.mtimeMs,row});return row;
}
export async function restoreReviewThread(review:ReviewContext){
  let row:LocatedThread;try{row=await readLocatedThread(review.threadFile,review.sourceId);}catch(e){if(['ENOENT','EACCES'].includes((e as NodeJS.ErrnoException).code??''))throw new Error(review.sourceId.startsWith('wsl:')?'关联的 WSL 会话暂不可读，请确认该发行版可用后重试；已保存的草案仍保留。':'关联的主线程文件暂不可读，请检查来源或在面板重新关联；已保存的草案仍保留。');throw e;}
  if(row.id!==review.threadId||row.subagent)throw new Error('保存的主线程文件身份已变化，请在面板重新关联一次。');
  threads.set(threadKey(row),row);return row;
}
export async function refreshRelatedThreads(parent:LocatedThread,signal?:AbortSignal){
  let root=path.dirname(parent.file);while(path.basename(root)!=='sessions'&&path.dirname(root)!==root)root=path.dirname(root);
  const date=new Date(),day=path.join(String(date.getFullYear()),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0'));
  const dirs=[...new Set([path.dirname(parent.file),...(path.basename(root)==='sessions'?[path.join(root,day),path.join(root,date.toISOString().slice(0,10).replaceAll('-',path.sep))]:[])])];
  const files=new Set(childThreads(parent).map(t=>t.file));let limited=false;
  for(const dir of dirs){const found=await collectFiles(dir,200,signal);if(found.length===200)limited=true;for(const file of found)files.add(file);}
  let failed=0;
  for(const file of files){signal?.throwIfAborted();if(file===parent.file)continue;
    try{const row=await readLocatedThread(file,parent.sourceId);if(row.parentId===parent.id)threads.set(threadKey(row),row);}catch{failed++;}
  }
  return {limited,failed,note:'按需检查主线程所在日期与当前日期目录及已知子代理；未改变的文件复用元数据缓存，不代表全历史完整发现。'};
}
export function getThread(id: string, sourceId?: string) {
  const candidates=[...threads.values()].filter(t=>t.id===id&&(!sourceId||t.sourceId===sourceId));
  if(candidates.length!==1) throw new Error(candidates.length?'同一线程 ID 出现在多个来源，请在面板选择明确来源。':'请先在面板中发现并选择线程。');
  return candidates[0];
}
export function childThreads(t:Pick<Thread,'id'|'sourceId'>){return [...threads.values()].filter(c=>c.sourceId===t.sourceId&&c.parentId===t.id);}
export async function toNativeProject(cwd: string, sourceId: string) {
  if(/^[A-Za-z]:[\\/]/.test(cwd))return cwd;
  if (!sourceId.startsWith('wsl:')) return cwd;
  const mounted = cwd.match(/^\/mnt\/([a-z])\/(.*)$/i);
  if (mounted) return `${mounted[1].toUpperCase()}:\\${mounted[2].replaceAll('/','\\')}`;
  const distro = sourceId.slice(4);
  return `\\\\wsl.localhost\\${distro}${cwd.replaceAll('/','\\')}`;
}

export async function discoverThreads(refresh = false, signal?: AbortSignal) {
  const available = await sources();
  let running: string[] = [];
  if (process.platform === 'win32' && available.sources.some(s=>s.kind==='wsl')) {
    try { running=(await command('wsl.exe',['--list','--running','--quiet'],{encoding:'utf16le',timeout:3000,signal})).text.replaceAll('\0','').split(/\r?\n/).map(s=>s.trim()).filter(Boolean); }
    catch { available.notes.push('暂未取得运行中的 WSL 列表，本次只列出 Windows 会话。'); }
  }
  const active=available.sources.filter(s=>s.kind==='windows'||running.includes(s.distro!));
  const results=await Promise.allSettled(active.map(s=>listThreads(s,false,refresh,signal)));
  const combined: Thread[]=[];
  results.forEach((r,i)=>{
    if(r.status==='fulfilled') {combined.push(...r.value.threads);available.notes.push(...r.value.notes);}
    else available.notes.push(`${active[i].name} 暂不可读：${r.reason instanceof Error?r.reason.message:String(r.reason)}`);
  });
  signal?.throwIfAborted();
  return {threads:combined.map(t=>({...t,childCount:childThreads(t).length,abnormalChildren:childThreads(t).filter(c=>!!c.observedErrors).length})).sort((a,b)=>(b.lastActivity??'').localeCompare(a.lastActivity??'')),notes:available.notes};
}
