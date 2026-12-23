//! PDF の埋め込み文字の取り出しと、ページの画像化（PDFium）。

use std::path::Path;
use std::sync::OnceLock;

use anyhow::{anyhow, Context, Result};
use image::RgbImage;
use pdfium_render::prelude::*;

use crate::types::Rect;

/// 画像化の細かさの下限。文字の高さが認識モデルの入力（48 画素）に近くなる値
const DPI: f32 = 200.0;
/// ページのこの割合より広く貼られた写真は、その画素数を活かす
const PHOTO_AREA: f32 = 0.05;
const MAX_SIDE: f32 = 4096.0;

static PDFIUM: OnceLock<Pdfium> = OnceLock::new();

pub fn init(native_dir: &Path) -> Result<()> {
    if PDFIUM.get().is_none() {
        let path = Pdfium::pdfium_platform_library_name_at_path(native_dir);
        let bindings = Pdfium::bind_to_library(&path).map_err(|e| anyhow!("PDF 部品を読み込めません: {e}"))?;
        let _ = PDFIUM.set(Pdfium::new(bindings));
    }
    Ok(())
}

fn with_document<T>(bytes: &[u8], f: impl FnOnce(&PdfDocument) -> Result<T>) -> Result<T> {
    let pdfium = PDFIUM.get().context("PDF 部品が準備されていません")?;
    let doc = pdfium.load_pdf_from_byte_slice(bytes, None).map_err(|e| match e {
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => {
            anyhow!("パスワード付きの PDF です。パスワードを外してから読み込んでください")
        }
        _ => anyhow!("PDF を開けません（壊れている可能性があります）: {e}"),
    })?;
    f(&doc)
}

/// 各ページの大きさ（画素）
pub fn page_sizes(bytes: &[u8]) -> Result<Vec<(u32, u32)>> {
    with_document(bytes, |doc| {
        Ok(doc.pages().iter().map(|p| page_pixels(&p)).collect())
    })
}

/// 1 ページだけの PDF を作る。絵に変えず、埋め込まれた文字もそのまま残す
pub fn extract_page(bytes: &[u8], index: usize) -> Result<Vec<u8>> {
    with_document(bytes, |doc| {
        let pdfium = PDFIUM.get().context("PDF 部品が準備されていません")?;
        let mut one = pdfium.create_new_pdf()?;
        one.pages_mut().copy_page_from_document(doc, index as _, 0)?;
        Ok(one.save_to_bytes()?)
    })
}

/// 写真を貼った PDF を粗くしないよう、写真の細かさに合わせる
fn page_pixels(page: &PdfPage) -> (u32, u32) {
    let (w, h) = (page.width().value, page.height().value);
    let dpi = page.objects().iter().filter_map(|o| photo_dpi(&o, w * h)).fold(DPI, f32::max);
    pixel_size(w, h, dpi)
}

fn photo_dpi(object: &PdfPageObject, page_area: f32) -> Option<f32> {
    let image = object.as_image_object()?;
    let b = object.bounds().ok()?;
    let (w, h) = (b.width().value, b.height().value);
    if w * h < page_area * PHOTO_AREA {
        return None;
    }
    // 横向きに貼られていても合うよう、縦横ではなく面積で比べる
    let pixels = image.width().ok()? as f32 * image.height().ok()? as f32;
    Some((pixels / (w * h)).sqrt() * 72.0)
}

fn pixel_size(w: f32, h: f32, dpi: f32) -> (u32, u32) {
    let scale = (dpi / 72.0).min(MAX_SIDE / w.max(h));
    (((w * scale).round() as u32).max(1), ((h * scale).round() as u32).max(1))
}

fn render_config(page: &PdfPage) -> PdfRenderConfig {
    let (w, h) = page_pixels(page);
    PdfRenderConfig::new().set_target_size(w as i32, h as i32).render_annotations(true).render_form_data(true)
}

pub fn render(bytes: &[u8], index: usize) -> Result<RgbImage> {
    with_document(bytes, |doc| {
        let page = doc.pages().get(index as _)?;
        let bitmap = page.render_with_config(&render_config(&page))?;
        Ok(bitmap.as_image()?.into_rgb8())
    })
}

#[derive(Debug, Clone)]
pub struct EmbeddedLine {
    pub text: String,
    pub rect: Rect,
}

#[derive(Debug, Clone, Default)]
pub struct EmbeddedText {
    /// 信用できる行
    pub good: Vec<EmbeddedLine>,
    /// 文字化けや、スキャナーが付けた隠し文字の行
    pub suspicious: Vec<EmbeddedLine>,
    /// 埋め込み文字以外（写真・手書きの線・注釈）があり、OCR でも見る必要があるか
    pub has_other_content: bool,
}

struct Glyph {
    ch: char,
    rect: Rect,
    broken: bool,
    invisible: bool,
}

