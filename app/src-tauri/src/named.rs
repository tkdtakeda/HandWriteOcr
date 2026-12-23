//! 読み取った文字を名前にしたファイルを、選ばれたフォルダーへ書く。既にあるファイルは決して上書きしない。

use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};

/// 同じ名前があるときに試す番号の上限
const MAX_TRIES: u32 = 999;

/// 画面側でも整えているが、フォルダーの外へ書けないよう、書く直前にも確かめる
fn check(name: &str) -> Result<()> {
    let bad = |c: char| c.is_control() || r#"\/:*?"<>|"#.contains(c);
    if name.trim().is_empty() || name.contains(bad) || name.starts_with('.') || name.ends_with(['.', ' ']) {
        bail!("ファイル名に使えない文字があります: {name}");
    }
    Ok(())
}

/// `名前.拡張子` で書く。あれば `名前 (2).拡張子` のように番号を足す
pub fn write_new(folder: &Path, name: &str, ext: &str, bytes: &[u8]) -> Result<PathBuf> {
    check(name)?;
    for n in 1..=MAX_TRIES {
        let file = if n == 1 { format!("{name}.{ext}") } else { format!("{name} ({n}).{ext}") };
        let path = folder.join(file);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                if let Err(e) = f.write_all(bytes).and_then(|()| f.sync_all()) {
                    drop(f);
                    // 途中までの壊れたファイルを残さない（今この関数が作ったもの）
                    let _ = std::fs::remove_file(&path);
                    return Err(e).context("書き込めませんでした。空き容量を確かめてください");
                }
                return Ok(path);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e).with_context(|| format!("「{}」に保存できません", folder.display())),
        }
    }
    bail!("同じ名前のファイルが多すぎます: {name}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_overwrites_and_stays_in_folder() {
        let dir = std::env::temp_dir().join(format!("hwocr-named-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = write_new(&dir, "A-105", "pdf", b"1").unwrap();
        let second = write_new(&dir, "A-105", "pdf", b"2").unwrap();
        assert_eq!(second.file_name().unwrap(), "A-105 (2).pdf");
        assert_eq!(std::fs::read(&first).unwrap(), b"1");
        for bad in ["../x", "a\\b", "C:x", "", " ", ".x", "x.", "a\nb"] {
            assert!(write_new(&dir, bad, "pdf", b"").is_err(), "{bad:?}");
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
