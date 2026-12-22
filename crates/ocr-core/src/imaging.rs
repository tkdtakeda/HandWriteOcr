//! 画像の読み込み、傾いた枠の切り出し、白地さがし。

use std::io::Cursor;

use anyhow::{Context, Result};
use image::{imageops, DynamicImage, GrayImage, ImageDecoder, ImageReader, Luma, RgbImage};
use imageproc::distance_transform::Norm;
use imageproc::geometric_transformations::{warp_into, Border, Interpolation, Projection};
use imageproc::morphology;
use imageproc::region_labelling::{connected_components, Connectivity};
use serde::{Deserialize, Serialize};

use crate::types::Rect;

/// 1 枚の画像として扱う長辺の上限。これより大きい写真は縮める（読み取り精度はほぼ変わらず速くなる）
pub const MAX_SIDE: u32 = 4096;

/// 画像を開く。スマホ写真の「向き」の情報も反映する
pub fn decode(bytes: &[u8]) -> Result<RgbImage> {
    let reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let mut decoder = reader
        .into_decoder()
        .context("対応していない画像形式です（PNG・JPEG・BMP・GIF・TIFF・WebP に対応）")?;
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder).context("画像が壊れているため開けません")?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    if img.width().max(img.height()) > MAX_SIDE {
        img = img.resize(MAX_SIDE, MAX_SIDE, imageops::FilterType::Triangle);
    }
    Ok(flatten_on_white(img))
}

/// 透明な部分は白とみなす（黒にすると黒文字が消えるため）
fn flatten_on_white(img: DynamicImage) -> RgbImage {
    if !img.color().has_alpha() {
        return img.into_rgb8();
    }
    let rgba = img.into_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let p = rgba.get_pixel(x, y).0;
        let a = p[3] as u32;
        let mix = |c: u8| ((c as u32 * a + 255 * (255 - a)) / 255) as u8;
        image::Rgb([mix(p[0]), mix(p[1]), mix(p[2])])
    })
}

pub fn crop(img: &RgbImage, r: &Rect) -> RgbImage {
    imageops::crop_imm(img, r.x as u32, r.y as u32, r.w as u32, r.h as u32).to_image()
}

/// 傾いた 4 点の枠を、まっすぐな長方形として切り出す
pub fn crop_quad(img: &RgbImage, quad: &[[f32; 2]; 4]) -> Option<RgbImage> {
    let dist = |a: [f32; 2], b: [f32; 2]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt();
    let w = dist(quad[0], quad[1]).max(dist(quad[3], quad[2])).round().max(2.0);
    let h = dist(quad[0], quad[3]).max(dist(quad[1], quad[2])).round().max(2.0);
    let level = (quad[0][1] - quad[1][1]).abs() < 1.5 && (quad[0][0] - quad[3][0]).abs() < 1.5;
    if level {
        // 傾いていない枠は、変形せずそのまま切り出すほうが速い
        let r = Rect::new(quad[0][0], quad[0][1], w, h).clamp_to(img.width(), img.height())?;
        return Some(crop(img, &r));
    }
    let from = quad.map(|p| (p[0], p[1]));
    let to = [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)];
    let projection = Projection::from_control_points(from, to)?;
    let mut out = RgbImage::new(w as u32, h as u32);
    warp_into(img, projection, Interpolation::Bilinear, Border::Replicate, &mut out);
    Some(out)
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WhiteOptions {
    /// 0（真っ白だけ）〜 1（灰色がかった白も含む）
    pub tolerance: f32,
    /// 面積の割合がこれより小さい白は無視する
    pub min_area: f32,
}

impl Default for WhiteOptions {
    fn default() -> Self {
        Self { tolerance: 0.45, min_area: 0.003 }
    }
}

