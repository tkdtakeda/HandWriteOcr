//! 文字のある場所を探す（PP-OCRv6 の検出モデル + DB 後処理）。

use std::path::Path;

use anyhow::Result;
use image::{imageops, GrayImage, Luma, RgbImage};
use imageproc::contours::{find_contours, BorderType};
use imageproc::geometry::min_area_rect;
use rayon::prelude::*;

use crate::runtime::{Device, SessionPool};

const PIXEL_THRESHOLD: f32 = 0.25;
const BOX_THRESHOLD: f32 = 0.5;
const UNCLIP: f32 = 1.6;

pub type Quad = [[f32; 2]; 4];

pub struct TextDetector {
    pool: SessionPool,
    /// 入力の縦横をこの倍数にそろえる
    step: u32,
}

impl TextDetector {
    pub fn load(model: &Path, device: Device) -> Result<Self> {
        Ok(Self {
            pool: SessionPool::single(model, device)?,
            // GPU は大きさが変わるたびに準備し直すので、粗くそろえて使い回す
            step: if device == Device::Gpu { 320 } else { 32 },
        })
    }

    pub fn measure(&self) -> Result<f32> {
        self.pool.measure([1, 3, 640, 640], 3)
    }

    /// `limit` は長辺の画素数。元より大きくはしない（ただし小さな切り抜きは 2 倍まで広げる）
    pub fn detect(&self, img: &RgbImage, limit: u32) -> Result<Vec<Quad>> {
        let long = img.width().max(img.height()) as f32;
        let scale = (limit as f32 / long).min(if long < 480.0 { 2.0 } else { 1.0 });
        let w = ((img.width() as f32 * scale).round() as u32).max(8);
        let h = ((img.height() as f32 * scale).round() as u32).max(8);
        let (pw, ph) = (w.next_multiple_of(self.step), h.next_multiple_of(self.step));
        let resized = if (w, h) == img.dimensions() {
            img.clone()
        } else {
            imageops::resize(img, w, h, imageops::FilterType::Triangle)
        };

        let data = to_input(&resized, pw as usize, ph as usize);
        let (_, prob) = self.pool.run([1, 3, ph as usize, pw as usize], data)?;
        let (sx, sy) = (w as f32 / img.width() as f32, h as f32 / img.height() as f32);
        let mut quads = boxes_from_map(&prob, pw as usize, w, h);
        for q in &mut quads {
            for p in q.iter_mut() {
                p[0] = (p[0] / sx).clamp(0.0, img.width() as f32);
                p[1] = (p[1] / sy).clamp(0.0, img.height() as f32);
            }
        }
        Ok(quads)
    }
}

/// 学習時と同じ並び（BGR）・平均・分散にそろえる
fn to_input(img: &RgbImage, pw: usize, ph: usize) -> Vec<f32> {
    const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
    const STD: [f32; 3] = [0.229, 0.224, 0.225];
    let w = img.width() as usize;
    let raw = img.as_raw();
    let mut data = vec![0.0f32; 3 * pw * ph];
    data.par_chunks_mut(pw * ph).enumerate().for_each(|(c, plane)| {
        let table: Vec<f32> = (0..256).map(|v| (v as f32 / 255.0 - MEAN[c]) / STD[c]).collect();
        for (y, row) in raw.chunks_exact(w * 3).enumerate() {
            let dst = &mut plane[y * pw..y * pw + w];
            for (d, px) in dst.iter_mut().zip(row.chunks_exact(3)) {
                *d = table[px[2 - c] as usize];
            }
        }
    });
    data
}

/// 「文字らしさ」の地図から、文字列を囲む（傾きも考えた）枠を作る
fn boxes_from_map(prob: &[f32], stride: usize, w: u32, h: u32) -> Vec<Quad> {
    // 端に接した文字も輪郭が閉じるよう、1 画素の余白を付ける
    let mask = GrayImage::from_fn(w + 2, h + 2, |x, y| {
        let inside = x > 0 && y > 0 && x <= w && y <= h;
        let on = inside && prob[(y as usize - 1) * stride + x as usize - 1] > PIXEL_THRESHOLD;
        Luma([if on { 255 } else { 0 }])
    });
    find_contours::<i32>(&mask)
        .into_iter()
        .filter(|c| c.border_type == BorderType::Outer && c.points.len() >= 4)
        .filter_map(|c| {
            let (x0, x1) = min_max(c.points.iter().map(|p| p.x));
            let (y0, y1) = min_max(c.points.iter().map(|p| p.y));
            if x1 - x0 < 3 || y1 - y0 < 3 {
                return None;
            }
            let q = min_area_rect(&c.points).map(|p| [p.x as f32 - 1.0, p.y as f32 - 1.0]);
            let q = order(q);
            (score(prob, stride, w, h, &q) >= BOX_THRESHOLD).then(|| expand(&q))
        })
        .collect()
}

