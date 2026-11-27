import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,access,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
test('发布包可独立安装卸载，拒绝覆盖未知目录，保留其他插件与配置',async()=>{
  const home=await mkdtemp(path.join(os.tmpdir(),'audit-install-'));
  const env={...process.env,USERPROFILE:home,HOME:home};
  const plugins=path.join(home,'.gemini','config','plugins');const target=path.join(plugins,'codex-audit');
  const installer=path.resolve(process.env.CODEX_AUDIT_TEST_PACKAGE_DIR??'dist-plugin','install.mjs');
  try{
    await mkdir(path.join(plugins,'other-plugin'),{recursive:true});
    const config=path.join(home,'.gemini','config','config.json');await writeFile(config,'{"keep":true}');
    await mkdir(target);await writeFile(path.join(target,'user.txt'),'保留未知内容');
    assert.throws(()=>execFileSync(process.execPath,[installer],{env,stdio:'pipe'}));
    assert.equal(await readFile(path.join(target,'user.txt'),'utf8'),'保留未知内容');
    await rm(target,{recursive:true});
    execFileSync(process.execPath,[installer],{env,stdio:'pipe'});await access(path.join(target,'server.cjs'));
    execFileSync(process.execPath,[installer,'--uninstall'],{env,stdio:'pipe'});
    await assert.rejects(access(target));await access(path.join(plugins,'other-plugin'));
    assert.equal(await readFile(config,'utf8'),'{"keep":true}');
  }finally{await rm(home,{recursive:true,force:true});}
});
