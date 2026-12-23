//! 同梱サンプルを実際のモデルで読む。`node scripts/fetch-runtime.mjs` の後に動く。

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::OnceLock;

use ocr_core::pipeline::{Job, PageInput, CANCELLED};
use ocr_core::*;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn engine() -> Option<&'static OcrEngine> {
    static ENGINE: OnceLock<Option<OcrEngine>> = OnceLock::new();
    ENGINE
        .get_or_init(|| {
            let runtime = root().join("runtime");
            if !runtime.join("models").exists() {
                // CI では必ず用意する。手元で未取得のときだけ飛ばす
                assert!(std::env::var("CI").is_err(), "runtime/ がありません");
                eprintln!("runtime/ がないため、モデルを使うテストを飛ばしました");
                return None;
            }
            Some(OcrEngine::new(&runtime.join("models"), &runtime.join("native")).unwrap())
        })
        .as_ref()
}

fn read(engine: &OcrEngine, file: &str, page: usize, opt: &OcrOptions, cancel: bool) -> anyhow::Result<PageResult> {
    let doc = Document::open(std::fs::read(root().join("app/ui/public/samples").join(file))?)?;
    let image = doc.raster(page)?;
    engine.recognize(
        PageInput { image: &image, embedded: doc.embedded(page)?, prepare_ms: 0.0, embedded_ms: 0.0 },
        opt,
        &Job { cancel: &AtomicBool::new(cancel), progress: &|_| {} },
    )
}

fn cpu() -> OcrOptions {
    OcrOptions { device: DeviceChoice::Cpu, ..Default::default() }
}

#[test]
fn embedded_text_is_used_without_ocr() {
    let Some(e) = engine() else { return };
    let r = read(e, "form-embedded.pdf", 0, &cpu(), false).unwrap();
    assert!(r.lines.iter().all(|l| l.source == TextSource::Embedded), "{:?}", r.notes);
    assert!(r.lines.iter().any(|l| l.text == "六角ボルト M8"));
    assert_eq!(r.metrics.detect_ms, 0.0);
}

#[test]
fn handwriting_in_pdf_is_read_beside_embedded_text() {
    let Some(e) = engine() else { return };
    let r = read(e, "form-embedded.pdf", 1, &cpu(), false).unwrap();
    let find = |t: &str| r.lines.iter().find(|l| l.text == t).unwrap_or_else(|| panic!("{t} がない: {:?}", r.lines));
    assert_eq!(find("A-105").source, TextSource::Embedded);
    assert_ne!(find("良好").source, TextSource::Embedded);
    // 見出し 6 + 部品 3 行 × 4 列 = 18。増えていれば同じ文字を二重に読んでいる
    assert_eq!(r.lines.len(), 18, "{:?}", r.lines.iter().map(|l| &l.text).collect::<Vec<_>>());
}

#[test]
fn hidden_scanner_text_is_replaced_by_ocr() {
    let Some(e) = engine() else { return };
    let r = read(e, "scan-hidden-text.pdf", 0, &cpu(), false).unwrap();
    assert!(r.lines.iter().any(|l| l.text == "作業報告書"));
    assert!(!r.notes.is_empty());
}

#[test]
fn region_limits_what_is_read() {
    let Some(e) = engine() else { return };
    let opt = OcrOptions { regions: vec![Rect::new(330.0, 200.0, 380.0, 250.0)], ..cpu() };
    let r = read(e, "photo-notes.jpg", 0, &opt, false).unwrap();
    let texts: Vec<&str> = r.lines.iter().map(|l| l.text.as_str()).collect();
    assert!(texts.contains(&"キズあり") && texts.len() == 2, "{texts:?}");
}

