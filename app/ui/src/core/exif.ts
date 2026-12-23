// JPEG に記録された撮影日時を取り出す。

/** 「2026/12/22 10:05」の形。記録がなければ空。更新日時は撮影日と違うことがあるため、代わりには使わない */
export function takenAt(bytes: Uint8Array): string {
  try { return find(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)); }
  catch { return ""; } // 壊れた記録（範囲外を指すなど）は「なし」として扱う
}

const SOI = 0xffd8, APP1 = 0xffe1, SOS = 0xffda;
const EXIF_IFD = 0x8769, DATE_TIME_ORIGINAL = 0x9003;

function find(v: DataView): string {
  if (v.getUint16(0) !== SOI) return "";
  for (let at = 2; v.getUint16(at) !== SOS; at += 2 + v.getUint16(at + 2)) {
    if (v.getUint16(at) !== APP1 || v.getUint32(at + 4) !== 0x45786966) continue; // "Exif"
    const tiff = at + 10;
    const little = v.getUint16(tiff) === 0x4949;
    const u16 = (p: number) => v.getUint16(p, little), u32 = (p: number) => v.getUint32(p, little);
    /** 項目の値（または値の場所）が入っている位置 */
    const entry = (ifd: number, tag: number): number | null => {
      for (let i = 0; i < u16(ifd); i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12 + 8;
      return null;
    };
    const exif = entry(tiff + u32(tiff + 4), EXIF_IFD);
    const date = exif === null ? null : entry(tiff + u32(exif), DATE_TIME_ORIGINAL);
    if (date === null) return "";
    const text = String.fromCharCode(...Array.from({ length: 16 }, (_, i) => v.getUint8(tiff + u32(date) + i)));
    const m = text.match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d)$/);
    return m && m[1] !== "0000" ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}` : "";
  }
  return "";
}
