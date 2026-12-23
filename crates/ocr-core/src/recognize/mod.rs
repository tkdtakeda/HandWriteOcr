//! 切り出した 1 行の画像を文字にする。
//!
//! 新しい読み取り方を足すときは `LineRecognizer` を実装し、`pipeline` の `Models` に加える。

pub mod paddle;
pub mod parseq;

use anyhow::Result;
use image::RgbImage;

use crate::types::{CharResult, Direction, Reading, TextSource};

pub trait LineRecognizer: Send + Sync {
    fn source(&self) -> TextSource;
    /// 同時に何行まで読めるか
    fn parallelism(&self) -> usize;
    fn read(&self, line: &RgbImage) -> Result<Reading>;
}

/// 縦に長い切り抜きは「縦書き」か「1 文字だけ」か見分けられないので、両方の向きで読んで良いほうを採る。
/// 向きが指定されていて長さも十分なら、片方だけ読んで時間を省く
pub fn read_any_direction(r: &dyn LineRecognizer, line: &RgbImage, direction: Direction) -> Result<Reading> {
    let ratio = line.height() as f32 / line.width() as f32;
    if direction == Direction::Vertical && ratio > 2.5 {
        return r.read(&image::imageops::rotate270(line));
    }
    let upright = r.read(line)?;
    if ratio < 1.5 || direction == Direction::Horizontal {
        return Ok(upright);
    }
    let turned = r.read(&image::imageops::rotate270(line))?;
    Ok(if turned.confidence() > upright.confidence() { turned } else { upright })
}

/// 1 か所ぶんの確率の並びから、最有力の文字と次の候補を取り出す
pub(crate) fn pick_char(probs: &[f32], best: usize, to_char: impl Fn(usize) -> Option<char>) -> Option<CharResult> {
    let ch = to_char(best)?;
    let mut top: [(usize, f32); 3] = [(usize::MAX, 0.02); 3];
    for (i, &p) in probs.iter().enumerate() {
        if i != best && p > top[2].1 {
            top[2] = (i, p);
            top.sort_by(|a, b| b.1.total_cmp(&a.1));
        }
    }
    let alt = top.iter().filter(|t| t.0 != usize::MAX).filter_map(|t| to_char(t.0)).filter(|&c| c != ch).collect();
    Some(CharResult { ch, conf: probs[best], alt })
}

pub(crate) fn argmax(row: &[f32]) -> usize {
    row.iter().enumerate().fold((0, f32::MIN), |m, (i, &v)| if v > m.1 { (i, v) } else { m }).0
}

/// 画素を -1〜1 にし、BGR の面ごとに並べる。右の余白は 0（中間の灰色）
pub(crate) fn to_line_input(img: &RgbImage, padded_width: usize) -> Vec<f32> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut data = vec![0.0f32; 3 * h * padded_width];
    for (y, row) in img.as_raw().chunks_exact(w * 3).enumerate() {
        for (x, px) in row.chunks_exact(3).enumerate() {
            for c in 0..3 {
                data[c * h * padded_width + y * padded_width + x] = px[2 - c] as f32 / 127.5 - 1.0;
            }
        }
    }
    data
}
