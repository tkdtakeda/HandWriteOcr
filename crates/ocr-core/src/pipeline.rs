//! 全体の流れ：埋め込み文字 → 文字さがし → 読み取り → 並べ替え。工程ごとに時間を測る。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use anyhow::{bail, Result};
use image::RgbImage;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::detect::{Quad, TextDetector};
use crate::imaging;
use crate::layout::{is_vertical, reading_order, vertical_order};
use crate::pdf::{EmbeddedLine, EmbeddedText};
use crate::recognize::{paddle::PaddleRecognizer, parseq::ParseqRecognizer, read_any_direction, LineRecognizer};
use crate::runtime::{self, Device};
use crate::types::*;

/// 「自信あり」とみなす、行の中でいちばん弱い文字の信頼度
const SURE: f32 = 0.92;
pub const CANCELLED: &str = "中止しました";

struct Models {
    detector: TextDetector,
    printed: PaddleRecognizer,
    /// 活字だけの設定では使わないので、必要になってから開く
    handwriting: Mutex<Option<Arc<ParseqRecognizer>>>,
}

/// GPU と CPU のどちらが速いかを実測した結果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Benchmark {
    pub gpu_names: Vec<String>,
    pub cpu_ms: f32,
    /// GPU が使えないときは None
    pub gpu_ms: Option<f32>,
    pub gpu_error: Option<String>,
    pub fastest: DeviceChoice,
}

pub struct OcrEngine {
    models_dir: PathBuf,
    models: Mutex<HashMap<(Device, Quality), Arc<Models>>>,
    benchmark: Mutex<Option<Benchmark>>,
}

/// 1 ページぶんの入力
pub struct PageInput<'a> {
    pub image: &'a RgbImage,
    pub embedded: Option<EmbeddedText>,
    /// ここまでにかかった時間（画像化・埋め込み文字の取り出し）
    pub prepare_ms: f32,
    pub embedded_ms: f32,
}

/// 途中経過の通知と中止
pub struct Job<'a> {
    pub cancel: &'a AtomicBool,
    pub progress: &'a (dyn Fn(Progress) + Sync),
}

impl Job<'_> {
    fn check(&self) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            bail!(CANCELLED);
        }
        Ok(())
    }
    fn report(&self, stage: &'static str, done: u32, total: u32) {
        (self.progress)(Progress { stage, done, total });
    }
}

fn ms(t: Instant) -> f32 {
    t.elapsed().as_secs_f32() * 1000.0
}

impl OcrEngine {
    pub fn new(models_dir: &Path, native_dir: &Path) -> Result<Self> {
        runtime::init(native_dir)?;
        crate::pdf::init(native_dir)?;
        Ok(Self { models_dir: models_dir.into(), models: Default::default(), benchmark: Default::default() })
    }

    /// 前回の実測を使い回すと、起動のたびに測らずに済む
    pub fn set_benchmark(&self, b: Benchmark) {
        *self.benchmark.lock().unwrap() = Some(b);
    }

    /// 実際に両方で動かして速さを比べる
    pub fn run_benchmark(&self) -> Result<Benchmark> {
        let measure = |device| -> Result<f32> {
            let (m, _) = self.load(device, Quality::Standard)?;
            // 文字さがし 1 回と、10 行の読み取りを想定した重み付け
            Ok(m.detector.measure()? + m.printed.measure()? * 10.0 / m.printed.parallelism() as f32)
        };
        let cpu_ms = measure(Device::Cpu)?;
        let gpu = measure(Device::Gpu);
        let gpu_ms = gpu.as_ref().ok().copied();
        let b = Benchmark {
            gpu_names: runtime::gpu_names(),
            cpu_ms,
            gpu_ms,
            gpu_error: gpu.err().map(|e| e.to_string()),
            fastest: if gpu_ms.is_some_and(|g| g < cpu_ms) { DeviceChoice::Gpu } else { DeviceChoice::Cpu },
        };
        self.set_benchmark(b.clone());
        Ok(b)
    }

    fn load(&self, device: Device, quality: Quality) -> Result<(Arc<Models>, f32)> {
        let mut cache = self.models.lock().unwrap();
        if let Some(m) = cache.get(&(device, quality)) {
            return Ok((m.clone(), 0.0));
        }
        let t = Instant::now();
        let size = match quality {
            Quality::Standard => "small",
            Quality::High => "medium",
        };
        let file = |kind: &str| self.models_dir.join(format!("pp-ocrv6_{size}_{kind}.onnx"));
        let m = Arc::new(Models {
            detector: TextDetector::load(&file("det"), device)?,
            printed: PaddleRecognizer::load(&file("rec"), &self.models_dir.join("ppocrv6_dict.txt"), device)?,
            handwriting: Mutex::new(None),
        });
        cache.insert((device, quality), m.clone());
        Ok((m, ms(t)))
    }