/// GPU と CPU で同じ文字が読めること。GPU のない CI では `--features software-gpu` で確かめる
#[cfg(windows)]
#[test]
fn gpu_reads_the_same_text_as_cpu() {
    let Some(e) = engine() else { return };
    if !cfg!(feature = "software-gpu") {
        eprintln!("GPU の有無は PC によるため、software-gpu を付けたときだけ確かめます");
        return;
    }
    for file in ["photo-dirt.jpg", "photo-notes.jpg", "photo-list.jpg"] {
        let texts = |device| {
            let t = std::time::Instant::now();
            let r = read(e, file, 0, &OcrOptions { device, ..Default::default() }, false).unwrap();
            assert_eq!(r.metrics.device_note, None);
            eprintln!("{file} {} {:.1} 秒", r.metrics.device, t.elapsed().as_secs_f32());
            // 2 つの読み方の信頼度がほぼ同点だと、端数の違いで採用する側が入れ替わる。
            // そのため採用した文字だけでなく、候補の組が同じかを比べる
            r.lines
                .into_iter()
                .map(|l| {
                    let mut readings = vec![l.text];
                    readings.extend(l.other.map(|o| o.text));
                    readings.sort();
                    readings
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(texts(DeviceChoice::Gpu), texts(DeviceChoice::Cpu), "{file}");
    }
}

#[test]
fn vertical_writing_is_ordered_from_the_right() {
    let Some(e) = engine() else { return };
    let texts = |file, opt: &OcrOptions| read(e, file, 0, opt, false).unwrap().lines.into_iter().map(|l| l.text).collect::<Vec<_>>();
    let photo = ["点検のお願い", "配管の汚れを確認", "して下さい", "倉庫の鍵は受付へ"];
    assert_eq!(texts("photo-vertical.jpg", &cpu()), photo);
    assert_eq!(texts("photo-vertical.jpg", &OcrOptions { direction: Direction::Vertical, ..cpu() }), photo);
    assert_eq!(texts("vertical.pdf", &cpu())[..2], ["設備点検のご案内", "来週の月曜日に点検を行います"]);
}

#[test]
fn cancel_stops_with_a_clear_message() {
    let Some(e) = engine() else { return };
    assert_eq!(read(e, "photo-notes.jpg", 0, &cpu(), true).unwrap_err().to_string(), CANCELLED);
}

#[test]
fn one_page_pdf_keeps_its_embedded_text() {
    let Some(_) = engine() else { return };
    let doc = Document::open(std::fs::read(root().join("app/ui/public/samples/form-embedded.pdf")).unwrap()).unwrap();
    let one = Document::open(doc.copy_bytes(Some(1)).unwrap().0).unwrap();
    assert_eq!(one.pages().len(), 1);
    let texts = |d: &Document, i| d.embedded(i).unwrap().unwrap().good.into_iter().map(|l| l.text).collect::<Vec<_>>();
    assert!(!texts(&one, 0).is_empty());
    assert_eq!(texts(&one, 0), texts(&doc, 1));
    assert_eq!(doc.copy_bytes(None).unwrap().0, std::fs::read(root().join("app/ui/public/samples/form-embedded.pdf")).unwrap());
}

#[test]
fn photo_copy_is_the_original_with_its_real_extension() {
    let bytes = std::fs::read(root().join("app/ui/public/samples/photo-dirt.jpg")).unwrap();
    let doc = Document::open(bytes.clone()).unwrap();
    assert_eq!(doc.copy_bytes(None).unwrap(), (bytes, "jpg"));
}

#[test]
fn photos_in_a_pdf_keep_their_resolution() {
    let Some(e) = engine() else { return };
    let doc = Document::open(std::fs::read(root().join("app/ui/public/samples/photo-album.pdf")).unwrap()).unwrap();
    let page = &doc.pages()[0];
    // 幅 2000 画素の写真を、幅 505pt（A4 の幅は 595pt）に貼ってある
    assert!((page.width as i32 - 2356).abs() < 8, "{page:?}");
    let raster = doc.raster(0).unwrap();
    assert_eq!((raster.width(), raster.height()), (page.width, page.height));
    let texts: Vec<String> = read(e, "photo-album.pdf", 0, &cpu(), false).unwrap().lines.into_iter().map(|l| l.text).collect();
    assert!(texts.iter().any(|t| t.contains("A-105")), "{texts:?}");
    assert!(texts.iter().any(|t| t.contains("水漏れなし")), "{texts:?}");
}
