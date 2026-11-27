import { realpath, stat, open } from 'node:fs/promises';
import path from 'node:path';

export function sensitive(file: string) {
  const parts = file.replaceAll('\\','/').toLowerCase().split('/');
  return parts.some(p => /^(\.env(?:\..*)?|\.git|\.ssh|\.aws|\.azure|\.gnupg|\.npmrc|\.pypirc|\.netrc|\.git-credentials|auth\.json|application_default_credentials\.json|service[-_]account[^/]*\.json|credentials(?:\.json)?|cookies?(?:\.txt|\.json)?|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|secrets?(?:\..*)?)$/.test(p)) || /\.(pem|key|p12|pfx|kdbx)$/i.test(file);
}
export function redact(text: string) {
  let count = 0;
  const rules = [
    /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z ]+ )?PRIVATE KEY-----|$)/g,
    /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{30,})\b/g,
    /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi,
    /\b(?:Cookie|Set-Cookie)\s*:\s*[^\r\n]+/gi,
    /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|passwd|authorization)\s*["']?\s*[:=]\s*["']?[^\s"',;}{]{6,}/gi,
    /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi,
  ];
  for (const rule of rules) text = text.replace(rule, () => { count++; return '[已脱敏]'; });
  return { text, count };
}
export async function authorizedFile(root: string, relative: string) {
  if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..') || sensitive(relative)) throw new Error('文件被排除：路径越界或属于凭证、私钥等敏感文件。');
  const actualRoot = await realpath(root);
  const actual = await realpath(path.resolve(actualRoot, relative));
  const local = path.relative(actualRoot, actual);
  if (local.startsWith('..') || path.isAbsolute(local) || sensitive(actual)) throw new Error('文件被排除：符号链接指向授权范围之外或敏感文件。');
  if (!(await stat(actual)).isFile()) throw new Error('只允许读取选定的普通文件。');
  return actual;
}
export async function readSelected(root: string, relative: string, max = 128 * 1024) {
  const file = await authorizedFile(root, relative);
  const handle = await open(file, 'r');
  try {
    const size = (await handle.stat()).size;
    const buf = Buffer.alloc(Math.min(size, max));
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const data = buf.subarray(0, bytesRead);
    if (data.includes(0)) throw new Error('该文件为二进制，请选择文本代码、文档或实验日志。');
    return { text: data.toString('utf8'), truncated: size > max };
  } finally { await handle.close(); }
}
