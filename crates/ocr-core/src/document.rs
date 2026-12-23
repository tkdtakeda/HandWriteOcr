//! 読み込んだファイル（写真 1 枚、または複数ページの PDF）。

use anyhow::{Context, Result};
use image::{imageops, RgbImage};
use serde::Serialize;

use crate::imaging;
use crate::pdf::{self, EmbeddedText};
use crate::types::Rect;

#[derive(Debug, Clone, Serialize)]
pub struct PageInfo {
    pub width: u32,
    pub height: u32,
}

pub struct Document {
    bytes: Vec<u8>,
    is_pdf: bool,
    sizes: Vec<(u32, u32)>,
    /// 利用者が指定した回転（90 度単位、時計回り）
    turns: Vec<u8>,
}

impl Document {
    pub fn open(bytes: Vec<u8>) -> Result<Self> {
        let is_pdf = bytes[..bytes.len().min(1024)].windows(5).any(|w| w == b"%PDF-");
        let sizes = if is_pdf { pdf::page_sizes(&bytes)? } else { vec![imaging::decode(&bytes)?.dimensions()] };
        Ok(Self { bytes, is_pdf, turns: vec![0; sizes.len()], sizes })
    }

    pub fn is_pdf(&self) -> bool {
        self.is_pdf
    }

    /// 写しとして保存する中身と拡張子。PDF はページを指定すると、その 1 ページだけの PDF にする。画面での回転は含めない
    pub fn copy_bytes(&self, page: Option<usize>) -> Result<(Vec<u8>, &'static str)> {
        if !self.is_pdf {
            // 名前の拡張子は間違っていることがあるので、中身から決める
            let format = image::guess_format(&self.bytes)?;
            let ext = format.extensions_str().first().context("画像の形式が分かりません")?;
            return Ok((self.bytes.clone(), ext));
        }
        Ok(match page {
            Some(i) if self.sizes.len() > 1 => (pdf::extract_page(&self.bytes, i)?, "pdf"),
            _ => (self.bytes.clone(), "pdf"),
        })
    }

    pub fn pages(&self) -> Vec<PageInfo> {
        (0..self.sizes.len()).map(|i| self.page(i)).collect()
    }

    fn page(&self, i: usize) -> PageInfo {
        let (w, h) = self.sizes[i];
        if self.turns[i] % 2 == 1 { PageInfo { width: h, height: w } } else { PageInfo { width: w, height: h } }
    }

    pub fn rotate(&mut self, index: usize) -> Result<PageInfo> {
        let t = self.turns.get_mut(index).context("そのページはありません")?;
        *t = (*t + 1) % 4;
        Ok(self.page(index))
    }

    pub fn raster(&self, index: usize) -> Result<RgbImage> {
        let turn = *self.turns.get(index).context("そのページはありません")?;
        let img = if self.is_pdf { pdf::render(&self.bytes, index)? } else { imaging::decode(&self.bytes)? };
        Ok(match turn {
            1 => imageops::rotate90(&img),
            2 => imageops::rotate180(&img),
            3 => imageops::rotate270(&img),
            _ => img,
        })
    }

    pub fn embedded(&self, index: usize) -> Result<Option<EmbeddedText>> {
        if !self.is_pdf {
            return Ok(None);
        }
        let mut text = pdf::embedded_text(&self.bytes, index)?;
        let (w, h) = self.sizes[index];
        for l in text.good.iter_mut().chain(text.suspicious.iter_mut()) {
            l.rect = turn_rect(&l.rect, self.turns[index], w as f32, h as f32);
        }
        Ok(Some(text))
    }
}

fn turn_rect(r: &Rect, turn: u8, w: f32, h: f32) -> Rect {
    match turn {
        1 => Rect::new(h - r.bottom(), r.x, r.h, r.w),
        2 => Rect::new(w - r.right(), h - r.bottom(), r.w, r.h),
        3 => Rect::new(r.y, w - r.right(), r.h, r.w),
        _ => *r,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_turns_return_to_start() {
        let (mut r, mut w, mut h) = (Rect::new(10.0, 20.0, 30.0, 5.0), 100.0, 60.0);
        let start = r;
        for _ in 0..4 {
            r = turn_rect(&r, 1, w, h);
            (w, h) = (h, w);
        }
        assert_eq!(r, start);
    }
}