    fn handwriting(&self, m: &Models, device: Device) -> Result<(Arc<ParseqRecognizer>, f32)> {
        let mut slot = m.handwriting.lock().unwrap();
        if let Some(h) = &*slot {
            return Ok((h.clone(), 0.0));
        }
        let t = Instant::now();
        let h = Arc::new(ParseqRecognizer::load(&self.models_dir, device)?);
        *slot = Some(h.clone());
        Ok((h, ms(t)))
    }

    /// GPU で失敗したら CPU に切り替え、その理由を結果に残す
    pub fn recognize(&self, page: PageInput, opt: &OcrOptions, job: &Job) -> Result<PageResult> {
        let mut note = None;
        let device = match opt.device {
            DeviceChoice::Cpu => Device::Cpu,
            DeviceChoice::Gpu => Device::Gpu,
            DeviceChoice::Auto => {
                let known = self.benchmark.lock().unwrap().clone();
                let b = match known {
                    Some(b) => b,
                    None => {
                        job.report("benchmark", 0, 0);
                        self.run_benchmark()?
                    }
                };
                if b.fastest == DeviceChoice::Gpu { Device::Gpu } else { Device::Cpu }
            }
        };
        let mut result = match self.recognize_on(device, &page, opt, job) {
            Err(e) if device == Device::Gpu && e.to_string() != CANCELLED => {
                note = Some(format!("GPU で処理できなかったため CPU で読みました（{e}）"));
                self.recognize_on(Device::Cpu, &page, opt, job)?
            }
            r => r?,
        };
        result.metrics.device_note = note;
        Ok(result)
    }

    fn recognize_on(&self, device: Device, page: &PageInput, opt: &OcrOptions, job: &Job) -> Result<PageResult> {
        let start = Instant::now();
        let img = page.image;
        let (pw, ph) = img.dimensions();
        let mut m = Metrics {
            prepare_ms: page.prepare_ms,
            embedded_ms: page.embedded_ms,
            page_width: pw,
            page_height: ph,
            detect_size: opt.detect_size,
            device: device.label().into(),
            ..Default::default()
        };
        let mut notes = Vec::new();

        let mut regions: Vec<Rect> = opt.regions.iter().filter_map(|r| r.clamp_to(pw, ph)).collect();
        if !opt.regions.is_empty() && regions.is_empty() {
            bail!("指定した範囲がページの外にあります");
        }
        imaging::drop_nested(&mut regions);
        let limited = !regions.is_empty();
        if !limited {
            regions.push(Rect::new(0.0, 0.0, pw as f32, ph as f32));
        }
        m.region_count = if limited { regions.len() as u32 } else { 0 };
        m.area_ratio = (regions.iter().map(Rect::area).sum::<f32>() / (pw as f32 * ph as f32)).min(1.0);

        let in_regions = |r: &Rect| regions.iter().any(|g| g.intersection(r) > r.area() * 0.5);
        let (embedded, need_ocr) = choose_embedded(page.embedded.as_ref(), opt.embedded, &in_regions, &mut notes);

        let mut lines: Vec<TextLine> = embedded.iter().map(embedded_line).collect();
        m.embedded_lines = lines.len() as u32;

        if need_ocr {
            job.check()?;
            job.report("load", 0, 0);
            let (models, load_ms) = self.load(device, opt.quality)?;
            m.model_load_ms = load_ms;

            let t = Instant::now();
            let mut quads: Vec<Quad> = Vec::new();
            for (i, region) in regions.iter().enumerate() {
                job.check()?;
                job.report("detect", i as u32, regions.len() as u32);
                let found = if limited {
                    models.detector.detect(&imaging::crop(img, region), opt.detect_size)?
                } else {
                    models.detector.detect(img, opt.detect_size)?
                };
                quads.extend(found.into_iter().map(|q| q.map(|p| [p[0] + region.x, p[1] + region.y])));
            }
            // 埋め込み文字で読めている場所は読み直さない
            quads.retain(|q| {
                let r = bounds(q);
                // 枠の左右には文字の高さに応じた余白が付いているので、その分を引いて比べる
                covered_width(&r, &embedded) < (r.w - r.h * 0.8).max(r.w * 0.3) * 0.6
            });
            m.detect_ms = ms(t);

            let crops: Vec<(Quad, RgbImage)> =
                quads.par_iter().filter_map(|q| imaging::crop_quad(img, q).map(|c| (*q, c))).collect();
            lines.extend(self.read_lines(&models, device, &crops, opt, job, &mut m)?);
        }

        let rects: Vec<Rect> = lines.iter().map(|l| l.rect).collect();
        let vertical = match opt.direction {
            Direction::Auto => is_vertical(&rects),
            d => d == Direction::Vertical,
        };
        if vertical && opt.direction == Direction::Auto {
            notes.push("縦書きと判断し、右の行から順に並べました（「読み方」の「文字の向き」で変えられます）".into());
        }
        let order = if vertical { vertical_order(&rects) } else { reading_order(&rects) };
        let mut slots: Vec<Option<TextLine>> = lines.into_iter().map(Some).collect();
        let lines: Vec<TextLine> = order
            .into_iter()
            .enumerate()
            .map(|(id, i)| TextLine { id: id as u32, ..slots[i].take().unwrap() })
            .collect();
        m.line_count = lines.len() as u32;
        m.total_ms = ms(start) + page.prepare_ms + page.embedded_ms;
        Ok(PageResult { lines, metrics: m, notes })
    }

