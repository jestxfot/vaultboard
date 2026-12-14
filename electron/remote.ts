import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export function sshTarget(value: unknown): string {
  const target = typeof value === 'string' ? value.trim() : '';
  if (target.length > 255 || !/^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(target)) {
    throw new Error('Введи адрес вида user@debian или имя из конфигурации SSH');
  }
  return target;
}

// Локальный порт выбирает ОС. Если его успели занять, ExitOnForwardFailure остановит ssh.
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address !== 'string') resolve(address.port);
        else reject(new Error('Не удалось выбрать локальный порт'));
      });
    });
  });
}

/** `port` — поднять туннель на том же локальном порту, что раньше (переподключение): адрес окна тогда не меняется. */
export async function connectServer(value: unknown, port?: number) {
  const target = sshTarget(value);
  port ??= await freePort();
  const origin = `http://localhost:${port}`;
  const child = spawn('ssh', [
    '-N', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15',
    '-o', 'ControlMaster=no', '-o', 'ControlPath=none',
    '-L', `127.0.0.1:${port}:127.0.0.1:5180`, target,
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let message = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => { message = (message + text).slice(-600); });
  child.on('error', (err) => { message = err.message; });
  let closed = false;
  child.once('close', () => { closed = true; });
  const stop = () => { if (!closed) child.kill(); };
  process.once('exit', stop);
  child.once('close', () => process.off('exit', stop));
  try {
    const deadline = Date.now() + 15000;
    while (!closed && Date.now() < deadline) {
      await sleep(250);
      if (closed) break;
      const res = await fetch(origin + '/api/setup', { redirect: 'error', signal: AbortSignal.timeout(2500) }).catch(() => null);
      if (!res) continue;
      const info = res.ok ? await res.json().catch(() => null) as { suggestions?: unknown } | null : null;
      if (!Array.isArray(info?.suggestions)) throw new Error('На порту 5180 нет ответа от vaultboard');
      if (!closed) return { child, origin, port, stop, target };
    }
    throw new Error(`Проверь SSH и запуск vaultboard на сервере. ${message.trim()}`);
  } catch (error) {
    stop();
    throw error;
  }
}
