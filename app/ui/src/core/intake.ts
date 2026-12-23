// 選ばれたもの・落とされたものから、読めるファイルを集める。フォルダーは中までたどる。

export interface Intake {
  files: { file: File; name: string }[];
  /** 対応していない形式で、除いた数 */
  skipped: number;
}

const READABLE = /\.(png|jpe?g|bmp|gif|tiff?|webp|pdf)$/i;
const order = new Intl.Collator("ja", { numeric: true });

/** フォルダーの中身だけを対象に、読める形式を選んで名前順に並べる。1 つずつ選んだファイルは、理由を伝えるため除かない */
export function sortOut(items: { file: File; path: string }[]): Intake {
  const inFolder = (path: string) => path.includes("/");
  const picked = items.filter((i) => !inFolder(i.path) || READABLE.test(i.path));
  return {
    files: picked.map((i) => ({ file: i.file, name: i.path })).sort((a, b) => (inFolder(a.name) || inFolder(b.name) ? order.compare(a.name, b.name) : 0)),
    skipped: items.length - picked.length,
  };
}

export const fromList = (files: Iterable<File>): Intake => sortOut([...files].map((file) => ({ file, path: file.webkitRelativePath || file.name || "貼り付けた画像" })));

export async function fromDrop(data: DataTransfer): Promise<Intake> {
  // 項目は最初の待ち（await）の後に読めなくなるので、先にすべて取り出す
  const entries = [...data.items].flatMap((i) => { const e = i.webkitGetAsEntry?.(); return e ? [e] : []; });
  if (!entries.some((e) => e.isDirectory)) return fromList(data.files);
  const found: { file: File; path: string }[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) {
      const file = await new Promise<File>((done, fail) => (e as FileSystemFileEntry).file(done, fail));
      found.push({ file, path: e.fullPath.replace(/^\//, "") });
      return;
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    // 1 回で返るのは最大 100 件なので、空になるまで繰り返す
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
      if (!some.length) return;
      for (const x of some) await walk(x);
    }
  };
  for (const e of entries) await walk(e);
  return sortOut(found);
}