    fn read_lines(
        &self,
        models: &Models,
        device: Device,
        crops: &[(Quad, RgbImage)],
        opt: &OcrOptions,
        job: &Job,
        m: &mut Metrics,
    ) -> Result<Vec<TextLine>> {
        let images: Vec<&RgbImage> = crops.iter().map(|c| &c.1).collect();
        let t = Instant::now();
        let printed = read_all(&models.printed, &images, opt.direction, "printed", job)?;
        m.printed_ms = ms(t);

        let targets: Vec<usize> = match opt.engine {
            EngineMode::Printed => Vec::new(),
            EngineMode::Compare => (0..crops.len()).collect(),
            EngineMode::Fast => (0..crops.len()).filter(|&i| printed[i].weakest() < SURE).collect(),
        };
        let mut hand: Vec<Option<Reading>> = vec![None; crops.len()];
        if !targets.is_empty() {
            let (recognizer, load_ms) = self.handwriting(models, device)?;
            m.model_load_ms += load_ms;
            let t = Instant::now();
            let picked: Vec<&RgbImage> = targets.iter().map(|&i| images[i]).collect();
            for (i, r) in targets.iter().zip(read_all(&*recognizer, &picked, opt.direction, "handwriting", job)?) {
                hand[*i] = Some(r);
            }
            m.handwriting_ms = ms(t);
            m.handwriting_lines = targets.len() as u32;
        }
        Ok(crops.iter().zip(printed).zip(hand).filter_map(|((c, p), h)| merge(&c.0, p, h)).collect())
    }
}

/// 決めた並列数で全行を読む
fn read_all(r: &dyn LineRecognizer, images: &[&RgbImage], direction: Direction, stage: &'static str, job: &Job) -> Result<Vec<Reading>> {
    let total = images.len() as u32;
    let next = AtomicU32::new(0);
    let done = AtomicU32::new(0);
    job.report(stage, 0, total);
    let slots: Vec<Mutex<Reading>> = images.iter().map(|_| Mutex::new(Reading::default())).collect();
    let worker = || -> Result<()> {
        loop {
            let i = next.fetch_add(1, Ordering::Relaxed) as usize;
            if i >= images.len() {
                return Ok(());
            }
            job.check()?;
            *slots[i].lock().unwrap() = read_any_direction(r, images[i], direction)?;
            job.report(stage, done.fetch_add(1, Ordering::Relaxed) + 1, total);
        }
    };
    std::thread::scope(|s| {
        let handles: Vec<_> = (0..r.parallelism()).map(|_| s.spawn(&worker)).collect();
        handles.into_iter().try_for_each(|h| h.join().unwrap())
    })?;
    Ok(slots.into_iter().map(|s| s.into_inner().unwrap()).collect())
}

/// どの埋め込み文字を使うか、OCR も必要かを決める
fn choose_embedded(
    text: Option<&EmbeddedText>,
    mode: EmbeddedMode,
    in_regions: &dyn Fn(&Rect) -> bool,
    notes: &mut Vec<String>,
) -> (Vec<EmbeddedLine>, bool) {
    let Some(t) = text else { return (Vec::new(), true) };
    let pick = |v: &[EmbeddedLine]| v.iter().filter(|l| in_regions(&l.rect)).cloned().collect::<Vec<_>>();
    match mode {
        EmbeddedMode::Never => (Vec::new(), true),
        EmbeddedMode::Always => {
            let mut all = pick(&t.good);
            all.extend(pick(&t.suspicious));
            let need = t.has_other_content || all.is_empty();
            (all, need)
        }
        EmbeddedMode::Auto => {
            let good = pick(&t.good);
            let bad = pick(&t.suspicious).len();
            if bad > 0 {
                notes.push(format!("PDF の埋め込み文字のうち {bad} 行は、文字化けかスキャナーの隠し文字のため OCR で読みました"));
            }
            let need = t.has_other_content || bad > 0 || good.is_empty();
            (good, need)
        }
    }
}