pub fn embedded_text(bytes: &[u8], index: usize) -> Result<EmbeddedText> {
    with_document(bytes, |doc| {
        let page = doc.pages().get(index as _)?;
        let config = render_config(&page);
        let mut glyphs: Vec<Option<Glyph>> = Vec::new();
        if let Ok(text) = page.text() {
            for c in text.chars().iter() {
                let Some(ch) = c.unicode_char() else { continue };
                if ch == '\r' || ch == '\n' {
                    glyphs.push(None);
                    continue;
                }
                let Ok(b) = c.loose_bounds() else { continue };
                let to_px = |x, y| page.points_to_pixels(x, y, &config);
                let (Ok(a), Ok(z)) = (to_px(b.left(), b.top()), to_px(b.right(), b.bottom())) else { continue };
                let (x0, x1) = (a.0.min(z.0) as f32, a.0.max(z.0) as f32);
                let (y0, y1) = (a.1.min(z.1) as f32, a.1.max(z.1) as f32);
                glyphs.push(Some(Glyph {
                    ch,
                    rect: Rect::new(x0, y0, x1 - x0, y1 - y0),
                    // pdfium-render 0.9.8 は真偽が逆で、Ok(false) が「対応する文字が分からない」を表す
                    broken: is_broken(ch) || matches!(c.has_unicode_map_error(), Ok(false)),
                    invisible: matches!(c.render_mode(), Ok(PdfPageTextRenderMode::Invisible)),
                }));
            }
        }
        let (good, suspicious) = group_lines(glyphs);

        let mut strokes = 0;
        let mut pictures = 0;
        for object in page.objects().iter() {
            match object.object_type() {
                PdfPageObjectType::Image | PdfPageObjectType::XObjectForm => pictures += 1,
                PdfPageObjectType::Path => {
                    if let Some(p) = object.as_path_object() {
                        // 罫線は直線だけ。曲線が多ければ、手書きや輪郭化された文字の可能性がある
                        strokes += p.segments().iter().filter(|s| s.segment_type() == PdfPathSegmentType::BezierTo).count();
                    }
                }
                _ => {}
            }
        }
        let has_other_content = pictures > 0 || strokes > 12 || page.annotations().len() > 0;
        Ok(EmbeddedText { good, suspicious, has_other_content })
    })
}

/// 文字表のない PDF で出る、意味のない文字
fn is_broken(c: char) -> bool {
    matches!(c, '\u{fffd}' | '\u{fffe}' | '\u{ffff}' | '\u{0}'..='\u{8}' | '\u{e}'..='\u{1f}' | '\u{e000}'..='\u{f8ff}')
}

fn group_lines(glyphs: Vec<Option<Glyph>>) -> (Vec<EmbeddedLine>, Vec<EmbeddedLine>) {
    let (mut good, mut bad) = (Vec::new(), Vec::new());
    let mut current: Vec<Glyph> = Vec::new();
    let mut flush = |line: &mut Vec<Glyph>| {
        let line = std::mem::take(line);
        let text: String = line.iter().map(|g| g.ch).collect();
        let visible: Vec<&Glyph> = line.iter().filter(|g| !g.ch.is_whitespace()).collect();
        if visible.is_empty() {
            return;
        }
        let x0 = visible.iter().map(|g| g.rect.x).fold(f32::MAX, f32::min);
        let y0 = visible.iter().map(|g| g.rect.y).fold(f32::MAX, f32::min);
        let x1 = visible.iter().map(|g| g.rect.right()).fold(0.0, f32::max);
        let y1 = visible.iter().map(|g| g.rect.bottom()).fold(0.0, f32::max);
        let broken = visible.iter().filter(|g| g.broken).count();
        let hidden = visible.iter().filter(|g| g.invisible).count();
        let entry = EmbeddedLine { text: text.trim().to_string(), rect: Rect::new(x0, y0, x1 - x0, y1 - y0) };
        if broken * 5 > visible.len() || hidden * 2 > visible.len() { &mut bad } else { &mut good }.push(entry);
    };
    for g in glyphs {
        let Some(g) = g else {
            flush(&mut current);
            continue;
        };
        if let Some(last) = current.iter().rev().find(|l| !l.ch.is_whitespace()) {
            let h = last.rect.h.max(g.rect.h).max(1.0);
            let level = (last.rect.y + last.rect.h / 2.0 - g.rect.y - g.rect.h / 2.0).abs() < h * 0.6;
            // 大きく離れた文字は表の別の列なので、行を分ける
            let near = g.rect.x - last.rect.right() < h * 1.5 && g.rect.x > last.rect.x - h;
            let stacked = (last.rect.x - g.rect.x).abs() < h * 0.5 && (g.rect.y - last.rect.bottom()).abs() < h * 0.5;
            if !g.ch.is_whitespace() && !(level && near) && !(stacked && !level) {
                flush(&mut current);
            }
        }
        current.push(g);
    }
    flush(&mut current);
    (good, bad)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn glyph(ch: char, x: f32, y: f32) -> Option<Glyph> {
        Some(Glyph { ch, rect: Rect::new(x, y, 10.0, 12.0), broken: is_broken(ch), invisible: false })
    }

    #[test]
    fn page_size_follows_the_photo_up_to_the_limit() {
        assert_eq!(pixel_size(842.0, 595.0, DPI), (2339, 1653));
        assert_eq!(pixel_size(842.0, 595.0, 330.0), (3859, 2727));
        assert_eq!(pixel_size(842.0, 595.0, 900.0).0, 4096);
    }

    #[test]
    fn distant_columns_become_separate_lines() {
        let g = vec![glyph('品', 0.0, 0.0), glyph('名', 10.0, 0.0), glyph('数', 200.0, 0.0), glyph('量', 210.0, 0.0)];
        let (good, bad) = group_lines(g);
        assert_eq!(good.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["品名", "数量"]);
        assert!(bad.is_empty());
    }

    #[test]
    fn garbled_line_is_suspicious() {
        let (good, bad) = group_lines(vec![glyph('\u{e001}', 0.0, 0.0), glyph('\u{fffd}', 10.0, 0.0)]);
        assert!(good.is_empty());
        assert_eq!(bad.len(), 1);
    }
}
