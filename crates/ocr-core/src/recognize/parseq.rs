//! 手書き用：NDLOCR-Lite の PARSeq（国立国会図書館、CC BY 4.0）。
//! 1 行の長さに合わせて 3 種類のモデルを使い分ける。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{ensure, Context, Result};
use image::{imageops, RgbImage};

use super::{argmax, pick_char, to_line_input, LineRecognizer};
use crate::runtime::{Device, SessionPool};
use crate::types::{Reading, TextSource};

const HEIGHT: u32 = 24;

struct Size {
    file: &'static str,
    width: u32,
    max_chars: usize,
    /// 縦横比がここまでの行に使う
    max_aspect: f32,
}

const SIZES: [Size; 3] = [
    Size { file: "parseq-ndl-24x256-30-tiny-499epoch-261124.onnx", width: 256, max_chars: 30, max_aspect: 14.0 },
    Size { file: "parseq-ndl-24x384-50-tiny-278epoch-261124.onnx", width: 384, max_chars: 50, max_aspect: 24.0 },
    Size { file: "parseq-ndl-24x768-100-tiny-153epoch-261124.onnx", width: 768, max_chars: 100, max_aspect: f32::MAX },
];

pub struct ParseqRecognizer {
    dir: PathBuf,
    device: Device,
    charset: Vec<char>,
    /// 長い行用は、必要になったときに初めて開く
    pools: [Mutex<Option<Arc<SessionPool>>>; 3],
}

impl ParseqRecognizer {
    pub fn load(dir: &Path, device: Device) -> Result<Self> {
        let path = dir.join("NDLmoji.yaml");
        let yaml = std::fs::read_to_string(&path).with_context(|| format!("{} を開けません", path.display()))?;
        let charset = parse_charset(&yaml).context("手書き用の文字表を読めません")?;
        let this = Self { dir: dir.into(), device, charset, pools: Default::default() };
        this.pool(0)?;
        Ok(this)
    }

    fn pool(&self, i: usize) -> Result<Arc<SessionPool>> {
        let mut slot = self.pools[i].lock().unwrap();
        if let Some(p) = &*slot {
            return Ok(p.clone());
        }
        let p = Arc::new(SessionPool::parallel(&self.dir.join(SIZES[i].file), self.device)?);
        *slot = Some(p.clone());
        Ok(p)
    }

    fn read_with(&self, i: usize, line: &RgbImage) -> Result<Reading> {
        let size = &SIZES[i];
        let resized = imageops::resize(line, size.width, HEIGHT, imageops::FilterType::Triangle);
        let input = to_line_input(&resized, size.width as usize);
        let (shape, mut logits) = self.pool(i)?.run([1, 3, HEIGHT as usize, size.width as usize], input)?;
        let classes = *shape.last().unwrap_or(&0);
        ensure!(classes == self.charset.len() + 1, "手書き用モデルと文字表が一致しません（{classes} と {}）", self.charset.len() + 1);

        let mut chars = Vec::new();
        for row in logits.chunks_exact_mut(classes) {
            let best = argmax(row);
            if best == 0 {
                break; // 0 番は「行の終わり」
            }
            softmax(row);
            chars.extend(pick_char(row, best, |i| (i > 0).then(|| self.charset[i - 1])));
        }
        Ok(Reading { chars })
    }
}

impl LineRecognizer for ParseqRecognizer {
    fn source(&self) -> TextSource {
        TextSource::Handwriting
    }
    fn parallelism(&self) -> usize {
        if self.device == Device::Cpu { crate::runtime::cpu_cores().clamp(1, 6) } else { 1 }
    }
    fn read(&self, line: &RgbImage) -> Result<Reading> {
        let aspect = line.width() as f32 / line.height() as f32;
        let mut i = SIZES.iter().position(|s| aspect <= s.max_aspect).unwrap_or(2);
        loop {
            let r = self.read_with(i, line)?;
            // 文字数の上限に届いたら途中で切れているので、長い行用で読み直す
            if r.chars.len() + 1 < SIZES[i].max_chars || i + 1 == SIZES.len() {
                return Ok(r);
            }
            i += 1;
        }
    }
}

fn softmax(row: &mut [f32]) {
    let max = row.iter().cloned().fold(f32::MIN, f32::max);
    let mut sum = 0.0;
    for v in row.iter_mut() {
        *v = (*v - max).exp();
        sum += *v;
    }
    row.iter_mut().for_each(|v| *v /= sum);
}

/// `charset_train: "..."` の行を読む。YAML の二重引用符は JSON の文字列とほぼ同じ書き方
fn parse_charset(yaml: &str) -> Option<Vec<char>> {
    let line = yaml.lines().find_map(|l| l.trim().strip_prefix("charset_train:"))?;
    let s: String = serde_json::from_str(line.trim()).ok()?;
    Some(s.chars().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_charset_with_escapes() {
        let y = "model:\n  charset_train: \" !\\\"#\\\\あ\"\n";
        assert_eq!(parse_charset(y).unwrap(), vec![' ', '!', '"', '#', '\\', 'あ']);
    }
}
