import {chromium} from 'playwright';
import {mkdir,readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
await mkdir('docs/images',{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1600,height:640},deviceScaleFactor:1});
  await page.goto(pathToFileURL(path.resolve('docs/branding.html')).href);
  await page.locator('img').evaluate(img=>img.decode());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),1600);
  await page.screenshot({path:'docs/images/cover.png'});
  const png=await readFile('docs/images/cover.png');assert.equal(png.readUInt32BE(16),1600);assert.equal(png.readUInt32BE(20),640);
  console.log('已生成 1600 × 640 项目封面。');
}finally{await browser.close();}
