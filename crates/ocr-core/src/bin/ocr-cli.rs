//! 画面なしで読み取りを試す道具。精度・速度の比較と自動テストに使う。
//!
//! ocr-cli [--runtime DIR] [--device auto|gpu|cpu] [--engine compare|fast|printed]
//!         [--quality standard|high] [--embedded auto|always|never] [--direction auto|horizontal|vertical] [--size N]
//!         [--render DIR] [--white] [--repeat N] [--json] [--benchmark] ファイル...
//! ocr-cli --prepare   手書き用モデルの下ごしらえ（配布物を作るときに 1 回）

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use anyhow::{Context, Result};
use ocr_core::imaging::{find_white_regions, WhiteOptions};
use ocr_core::pipeline::{Job, PageInput};
use ocr_core::{Document, OcrEngine, OcrOptions};

fn main() -> Result<()> {
    let mut opt = serde_json::to_value(OcrOptions::default())?;
    let (mut runtime, mut files) = (PathBuf::from("runtime"), Vec::new());
    let (mut white, mut json, mut bench, mut prepare, mut repeat) = (false, false, false, false, 1);
    let mut render: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut value = || args.next().with_context(|| format!("{a} の値がありません"));
        match a.as_str() {
            "--runtime" => runtime = value()?.into(),
            "--device" | "--engine" | "--quality" | "--embedded" | "--direction" => opt[&a[2..]] = value()?.into(),
            "--size" => opt["detectSize"] = value()?.parse::<u32>()?.into(),
            "--render" => render = Some(value()?.into()),
            "--repeat" => repeat = value()?.parse()?,
            "--white" => white = true,
            "--json" => json = true,
            "--prepare" => prepare = true,
            "--benchmark" => bench = true,
            _ => files.push(PathBuf::from(a)),
        }
    }
    let opt: OcrOptions = serde_json::from_value(opt)?;
    let engine = OcrEngine::new(&runtime.join("models"), &runtime.join("native"))?;
    if prepare {
        for entry in std::fs::read_dir(runtime.join("models"))? {
            let path = entry?.path();
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            if name.starts_with("parseq") && !name.contains(".prepared") {
                println!("{}", ocr_core::runtime::prepare_model(&path)?.display());
            }
        }
    }
    if bench {
        println!("{}", serde_json::to_string_pretty(&engine.run_benchmark()?)?);
    }

    let mut all = Vec::new();
    for f in &files {
        let doc = Document::open(std::fs::read(f)?).with_context(|| f.display().to_string())?;
        for (i, info) in doc.pages().iter().enumerate() {
            for _ in 0..repeat {
                let t = Instant::now();
                let image = doc.raster(i)?;
                let prepare_ms = t.elapsed().as_secs_f32() * 1000.0;
                let t = Instant::now();
                let embedded = doc.embedded(i)?;
                let embedded_ms = t.elapsed().as_secs_f32() * 1000.0;
                let mut o = opt.clone();
                if white {
                    o.regions = find_white_regions(&image, &WhiteOptions::default());
                }
                let r = engine.recognize(
                    PageInput { image: &image, embedded, prepare_ms, embedded_ms },
                    &o,
                    &Job { cancel: &AtomicBool::new(false), progress: &|_| {} },
                )?;
                if let Some(dir) = &render {
                    let stem = f.file_stem().unwrap_or_default().to_string_lossy();
                    image.save(dir.join(format!("{stem}-{}.jpg", i + 1)))?;
                }
                if json {
                    all.push(serde_json::json!({
                        "file": f.file_name().map(|n| n.to_string_lossy()), "page": i,
                        "width": info.width, "height": info.height, "regions": o.regions, "result": r,
                    }));
                    continue;
                }
                let m = &r.metrics;
                println!("== {} p{} {}x{} {} 計{:.0}ms（準備{:.0} 埋込{:.0} モデル{:.0} 検出{:.0} 活字{:.0} 手書き{:.0}）範囲{} 面積{:.0}%",
                    f.display(), i + 1, info.width, info.height, m.device, m.total_ms, m.prepare_ms, m.embedded_ms,
                    m.model_load_ms, m.detect_ms, m.printed_ms, m.handwriting_ms, m.region_count, m.area_ratio * 100.0);
                for n in r.notes.iter().chain(&m.device_note) {
                    println!("   ※ {n}");
                }
                for l in &r.lines {
                    let other = l.other.as_ref().map(|o| format!("  ⇔ {} ({:.2})", o.text, o.confidence)).unwrap_or_default();
                    println!("   {:.2} {:?} {}{}", l.confidence, l.source, l.text, other);
                }
            }
        }
    }
    if json {
        println!("{}", serde_json::to_string(&all)?);
    }
    Ok(())
}
