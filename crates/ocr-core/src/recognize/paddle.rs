//! 活字用：PP-OCRv6（CTC 方式）。

use std::path::Path;

use anyhow::{ensure, Context, Result};
use image::{imageops, RgbImage};

use super::{argmax, pick_char, to_line_input, LineRecognizer};
use crate::runtime::{Device, SessionPool};
use crate::types::{Reading, TextSource};

const HEIGHT: u32 = 48;
const MAX_WIDTH: u32 = 3200;

pub struct PaddleRecognizer {
    pool: SessionPool,
    dict: Vec<char>,
    step: u32,
}

impl PaddleRecognizer {
    pub fn load(model: &Path, dict: &Path, device: Device) -> Result<Self> {
        let text = std::fs::read_to_string(dict).with_context(|| format!("{} を開けません", dict.display()))?;
        // 1 行 1 文字。0 番は「文字なし」、末尾は空白
        let dict = text
            .split('\n')
            .map(|l| l.trim_end_matches('\r'))
            .filter(|l| !l.is_empty())
            .map(|l| l.chars().next().unwrap())
            .chain([' '])
            .collect();
        Ok(Self {
            pool: SessionPool::parallel(model, device)?,
            dict,
            step: if device == Device::Gpu { 160 } else { 16 },
        })
    }

    pub fn measure(&self) -> Result<f32> {
        self.pool.measure([1, 3, HEIGHT as usize, 320], 5)
    }
}

impl LineRecognizer for PaddleRecognizer {
    fn source(&self) -> TextSource {
        TextSource::Printed
    }
    fn parallelism(&self) -> usize {
        self.pool.size()
    }
    fn read(&self, line: &RgbImage) -> Result<Reading> {
        let w = (line.width() as f32 * HEIGHT as f32 / line.height() as f32).round() as u32;
        let w = w.clamp(16, MAX_WIDTH);
        let resized = imageops::resize(line, w, HEIGHT, imageops::FilterType::Triangle);
        let pw = w.next_multiple_of(self.step) as usize;
        let (shape, probs) = self.pool.run([1, 3, HEIGHT as usize, pw], to_line_input(&resized, pw))?;
        let classes = *shape.last().unwrap_or(&0);
        ensure!(classes == self.dict.len() + 1, "活字用モデルと文字表が一致しません（{classes} と {}）", self.dict.len() + 1);
        Ok(decode_ctc(&probs, classes, &self.dict))
    }
}

/// 同じ文字の連続を 1 つにまとめ、「文字なし」を除く
fn decode_ctc(probs: &[f32], classes: usize, dict: &[char]) -> Reading {
    let mut chars: Vec<crate::types::CharResult> = Vec::new();
    let mut prev = 0;
    for row in probs.chunks_exact(classes) {
        let best = argmax(row);
        if best != 0 {
            if best != prev {
                chars.extend(pick_char(row, best, |i| (i > 0).then(|| dict[i - 1])));
            } else if let Some(last) = chars.last_mut() {
                last.conf = last.conf.max(row[best]);
            }
        }
        prev = best;
    }
    Reading { chars }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ctc_merges_repeats_and_keeps_separated_doubles() {
        let dict = ['あ', 'い'];
        // あ あ _ あ い
        let probs = [0.1, 0.8, 0.1, 0.1, 0.9, 0.0, 0.9, 0.1, 0.0, 0.2, 0.7, 0.1, 0.1, 0.3, 0.6];
        let r = decode_ctc(&probs, 3, &dict);
        assert_eq!(r.text(), "ああい");
        assert_eq!(r.chars[0].conf, 0.9);
        assert_eq!(r.chars[2].alt, vec!['あ']);
    }
}
