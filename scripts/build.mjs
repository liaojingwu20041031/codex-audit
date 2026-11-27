import { build } from 'esbuild';
import { mkdir, copyFile, cp, readFile, writeFile } from 'node:fs/promises';
await mkdir('dist-plugin', { recursive: true });
const result=await build({ entryPoints: ['src/server/index.ts'], bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: 'dist-plugin/server.cjs', legalComments: 'eof', metafile:true });
await copyFile('dist/index.html', 'dist-plugin/panel.html');
for (const file of ['plugin.json','mcp_config.json','README.md','LICENSE','CHANGELOG.md','NOTICE.md']) await copyFile(file, `dist-plugin/${file}`);
for (const folder of ['assets','skills','docs']) await cp(folder, `dist-plugin/${folder}`, { recursive: true });
await copyFile('scripts/install.mjs','dist-plugin/install.mjs');
await copyFile('scripts/安装.cmd','dist-plugin/安装.cmd');
const licenses = [];
const packages=new Set(['@modelcontextprotocol/sdk','@modelcontextprotocol/ext-apps','svelte','lucide-svelte','zod']);
for(const input of Object.keys(result.metafile.inputs)){
  if(!input.startsWith('node_modules/'))continue;
  const parts=input.slice('node_modules/'.length).split('/');packages.add(parts[0].startsWith('@')?parts.slice(0,2).join('/'):parts[0]);
}
for (const pkg of [...packages].sort()) {
  const meta = JSON.parse(await readFile(`node_modules/${pkg}/package.json`, 'utf8'));
  for (const file of ['LICENSE','LICENSE.md','LICENSE.txt','LICENSE-MIT','license','license.md','license.txt']) {
    try { licenses.push(`\n===== ${pkg} ${meta.version} (${meta.license}) =====\n${await readFile(`node_modules/${pkg}/${file}`, 'utf8')}`); break; }
    catch (e) { if(e.code !== 'ENOENT') throw e; }
  }
}
await writeFile('dist-plugin/THIRD_PARTY_LICENSES.txt', licenses.join('\n'));
console.log('已构建 dist-plugin：服务端依赖已打包，无需 npm install。');
