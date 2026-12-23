// 圧縮なしの ZIP。Excel ファイル（.xlsx）の入れ物として使う。

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: { name: string; text: string }[]): Uint8Array<ArrayBuffer> {
  const encode = new TextEncoder();
  const entries = files.map((f) => { const data = encode.encode(f.text); return { name: encode.encode(f.name), data, crc: crc32(data), at: 0 }; });
  const size = entries.reduce((s, e) => s + 30 + 46 + e.name.length * 2 + e.data.length, 22);
  const out = new Uint8Array(size), view = new DataView(out.buffer);
  let p = 0;
  const u16 = (n: number) => { view.setUint16(p, n, true); p += 2; };
  const u32 = (n: number) => { view.setUint32(p, n, true); p += 4; };
  const bytes = (b: Uint8Array) => { out.set(b, p); p += b.length; };
  /** 見出しの共通部分：版・名前は UTF-8・圧縮なし・日時（固定）・検査値・大きさ */
  const common = (e: (typeof entries)[number]) => { u16(20); u16(0x0800); u16(0); u16(0); u16(0x21); u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0); };
  for (const e of entries) { e.at = p; u32(0x04034b50); common(e); bytes(e.name); bytes(e.data); }
  const start = p;
  for (const e of entries) { u32(0x02014b50); u16(20); common(e); u16(0); u16(0); u16(0); u32(0); u32(e.at); bytes(e.name); }
  const length = p - start;
  u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length); u32(length); u32(start); u16(0);
  return out;
}
