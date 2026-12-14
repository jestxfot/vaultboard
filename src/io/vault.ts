// Доступ к файлам базы из интерфейса. Три режима с одним и тем же набором функций:
// - редактор — через локальный сервер (в настольной версии — прямой доступ к диску);
// - приложение на iPad — файлы на самом устройстве, без сервера (localVault.ts);
// - сайт (опубликованные доски, только просмотр) — готовые файлы рядом со страницей, по манифесту site.json.
// Остальной код не знает, в каком он режиме, кроме мест, где прячется правка (см. SITE) и то, чего нет на iPad (LOCAL).
import { Capacitor } from '@capacitor/core';
import { localFileUrlPrefix, localVault } from './localVault.ts';

export interface BoardEntry {
  path: string;
  kind: 'board' | 'canvas';
  size: number;
  mtime: number;
}

/**
 * Номер этого окна. Сервер рассылает записи всем окнам (правка с другого устройства появляется сразу),
 * кроме того, что записало: ему это эхо. randomUUID есть не везде (страница по http с адреса в сети) — тогда случайное число.
 */
export const CLIENT_ID = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const OWN = { 'X-Vaultboard-Client': CLIENT_ID };

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Ошибка сервера ${res.status}`);
  }
  return (await res.json()) as T;
}

export interface Settings {
  proxy?: string;
  author?: string;
  vaultRoot?: string;
  /** Папка сайта для публикации досок. */
  siteDir?: string;
  /** Адрес опубликованного сайта — ссылки-приглашения ведут на него. */
  siteUrl?: string;
  /** Имя пользователя системы — имя в комментариях по умолчанию. */
  defaultAuthor?: string;
  /** Папка базы задана переменной VAULT_ROOT (разработка) — в настройках её не поменять. */
  fixedRoot?: string | null;
}

export interface SetupInfo {
  root: string | null;
  fixed: boolean;
  defaultAuthor: string;
  obsidian: boolean;
  suggestions: { path: string; kind: 'obsidian' | 'new' | 'folder' }[];
}

export interface DirList {
  path: string;
  parent: string | null;
  dirs: { name: string; path: string }[];
  home: string;
}

/** Что уйдёт на сайт с доской (см. server/publish.ts). */
export interface PublishPlan {
  board: string;
  title: string;
  files: { path: string; kind: 'board' | 'image' | 'doc' | 'file' | 'link' | 'embed'; size: number; outside: boolean }[];
  missing: string[];
  total: number;
  hiddenItems: number;
  comments: number;
}

export interface SiteInfo {
  dir: string;
  exists: boolean;
  boards: { path: string; title: string; published: string }[];
  /** Когда эта доска публиковалась в последний раз (null — ещё нет). */
  published: string | null;
  git: boolean;
  remote: string | null;
}

export interface SiteSuggestion {
  path: string;
  kind: 'site' | 'repo' | 'new';
  remote: string | null;
  boards: number;
}

export interface PublishResult {
  title: string;
  files: number;
  copied: number;
  copiedBytes: number;
  removed: number;
  missing: string[];
  git: { ok: boolean; output: string } | null;
}

const serverVault = {
  /** Подготовиться к работе (у сайта — прочитать манифест). */
  init: async (): Promise<void> => undefined,

  listBoards: () => request<{ root: string; boards: BoardEntry[] }>('/api/boards'),

  fileUrl: (path: string) => `/api/file?path=${encodeURIComponent(path)}`,

  async readText(path: string): Promise<string> {
    const res = await fetch(vault.fileUrl(path));
    if (!res.ok) throw new Error(`Не удалось прочитать ${path}`);
    return res.text();
  },

  /** Текст файла и время его изменения — чтобы при сохранении заметить чужие правки. */
  async readWithMtime(path: string): Promise<{ text: string; mtime: number }> {
    const res = await fetch(vault.fileUrl(path));
    if (!res.ok) throw new Error(`Не удалось прочитать ${path}`);
    return { text: await res.text(), mtime: Number(res.headers.get('X-Mtime') ?? 0) };
  },

  /** Записать доску. `mtime`: время, с которым файл читали; 'new' — новая доска; 'force' — записать поверх чужих правок. */
  async writeBoard(path: string, text: string, mtime: number | 'new' | 'force'): Promise<{ ok: true; mtime: number } | { ok: false; conflict: boolean; error: string }> {
    const res = await fetch(`/api/board?path=${encodeURIComponent(path)}&mtime=${mtime}`, { method: 'PUT', body: text, headers: OWN });
    const body = (await res.json().catch(() => ({}))) as { mtime?: number; error?: string };
    if (res.ok) return { ok: true, mtime: body.mtime ?? 0 };
    return { ok: false, conflict: res.status === 409, error: body.error ?? `Ошибка сервера ${res.status}` };
  },

  listFiles: () => request<{ files: { path: string; size: number; mtime: number }[] }>('/api/files'),

  /** Записать заметку .md. `mtime` — как у доски: время чтения, 'new' или 'force'. */
  async writeDoc(path: string, text: string, mtime: number | 'new' | 'force'): Promise<{ ok: true; mtime: number } | { ok: false; conflict: boolean; error: string }> {
    const res = await fetch(`/api/doc?path=${encodeURIComponent(path)}&mtime=${mtime}`, { method: 'PUT', body: text, headers: OWN });
    const body = (await res.json().catch(() => ({}))) as { mtime?: number; error?: string };
    if (res.ok) return { ok: true, mtime: body.mtime ?? 0 };
    return { ok: false, conflict: res.status === 409, error: body.error ?? `Ошибка сервера ${res.status}` };
  },

  async mtimeOf(path: string): Promise<number | null> {
    const res = await fetch(vault.fileUrl(path), { method: 'HEAD' });
    return res.ok ? Number(res.headers.get('X-Mtime') ?? 0) : null;
  },

  /** Убрать файл в корзину базы `.trash` (как Obsidian). */
  async trash(path: string): Promise<string> {
    const res = await fetch(`/api/trash?path=${encodeURIComponent(path)}`, { method: 'POST', headers: OWN });
    const body = (await res.json().catch(() => ({}))) as { trashed?: string; error?: string };
    if (!res.ok || !body.trashed) throw new Error(body.error ?? 'Не удалось удалить файл');
    return body.trashed;
  },

  /** Переименовать доску-папку (вместе со всем содержимым). Новый путь доски. */
  async renameBoard(board: string, name: string): Promise<string> {
    const res = await fetch(`/api/rename-board?board=${encodeURIComponent(board)}&name=${encodeURIComponent(name)}`, { method: 'POST' });
    const body = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
    if (!res.ok || !body.path) throw new Error(body.error ?? 'Не удалось переименовать доску');
    return body.path;
  },

  async readHistory(boardPath: string): Promise<string> {
    const res = await fetch(`/api/history?board=${encodeURIComponent(boardPath)}`);
    return res.ok ? res.text() : '';
  },

  async appendHistory(boardPath: string, lines: string): Promise<void> {
    const res = await fetch(`/api/history?board=${encodeURIComponent(boardPath)}`, { method: 'POST', body: lines });
    if (!res.ok) throw new Error('Не удалось записать историю');
  },

  /** Положить файл в папку доски байт в байт. Если такой уже есть — вернётся путь к нему. */
  async upload(board: string, name: string, data: Blob): Promise<{ path: string; deduped: boolean; size: number }> {
    const res = await fetch(`/api/upload?board=${encodeURIComponent(board)}&name=${encodeURIComponent(name)}`, { method: 'POST', body: data, headers: OWN });
    const body = (await res.json().catch(() => ({}))) as { path?: string; deduped?: boolean; size?: number; error?: string };
    if (!res.ok || !body.path) throw new Error(body.error ?? `Не удалось загрузить ${name}`);
    return { path: body.path, deduped: !!body.deduped, size: body.size ?? data.size };
  },

  previewUrl: (path: string, level: 0 | 1) => `/api/preview?path=${encodeURIComponent(path)}&level=${level}`,

  async putPreview(path: string, level: 0 | 1, data: Blob): Promise<void> {
    await fetch(vault.previewUrl(path, level), { method: 'PUT', body: data }).catch(() => undefined);
  },

  /** Общая библиотека стилей базы (`.vaultboard/стили.json`). */
  async getLibrary(): Promise<Record<string, import('../model/types.ts').StyleDef>> {
    const res = await fetch('/api/library');
    return res.ok ? res.json() : {};
  },

  async putLibrary(styles: Record<string, import('../model/types.ts').StyleDef>): Promise<void> {
    await fetch('/api/library', { method: 'PUT', body: JSON.stringify(styles, null, 1) });
  },

  /** Развернуть ссылку в карточку: заголовок, описание, сайт, обложка и значок (картинки — в папку доски). */
  async unfurl(url: string, board: string): Promise<{ url: string; title?: string; description?: string; site?: string; image?: string; favicon?: string }> {
    const res = await fetch('/api/unfurl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, board }) });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(body.error ?? 'Сайт не ответил');
    return body as { url: string };
  },

  /** Хранилища Obsidian на этом компьютере; null — Obsidian не установлен. */
  obsidianVaults: () => request<{ root: string; vaults: string[] | null }>('/api/obsidian-vaults'),

  getSettings: () => request<Settings>('/api/settings'),

  /** Меняются только присланные поля; пустая строка — убрать поле. */
  async putSettings(settings: Partial<Omit<Settings, 'defaultAuthor' | 'fixedRoot'>> & { createRoot?: boolean }): Promise<void> {
    await request('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
  },

  /**
   * Долгий запрос: что поменялось в папке с досками снаружи (Obsidian, git, проводник) после изменения `since`.
   * `since` = −1 — только узнать текущий номер. `reset` — изменений было слишком много или сервер перезапустился:
   * перечитать всё.
   */
  changesWait: (since: number) =>
    request<{ seq: number; paths: string[]; files?: boolean; reset?: boolean; build?: string }>(`/api/changes/wait?since=${since}&client=${encodeURIComponent(CLIENT_ID)}`),

  /** Первая настройка: выбрана ли папка с досками и что предложить. */
  setup: () => request<SetupInfo>('/api/setup'),

  /** Папки внутри `path` (пусто — диски компьютера). */
  dirs: (path: string) => request<DirList>(`/api/fs/dirs?path=${encodeURIComponent(path)}`),

  mkdir: (parent: string, name: string) => request<{ path: string }>('/api/fs/mkdir', { method: 'POST', body: JSON.stringify({ parent, name }) }),

  resolve: (from: string, refs: string[]) =>
    request<Record<string, string | null>>('/api/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, refs }),
    }),

  /** Что уйдёт на сайт с доской и что уже лежит в папке сайта (`dir` пусто — папка из настроек). */
  publishPlan: (board: string, dir = '') =>
    request<{ plan: PublishPlan; site: SiteInfo }>(`/api/publish/plan?board=${encodeURIComponent(board)}&dir=${encodeURIComponent(dir)}`),

  /** Готовые папки для сайта и есть ли gh (тогда репозиторий создаётся кнопкой). */
  publishSuggest: () => request<{ suggestions: SiteSuggestion[]; gh: boolean }>('/api/publish/suggest'),

  createGithubRepo: (dir: string, name: string, visibility: 'public' | 'private') =>
    request<{ remote: string }>('/api/publish/github', { method: 'POST', body: JSON.stringify({ dir, name, visibility }) }),

  siteInfo: (dir: string, board: string) => request<SiteInfo>(`/api/publish/site?dir=${encodeURIComponent(dir)}&board=${encodeURIComponent(board)}`),

  publish: (board: string, dir: string, push: boolean) =>
    request<PublishResult>('/api/publish', { method: 'POST', body: JSON.stringify({ board, dir, push }) }),

  unpublish: (board: string, dir: string, push: boolean) =>
    request<{ removed: number; git: { ok: boolean; output: string } | null }>('/api/publish/remove', { method: 'POST', body: JSON.stringify({ board, dir, push }) }),

  // ---------- совместная правка ----------

  /** Кто я для сервера: автор на своём компьютере или гость по приглашению. 401 — гость без приглашения. */
  guestMe: () => request<GuestMe>('/api/guest/me'),

  /** Войти по ссылке-приглашению (сервер запомнит приглашение в cookie). */
  guestLogin: (token: string) => request<{ ok: boolean; board: string }>('/api/guest/login', { method: 'POST', body: JSON.stringify({ token }) }),

  invites: (board: string) => request<InvitesInfo>(`/api/invites?board=${encodeURIComponent(board)}`),

  createInvite: (board: string, role: GuestRole, label: string) =>
    request<InviteInfo>('/api/invites', { method: 'POST', body: JSON.stringify({ board, role, label }) }),

  updateInvite: (id: string, change: { role?: GuestRole; label?: string }) =>
    request<InviteInfo>(`/api/invites?id=${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(change) }),

  deleteInvite: (id: string) => request<{ ok: boolean }>(`/api/invites?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),

  tunnel: (action: 'start' | 'stop' | 'download') => request<{ state: TunnelState }>('/api/tunnel', { method: 'POST', body: JSON.stringify({ action }) }),
};

export type Vault = typeof serverVault;

export type GuestRole = 'view' | 'comment' | 'edit';

export type GuestMe =
  | { guest: false; owner: string }
  | { guest: true; role: GuestRole; board: string; title: string; owner: string; label: string };

export type TunnelState =
  | { kind: 'off' }
  | { kind: 'missing' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'starting' }
  | { kind: 'on'; url: string; since: string }
  | { kind: 'error'; message: string };

export interface InviteInfo {
  id: string;
  token: string;
  board: string;
  role: GuestRole;
  label: string;
  created: string;
  /** Ссылка для гостя; null — пока нет ни адреса сайта, ни туннеля. */
  link: string | null;
}

export interface InvitesInfo {
  invites: InviteInfo[];
  /** Доски, у которых есть приглашения (их автор открывает вживую). */
  shared: string[];
  peers: { id: string; name: string; role: string; color: string }[];
  tunnel: TunnelState;
  canDownload: boolean;
  siteUrl: string;
  siteDir: string;
}

// ---------- сайт: только просмотр ----------

/** Страница — опубликованный сайт (пометку ставит публикация в index.html). */
export const SITE = typeof document !== 'undefined' && !!document.querySelector('meta[name="vaultboard-site"]');

interface SiteManifest {
  format: string;
  updated: string;
  boards: { path: string; title: string; published: string; files: string[] }[];
  files: Record<string, { url: string; size: number; previews?: (string | null)[] }>;
}

let manifest: SiteManifest = { format: '', updated: '', boards: [], files: {} };
const readOnly = (): never => {
  throw new Error('Это опубликованная доска — только просмотр');
};
/** Запрос, который на сайте никогда не ответит (долгие запросы редактора там не нужны). */
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

const siteVault: Vault = {
  async init() {
    const res = await fetch('site.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Не удалось загрузить список досок сайта');
    manifest = (await res.json()) as SiteManifest;
  },
  listBoards: async () => ({
    root: '',
    boards: manifest.boards.map((b) => ({ path: b.path, kind: 'board' as const, size: manifest.files[b.path]?.size ?? 0, mtime: Date.parse(b.published) || 0 })),
  }),
  // Неопубликованный файл — адрес, которого нет: картинка просто не загрузится.
  fileUrl: (path) => manifest.files[path]?.url ?? `f/-${encodeURIComponent(path)}`,
  async readText(path) {
    const res = await fetch(siteVault.fileUrl(path));
    if (!res.ok) throw new Error(`Не опубликовано: ${path}`);
    return res.text();
  },
  async readWithMtime(path) {
    return { text: await siteVault.readText(path), mtime: 0 };
  },
  writeBoard: async () => readOnly(),
  listFiles: async () => ({ files: Object.entries(manifest.files).map(([path, f]) => ({ path, size: f.size, mtime: 0 })) }),
  writeDoc: async () => readOnly(),
  mtimeOf: async (path) => (manifest.files[path] ? 0 : null),
  trash: async () => readOnly(),
  renameBoard: async () => readOnly(),
  readHistory: async () => '',
  appendHistory: async () => undefined,
  upload: async () => readOnly(),
  // Готового превью нет — приложение сделает его само из оригинала (и никуда не сохранит).
  previewUrl: (path, level) => manifest.files[path]?.previews?.[level] ?? `p/-${encodeURIComponent(path)}`,
  putPreview: async () => undefined,
  getLibrary: async () => ({}),
  putLibrary: async () => undefined,
  unfurl: async () => readOnly(),
  obsidianVaults: async () => ({ root: '', vaults: null }),
  getSettings: async () => ({}),
  putSettings: async () => undefined,
  changesWait: () => never(),
  setup: async () => ({ root: 'site', fixed: true, defaultAuthor: '', obsidian: false, suggestions: [] }),
  dirs: async () => readOnly(),
  mkdir: async () => readOnly(),
  async resolve(from, refs) {
    // Как на сервере: от папки файла вверх до корня — первый существующий путь.
    const out: Record<string, string | null> = {};
    for (const ref of refs) {
      out[ref] = null;
      for (let dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : ''; ; dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '') {
        const p = dir ? `${dir}/${ref}` : ref;
        if (manifest.files[p]) {
          out[ref] = p;
          break;
        }
        if (!dir) break;
      }
    }
    return out;
  },
  publishPlan: async () => readOnly(),
  siteInfo: async () => readOnly(),
  publish: async () => readOnly(),
  unpublish: async () => readOnly(),
  publishSuggest: async () => readOnly(),
  createGithubRepo: async () => readOnly(),
  guestMe: async () => ({ guest: false as const, owner: "" }),
  guestLogin: async () => readOnly(),
  invites: async () => readOnly(),
  createInvite: async () => readOnly(),
  updateInvite: async () => readOnly(),
  deleteInvite: async () => readOnly(),
  tunnel: async () => readOnly(),
};

/**
 * Приложение на iPad (Capacitor): доски на самом устройстве. При разработке тот же режим открывается в браузере
 * адресом с ?local — файлы тогда лежат в хранилище браузера.
 */
export const LOCAL =
  !SITE && typeof location !== 'undefined' && (Capacitor.isNativePlatform() || (!!import.meta.env?.DEV && new URLSearchParams(location.search).has('local')));

export const vault: Vault = SITE ? siteVault : LOCAL ? localVault : serverVault;

/** Адрес картинки — файл самой базы (у редактора с сервера, на iPad — с устройства). Сайт проверяет свои адреса сам. */
export function isVaultFileUrl(url: string): boolean {
  return url.startsWith(LOCAL ? localFileUrlPrefix().toLowerCase() : '/api/file?');
}