fn min_max(it: impl Iterator<Item = i32>) -> (i32, i32) {
    it.fold((i32::MAX, i32::MIN), |(a, b), v| (a.min(v), b.max(v)))
}

/// 左上・右上・右下・左下の順に並べる
fn order(mut q: Quad) -> Quad {
    q.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let (l, r) = q.split_at_mut(2);
    l.sort_by(|a, b| a[1].total_cmp(&b[1]));
    r.sort_by(|a, b| a[1].total_cmp(&b[1]));
    [l[0], r[0], r[1], l[1]]
}

fn score(prob: &[f32], stride: usize, w: u32, h: u32, q: &Quad) -> f32 {
    let xs = q.map(|p| p[0]);
    let ys = q.map(|p| p[1]);
    let range = |v: [f32; 4], max: u32| {
        let lo = v.iter().cloned().fold(f32::MAX, f32::min).max(0.0) as usize;
        let hi = (v.iter().cloned().fold(f32::MIN, f32::max).max(0.0) as usize).min(max as usize - 1);
        (lo, hi)
    };
    let ((x0, x1), (y0, y1)) = (range(xs, w), range(ys, h));
    let inside = |x: f32, y: f32| {
        (0..4).all(|i| {
            let (a, b) = (q[i], q[(i + 1) % 4]);
            (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -0.5
        })
    };
    let (mut sum, mut n) = (0.0, 0u32);
    for y in y0..=y1 {
        for x in x0..=x1 {
            if inside(x as f32, y as f32) {
                sum += prob[y * stride + x];
                n += 1;
            }
        }
    }
    if n == 0 { 0.0 } else { sum / n as f32 }
}

/// モデルは文字の芯だけを返すので、文字全体を囲むまで広げる
fn expand(q: &Quad) -> Quad {
    let len = |a: [f32; 2], b: [f32; 2]| ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt().max(1.0);
    let (w, h) = (len(q[0], q[1]), len(q[0], q[3]));
    let d = w * h * UNCLIP / (2.0 * (w + h));
    let u = [(q[1][0] - q[0][0]) / w * d, (q[1][1] - q[0][1]) / w * d];
    let v = [(q[3][0] - q[0][0]) / h * d, (q[3][1] - q[0][1]) / h * d];
    let shift = |p: [f32; 2], su: f32, sv: f32| [p[0] + su * u[0] + sv * v[0], p[1] + su * u[1] + sv * v[1]];
    [shift(q[0], -1.0, -1.0), shift(q[1], 1.0, -1.0), shift(q[2], 1.0, 1.0), shift(q[3], -1.0, 1.0)]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_one_expanded_box_per_blob() {
        let (w, h) = (100u32, 60u32);
        let mut prob = vec![0.0f32; (w * h) as usize];
        for y in 20..30 {
            for x in 10..70 {
                prob[(y * w + x) as usize] = 0.9;
            }
        }
        let boxes = boxes_from_map(&prob, w as usize, w, h);
        assert_eq!(boxes.len(), 1);
        let q = boxes[0];
        assert!(q[0][0] < 10.0 && q[0][1] < 20.0, "{q:?}");
        assert!(q[2][0] > 69.0 && q[2][1] > 29.0, "{q:?}");
    }

    #[test]
    fn weak_blob_is_ignored() {
        let mut prob = vec![0.0f32; 60 * 60];
        for y in 20..30 {
            for x in 10..40 {
                prob[y * 60 + x] = 0.3;
            }
        }
        assert!(boxes_from_map(&prob, 60, 60, 60).is_empty());
    }
}
