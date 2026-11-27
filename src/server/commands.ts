import { execFile } from 'node:child_process';
export async function command(file: string, args: string[], options: { cwd?: string; timeout?: number; max?: number; signal?: AbortSignal; encoding?: BufferEncoding; env?: Record<string,string> } = {}) {
  return await new Promise<{ text: string; truncated: boolean }>((resolve, reject) => {
    execFile(file, args, {
      cwd: options.cwd, timeout: options.timeout ?? 8000, maxBuffer: options.max ?? 128 * 1024,
      windowsHide: true, encoding: options.encoding ?? 'utf8', signal: options.signal,
      env: { ...process.env, ...options.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    }, (error, stdout, stderr) => {
      if (error && (error as NodeJS.ErrnoException).code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        reject(Object.assign(new Error(error.name === 'AbortError' ? '操作已取消。' : `本地查询失败：${(stderr || error.message).slice(0, 400)}`),{exitCode:typeof error.code==='number'?error.code:undefined,code:error.code}));
      } else resolve({ text: stdout, truncated: !!error });
    });
  });
}
