import { cp, mkdir, readFile, access, lstat, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const base=path.dirname(fileURLToPath(import.meta.url));
const source=existsSync(path.join(base,'plugin.json'))?base:path.resolve(base,'..','dist-plugin');
const plugins=path.resolve(os.homedir(),'.gemini','config','plugins');
const target=path.join(plugins,'codex-audit');
if(path.dirname(path.resolve(target))!==plugins)throw new Error('插件路径验证失败，未执行安装或卸载。');
let present=false;
try {
  const info=await lstat(target);
  if(info.isSymbolicLink())throw new Error('目标目录是符号链接，请使用官方插件命令管理，未改动任何文件。');
  let manifest;
  try{manifest=JSON.parse(await readFile(path.join(target,'plugin.json'),'utf8'));}
  catch{throw new Error('目标目录已存在，但无法确认是 Codex Audit；已停止，不覆盖已有内容。');}
  if(manifest.name!=='codex-audit') throw new Error('目标目录不属于 codex-audit，已停止安装。');
  present=true;
} catch(e) { if(e.code!=='ENOENT') throw e; }
if(process.argv.includes('--uninstall')){
  if(present)await rm(target,{recursive:true});
  console.log('Codex Audit 插件目录已卸载。用户状态、其他插件、技能和客户端配置均保留。');
  process.exit(0);
}
if(Number(process.versions.node.split('.')[0])<22)throw new Error('需要 Node.js 22 或更新版本，也可使用 Antigravity 内置 Node.js。');
await access(path.join(source,'server.cjs'));
await mkdir(target,{recursive:true});
if(path.resolve(source)!==target)await cp(source,target,{recursive:true});
console.log(`已通过官方本地插件目录安装：${target}\n请在 Antigravity 的插件菜单打开“Codex 独立审核”。现有全局配置未修改。`);
