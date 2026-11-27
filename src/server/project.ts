import { realpath } from 'node:fs/promises';
import { command } from './commands';
import { getSettings } from './sessions';
import { readSelected, sensitive } from './privacy';
import type { Section } from '../shared';

async function gitAt(actual:string,args:string[],signal?:AbortSignal){
  const wsl=actual.match(/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\(.*)$/i);
  const fixed=['--no-optional-locks','-c','core.fsmonitor=false','-c','diff.external=','-C',wsl?`/${wsl[2].replaceAll('\\','/')}`:actual,...args];
  return wsl?command('wsl.exe',['--distribution',wsl[1],'--exec','git',...fixed],{signal}):command('git',fixed,{signal});
}
export async function projectInfo(root:string,signal?:AbortSignal):Promise<{gitState:'repository'|'unborn'|'non-git'|'unavailable';head?:string;note:string}>{
  try{
    const inside=await gitAt(root,['rev-parse','--is-inside-work-tree'],signal);
    if(inside.text.trim()!=='true')return {gitState:'non-git',note:'不是 Git 工作树，仍可按需读取指定文件。'};
    try{return {gitState:'repository',head:(await gitAt(root,['rev-parse','--verify','--quiet','HEAD'],signal)).text.trim(),note:''};}
    catch(e){if((e as {exitCode?:number}).exitCode===1)return {gitState:'unborn',note:'Git 仓库尚无可解析的 HEAD；继续读取状态，未跟踪文件不冒充正常 Diff。'};throw e;}
  }catch(e){
    if(signal?.aborted)throw e;
    if(e instanceof Error&&e.message.includes('not a git repository'))return {gitState:'non-git',note:'非 Git 目录；仍可按需读取方案、代码或实验文件。'};
    return {gitState:'unavailable',note:`Git 查询不可用：${e instanceof Error?e.message:String(e)}`};
  }
}

export async function projectEvidence(root: string, files: string[], includeGit: boolean, diff: boolean, signal?: AbortSignal) {
  const actual = await realpath(root);
  if (!(await getSettings()).projects.includes(actual)) throw new Error('该目录未绑定到用户选定的审核线程，请在面板中重新选择。');
  const sections: Section[] = [], notes: string[] = [], excluded: string[] = [];
  let head: string | undefined;let gitState:'repository'|'unborn'|'non-git'|'unavailable'='unavailable';
  async function git(args: string[]) {
    return gitAt(actual,args,signal);
  }
  if (includeGit) {
    try {
      const info=await projectInfo(actual,signal);head=info.head;gitState=info.gitState;
      if(info.note)notes.push(info.note);
      if(gitState==='non-git'||gitState==='unavailable')throw new Error(info.note);
      const status = await git(['status','--porcelain=v1','-z','--untracked-files=all','--ignore-submodules=all']);
      if (status.truncated) notes.push('Git 状态输出达到上限，部分变化未列出。');
      const entries = status.text.split('\0').filter(Boolean);
      const changed: string[] = []; const summary: string[] = [];
      for (let i = 0; i < entries.length; i++) {
        const state = entries[i].slice(0,2), file = entries[i].slice(3);
        if (sensitive(file)) excluded.push(file);
        else { summary.push(`${state} ${file}`); if (state !== '??') changed.push(file); }
        if (/[RC]/.test(state)) i++;
      }
      sections.push({ id:'git-status',label:'Git 工作区状态',source:'git status（只读，不以此判断任务运行状态）',text:summary.join('\n') || '工作区无未提交变化',kind:'project' });
      if (diff && changed.length) {
        for (const staged of [false,true]) {
          const result = await git(['diff','--no-ext-diff','--no-textconv','--no-color', ...(staged ? ['--cached'] : []), '--', ...changed.slice(0,80)]);
          if (result.text) sections.push({ id:staged?'git-staged':'git-diff',label:staged?'已暂存 Diff':'未暂存 Diff',source:'所授权工程的 Git Diff',text:result.text,kind:'codex' });
          if (result.truncated) notes.push('Git Diff 已达到输出上限，内容截断。');
        }
        if (changed.length > 80) notes.push('Diff 只读取前 80 个变化文件，请选择关键代码补充。');
      }
    } catch (e) {if(signal?.aborted)throw e;if(gitState!=='non-git'&&gitState!=='unavailable')notes.push(`未取得完整 Git 证据：${e instanceof Error ? e.message : String(e)}。仍可审核所选文件。`); }
  }
  for (const [i,file] of files.slice(0,24).entries()) {
    signal?.throwIfAborted();
    if (sensitive(file)) { excluded.push(file); continue; }
    try {
      const result = await readSelected(actual,file);
      sections.push({ id:`file-${i}`,label:`选定文件 · ${file}`,source:`${file}:1（从第 1 行有界读取）`,text:result.text.split('\n').map((line,index)=>`${index+1}│ ${line}`).join('\n'),kind:'project' });
      if (result.truncated) notes.push(`${file} 超出单文件 128KiB 读取上限。`);
    } catch (e) { excluded.push(file); notes.push(`${file}：${e instanceof Error ? e.message : String(e)}`); }
  }
  if (files.length > 24) notes.push('每次最多读取 24 个用户选定文件。');
  return { sections, notes, excluded, head, gitState };
}