/// 写真の中の白い部分（ラベル・付箋・白板・紙）を探す。
///
/// 「明るく、色味が少ない」画素を集め、中の文字による穴を埋めてから塊に分ける。
pub fn find_white_regions(img: &RgbImage, opt: &WhiteOptions) -> Vec<Rect> {
    const WORK: u32 = 640;
    let scale = (WORK as f32 / img.width().max(img.height()) as f32).min(1.0);
    let (w, h) = (
        ((img.width() as f32 * scale) as u32).max(1),
        ((img.height() as f32 * scale) as u32).max(1),
    );
    let small = imageops::resize(img, w, h, imageops::FilterType::Triangle);
    let tol = opt.tolerance.clamp(0.0, 1.0);

    // 写真の明るさは様々なので、「その写真でいちばん明るいあたり」を基準にする
    let mut hist = [0u32; 256];
    for p in small.pixels() {
        hist[*p.0.iter().max().unwrap() as usize] += 1;
    }
    let mut rest = (w * h) / 100;
    let brightest = (0..256usize)
        .rev()
        .find(|&v| {
            let hit = hist[v] > rest;
            rest = rest.saturating_sub(hist[v]);
            hit
        })
        .unwrap_or(255) as f32;
    // 暗い写真の「比較的明るい所」を白と間違えないための下限
    let min_value = (brightest * (0.95 - 0.35 * tol)).max(120.0 - 30.0 * tol);
    let max_saturation = 0.08 + 0.22 * tol;

    let mask = GrayImage::from_fn(w, h, |x, y| {
        let p = small.get_pixel(x, y).0;
        let max = *p.iter().max().unwrap() as f32;
        let min = *p.iter().min().unwrap() as f32;
        let white = max >= min_value && (max - min) / max.max(1.0) <= max_saturation;
        Luma([if white { 255 } else { 0 }])
    });
    // 文字の線を埋めて一続きの白地にし、反射などの細かい点は落とす
    let mask = morphology::close(&mask, Norm::LInf, 4);
    let mask = morphology::open(&mask, Norm::LInf, 3);

    let labels = connected_components(&mask, Connectivity::Four, Luma([0u8]));
    let mut boxes: Vec<(u32, u32, u32, u32, u32)> = Vec::new();
    for (x, y, l) in labels.enumerate_pixels() {
        let l = l.0[0] as usize;
        if l == 0 {
            continue;
        }
        if boxes.len() < l {
            boxes.resize(l, (u32::MAX, u32::MAX, 0, 0, 0));
        }
        let b = &mut boxes[l - 1];
        *b = (b.0.min(x), b.1.min(y), b.2.max(x), b.3.max(y), b.4 + 1);
    }
    let min_pixels = (opt.min_area * (w * h) as f32).max(40.0);
    let mut out: Vec<Rect> = boxes
        .into_iter()
        .filter(|&(x0, y0, x1, y1, n)| {
            let (bw, bh) = ((x1 - x0 + 1) as f32, (y1 - y0 + 1) as f32);
            // 塊が枠の中をあまり埋めていないものは、壁の光の筋などで文字の下地ではない
            n as f32 >= min_pixels && bw >= 10.0 && bh >= 8.0 && n as f32 / (bw * bh) > 0.35
        })
        .filter_map(|(x0, y0, x1, y1, _)| {
            let r = Rect::new(
                x0 as f32 / scale,
                y0 as f32 / scale,
                (x1 - x0 + 1) as f32 / scale,
                (y1 - y0 + 1) as f32 / scale,
            );
            r.clamp_to(img.width(), img.height())
        })
        .collect();
    drop_nested(&mut out);
    out.sort_by(|a, b| b.area().total_cmp(&a.area()));
    out.truncate(30);
    out.sort_by(|a, b| a.y.total_cmp(&b.y));
    out
}

/// ほかの範囲にほぼ含まれる範囲を除く（同じ文字を 2 回読まないため）
pub fn drop_nested(rects: &mut Vec<Rect>) {
    rects.sort_by(|a, b| b.area().total_cmp(&a.area()));
    let mut kept: Vec<Rect> = Vec::new();
    for r in rects.iter() {
        if !kept.iter().any(|k| k.intersection(r) > r.area() * 0.8) {
            kept.push(*r);
        }
    }
    *rects = kept;
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;
    use imageproc::drawing::draw_filled_rect_mut;
    use imageproc::rect::Rect as R;

    #[test]
    fn finds_white_label_on_dark_photo() {
        let mut img = RgbImage::from_pixel(1200, 900, Rgb([110, 80, 60]));
        draw_filled_rect_mut(&mut img, R::at(300, 200).of_size(400, 160), Rgb([238, 236, 230]));
        // 文字に見立てた線
        draw_filled_rect_mut(&mut img, R::at(340, 260).of_size(300, 8), Rgb([20, 20, 60]));
        let found = find_white_regions(&img, &WhiteOptions::default());
        assert_eq!(found.len(), 1, "{found:?}");
        let expected = Rect::new(300.0, 200.0, 400.0, 160.0);
        assert!(found[0].intersection(&expected) > expected.area() * 0.93, "{found:?}");
    }

    #[test]
    fn dark_photo_without_white_has_no_region() {
        let mut img = RgbImage::from_pixel(800, 600, Rgb([60, 55, 50]));
        draw_filled_rect_mut(&mut img, R::at(100, 100).of_size(200, 200), Rgb([85, 84, 82]));
        assert!(find_white_regions(&img, &WhiteOptions::default()).is_empty());
    }

    #[test]
    fn transparent_background_becomes_white() {
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([0, 0, 0, 0]));
        let mut buf = Cursor::new(Vec::new());
        img.write_to(&mut buf, image::ImageFormat::Png).unwrap();
        assert_eq!(decode(buf.get_ref()).unwrap().get_pixel(0, 0).0, [255, 255, 255]);
    }

    #[test]
    fn nested_regions_are_removed() {
        let mut v = vec![Rect::new(10.0, 10.0, 20.0, 20.0), Rect::new(0.0, 0.0, 100.0, 100.0)];
        drop_nested(&mut v);
        assert_eq!(v, vec![Rect::new(0.0, 0.0, 100.0, 100.0)]);
    }
}
