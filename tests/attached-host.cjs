// NODE_OPTIONS preload for synthetic app-server metadata. Never starts Codex.
if(require('node:path').basename(process.argv[1]??'')==='app-server'){
  const mod=require('node:module'),original=mod._resolveFilename;
  mod._resolveFilename=function(request,...rest){return require('node:path').basename(request)==='app-server'?__filename:original.call(this,request,...rest);};
  const readline=require('node:readline').createInterface({input:process.stdin});
  readline.on('line',line=>{
    const r=JSON.parse(line);if(r.method==='initialized')return;
    if(r.method==='initialize'){process.stdout.write(JSON.stringify({id:r.id,result:{}})+'\n');return;}
    if(r.method!=='thread/list'||r.params.useStateDbOnly!==true||r.params.archived!==false)throw new Error('仅允许只读关联列表查询');
    const fixture=JSON.parse(process.env.CODEX_AUDIT_TEST_ATTACHED_FILE?require('node:fs').readFileSync(process.env.CODEX_AUDIT_TEST_ATTACHED_FILE,'utf8'):process.env.CODEX_AUDIT_TEST_ATTACHED??'{"threads":[]}');
    const result=fixture.error?{error:{message:fixture.error}}:{result:{data:fixture.threads??[],nextCursor:fixture.nextCursor??null}};
    process.stdout.write(JSON.stringify({id:r.id,...result})+'\n');
  });
}
