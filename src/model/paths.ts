// Доска — это одна папка, которую можно перенести куда угодно:
//
//   Таймлайн/
//     доска.board        ← сама доска
//     .история.jsonl     ← история отмены (с точкой — Obsidian такие файлы не показывает)
//     фото/…             ← фото доски
//     Укус 83.md         ← документы доски
//
// Файлы внутри папки доска хранит относительными путями («фото/IMG.jpg»), поэтому после переноса
// папки всё находится само. Файлы вне папки (заметки из других мест базы) — путём от корня базы
// с «/» в начале («/Canon/Цитаты.md»).
// Старые доски (формат 1) лежали файлом «Имя.board» рядом с папкой «Имя/» — их тоже понимаем.

export const BOARD_FILE = 'доска.board';

function split(path: string): { dir: string; name: string } {
  const i = path.lastIndexOf('/');
  return i < 0 ? { dir: '', name: path } : { dir: path.slice(0, i), name: path.slice(i + 1) };
}

/** Новая доска — папка с файлом доска.board. */
export function isFolderBoard(boardPath: string): boolean {
  return split(boardPath).name.toLowerCase() === BOARD_FILE;
}

/** Папка доски: там лежат её фото, документы и история. */
export function boardFolderOf(boardPath: string): string {
  const { dir, name } = split(boardPath);
  if (name.toLowerCase() === BOARD_FILE) return dir;
  const legacy = name.replace(/\.board$/i, '');
  return dir ? `${dir}/${legacy}` : legacy;
}

/** Файл истории отмены — внутри папки доски, чтобы переезжать вместе с ней. */
export function historyPathOf(boardPath: string): string {
  const { dir, name } = split(boardPath);
  const file = name.toLowerCase() === BOARD_FILE ? '.история.jsonl' : `.${name.replace(/\.board$/i, '')}.история.jsonl`;
  return dir ? `${dir}/${file}` : file;
}

/** Как доска называется в списке: у новой — имя папки, у старой — имя файла. */
export function boardTitleOf(boardPath: string): string {
  return isFolderBoard(boardPath) ? boardFolderOf(boardPath) : boardPath.replace(/\.board$/i, '');
}

/** Короткое имя доски для карточки и цепочки «откуда пришли»: имя её папки (у старой — имя файла). */
export function boardNameOf(boardPath: string): string {
  const title = boardTitleOf(boardPath);
  return title.slice(title.lastIndexOf('/') + 1) || title;
}

/**
 * Доски, внутри которых лежит эта, — от самой внешней к ближайшей: папка вложенной доски лежит в папке родителя.
 * `exists` отсеивает папки, где своей доски нет.
 */
export function parentBoardsOf(boardPath: string, exists: (path: string) => boolean): string[] {
  const parts = boardFolderOf(boardPath).split('/');
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join('/');
    const candidates = [`${dir}/${BOARD_FILE}`, `${dir}.board`];
    const found = candidates.find(exists);
    if (found) out.push(found);
  }
  return out;
}

/** Что не так с новым именем папки доски; null — имя годится. Правила Windows: на ней такая папка не создастся. */
export function folderNameProblem(name: string): string | null {
  if (!name) return 'Название пустое';
  if (name.length > 120) return 'Слишком длинное название';
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return 'В названии не может быть символов \\ / : * ? " < > |';
  if (name.startsWith('.')) return 'Название не может начинаться с точки';
  if (/[. ]$/.test(name)) return 'Название не может кончаться точкой или пробелом';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) return 'Это имя занято Windows';
  return null;
}

/**
 * Куда переедет доска-папка, если папку назвать `name` (на том же уровне). null — переименовать нельзя:
 * старая доска (файлом, без своей папки) или доска в самом корне базы.
 */
export function renamedBoardPath(boardPath: string, name: string): string | null {
  if (!isFolderBoard(boardPath)) return null;
  const folder = boardFolderOf(boardPath);
  if (!folder) return null;
  const { dir } = split(folder);
  return `${dir ? `${dir}/` : ''}${name}/${BOARD_FILE}`;
}

/** Перевод путей между «как записано в доске» и «путь от корня базы». */
export class BoardPaths {
  /** Папка доски от корня базы; пусто — у черновика и замера (тогда пути уже от корня). */
  readonly folder: string;

  constructor(folder: string) {
    this.folder = folder;
  }

  /** Путь в доске → путь от корня базы. */
  toVault(stored: string): string {
    if (stored.startsWith('/')) return stored.slice(1);
    return this.folder ? `${this.folder}/${stored}` : stored;
  }

  /** Путь от корня базы → как записать в доску: внутри папки доски — относительно, иначе — от корня с «/». */
  toStored(vaultPath: string): string {
    if (this.folder && vaultPath.startsWith(`${this.folder}/`)) return vaultPath.slice(this.folder.length + 1);
    return this.folder ? `/${vaultPath}` : vaultPath;
  }
}