fn embedded_line(l: &EmbeddedLine) -> TextLine {
    let r = l.rect;
    TextLine {
        id: 0,
        text: l.text.clone(),
        confidence: 1.0,
        source: TextSource::Embedded,
        rect: r,
        quad: [[r.x, r.y], [r.right(), r.y], [r.right(), r.bottom()], [r.x, r.bottom()]],
        chars: Vec::new(),
        other: None,
    }
}

/// 枠の横幅のうち、埋め込み文字がある長さ。
/// 検出の枠は文字より一回り大きいので、面積ではなく幅で比べる
fn covered_width(r: &Rect, embedded: &[EmbeddedLine]) -> f32 {
    embedded
        .iter()
        .map(|e| &e.rect)
        .filter(|e| e.bottom().min(r.bottom()) - e.y.max(r.y) > e.h.min(r.h) * 0.5)
        .map(|e| (e.right().min(r.right()) - e.x.max(r.x)).max(0.0))
        .sum()
}

fn bounds(q: &Quad) -> Rect {
    let x0 = q.iter().map(|p| p[0]).fold(f32::MAX, f32::min);
    let y0 = q.iter().map(|p| p[1]).fold(f32::MAX, f32::min);
    let x1 = q.iter().map(|p| p[0]).fold(f32::MIN, f32::max);
    let y1 = q.iter().map(|p| p[1]).fold(f32::MIN, f32::max);
    Rect::new(x0, y0, x1 - x0, y1 - y0)
}

/// 2 つの結果を比べて 1 つにする。違っていれば、選ばなかったほうも残して利用者が選べるようにする
fn merge(quad: &Quad, printed: Reading, hand: Option<Reading>) -> Option<TextLine> {
    let mut best = (printed, TextSource::Printed);
    let mut other = None;
    if let Some(h) = hand.filter(|h| !h.chars.is_empty()) {
        let same = squash(&h.text()) == squash(&best.0.text());
        if same || h.confidence() > best.0.confidence() {
            let old = std::mem::replace(&mut best, (h, TextSource::Handwriting));
            other = Some(old);
        } else {
            other = Some((h, TextSource::Handwriting));
        }
        if same {
            other = None;
        }
    }
    let (reading, source) = best;
    let text = reading.text();
    if text.trim().is_empty() {
        return None;
    }
    Some(TextLine {
        id: 0,
        confidence: reading.confidence(),
        text,
        source,
        rect: bounds(quad),
        quad: *quad,
        chars: reading.chars,
        other: other
            .filter(|(r, _)| !r.chars.is_empty())
            .map(|(r, source)| OtherReading { text: r.text(), confidence: r.confidence(), source }),
    })
}

/// 空白と全角・半角の違いは「同じ」とみなす
fn squash(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap(),
            c => c,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(s: &str, conf: f32) -> Reading {
        Reading { chars: s.chars().map(|ch| CharResult { ch, conf, alt: vec![] }).collect() }
    }
    const Q: Quad = [[0.0, 0.0], [10.0, 0.0], [10.0, 5.0], [0.0, 5.0]];

    #[test]
    fn disagreement_keeps_both() {
        let l = merge(&Q, reading("汚丸", 0.8), Some(reading("汚れ", 0.7))).unwrap();
        assert_eq!(l.text, "汚丸");
        assert_eq!(l.other.unwrap().text, "汚れ");
    }

    #[test]
    fn agreement_ignores_width_and_spaces() {
        let l = merge(&Q, reading("A-105右", 0.99), Some(reading("Ａ-105 右", 0.9))).unwrap();
        assert!(l.other.is_none());
        assert_eq!(l.source, TextSource::Handwriting);
    }

    #[test]
    fn hidden_scanner_text_is_read_again_unless_forced() {
        let line = EmbeddedLine { text: "x".into(), rect: Rect::new(0.0, 0.0, 9.0, 9.0) };
        let t = EmbeddedText { good: vec![], suspicious: vec![line], has_other_content: false };
        let mut notes = vec![];
        let (l, ocr) = choose_embedded(Some(&t), EmbeddedMode::Auto, &|_| true, &mut notes);
        assert!(l.is_empty() && ocr && notes.len() == 1);
        let (l, ocr) = choose_embedded(Some(&t), EmbeddedMode::Always, &|_| true, &mut notes);
        assert!(l.len() == 1 && !ocr);
    }
}
