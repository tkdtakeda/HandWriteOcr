//! 画面から呼ばれる窓口。重い処理は別スレッドで行い、画面を固めない。

use std::io::Cursor;
use std::sync::Arc;
use std::time::Instant;

use anyhow::Result;
use image::codecs::jpeg::JpegEncoder;
use ocr_core::document::PageInfo;
use ocr_core::imaging::{find_white_regions, WhiteOptions};
use ocr_core::pipeline::{Benchmark, Job, PageInput};
use ocr_core::{runtime, Document, OcrOptions, PageResult, Progress, Rect};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

use crate::named;
use crate::state::{AppState, Inner};

type Reply<T> = std::result::Result<T, String>;

async fn blocking<T: Send + 'static>(
    state: State<'_, AppState>,
    f: impl FnOnce(Arc<Inner>) -> Result<T> + Send + 'static,
) -> Reply<T> {
    let inner = state.share();
    tauri::async_runtime::spawn_blocking(move || f(inner))
        .await
        .map_err(|_| "処理が異常終了しました。もう一度お試しください".to_string())?
        .map_err(|e| format!("{e:#}"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    version: &'static str,
    gpu_names: Vec<String>,
    cpu_cores: usize,
    benchmark: Option<Benchmark>,
}

fn benchmark_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("benchmark.json"))
}

/// 起動時に呼ぶ。部品の不足はここで分かる
#[tauri::command]
pub async fn status(app: AppHandle, state: State<'_, AppState>) -> Reply<Status> {
    blocking(state, move |s| {
        let engine = s.engine()?;
        let gpu_names = runtime::gpu_names();
        // GPU を替えた PC では測り直す
        let benchmark = benchmark_file(&app)
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice::<Benchmark>(&b).ok())
            .filter(|b| b.gpu_names == gpu_names);
        if let Some(b) = &benchmark {
            engine.set_benchmark(b.clone());
        }
        Ok(Status { version: env!("CARGO_PKG_VERSION"), gpu_names, cpu_cores: runtime::cpu_cores(), benchmark })
    })
    .await
}

#[tauri::command]
pub async fn run_benchmark(app: AppHandle, state: State<'_, AppState>) -> Reply<Benchmark> {
    blocking(state, move |s| {
        let b = s.engine()?.run_benchmark()?;
        if let Some(p) = benchmark_file(&app) {
            // 保存できなくても、次回また測るだけなので続ける
            let _ = p.parent().map(std::fs::create_dir_all);
            let _ = std::fs::write(p, serde_json::to_vec(&b)?);
        }
        Ok(b)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    id: u32,
    is_pdf: bool,
    pages: Vec<PageInfo>,
}

#[tauri::command]
pub async fn open_document(state: State<'_, AppState>, request: Request<'_>) -> Reply<Opened> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("ファイルの中身を受け取れませんでした".into());
    };
    let bytes = bytes.clone();
    blocking(state, move |s| {
        s.engine()?; // PDF 部品の準備
        let doc = Document::open(bytes)?;
        let (is_pdf, pages) = (doc.is_pdf(), doc.pages());
        Ok(Opened { id: s.add_document(doc), is_pdf, pages })
    })
    .await
}

#[tauri::command]
pub fn close_document(state: State<'_, AppState>, id: u32) {
    state.share().close_document(id);
}

#[tauri::command]
pub async fn rotate_page(state: State<'_, AppState>, id: u32, page: usize) -> Reply<PageInfo> {
    blocking(state, move |s| {
        let doc = s.document(id)?;
        let mut doc = doc.lock().unwrap();
        let info = doc.rotate(page)?;
        s.forget_raster(id, page);
        Ok(info)
    })
    .await
}

#[tauri::command]
pub async fn page_image(state: State<'_, AppState>, id: u32, page: usize) -> Reply<Response> {
    blocking(state, move |s| {
        let img = s.raster(id, page)?;
        let mut out = Cursor::new(Vec::new());
        JpegEncoder::new_with_quality(&mut out, 88).encode_image(&*img)?;
        Ok(Response::new(out.into_inner()))
    })
    .await
}

#[tauri::command]
pub async fn find_white(state: State<'_, AppState>, id: u32, page: usize, options: WhiteOptions) -> Reply<Vec<Rect>> {
    blocking(state, move |s| Ok(find_white_regions(&*s.raster(id, page)?, &options))).await
}

#[tauri::command]
pub async fn recognize(
    state: State<'_, AppState>,
    job: u32,
    id: u32,
    page: usize,
    options: OcrOptions,
    progress: Channel<Progress>,
) -> Reply<PageResult> {
    let flag = state.share().start_job(job);
    let result = blocking(state.clone(), move |s| {
        let t = Instant::now();
        let image = s.raster(id, page)?;
        let prepare_ms = t.elapsed().as_secs_f32() * 1000.0;
        let t = Instant::now();
        let embedded = s.document(id)?.lock().unwrap().embedded(page)?;
        let embedded_ms = t.elapsed().as_secs_f32() * 1000.0;
        let report = |p| {
            let _ = progress.send(p);
        };
        s.engine()?.recognize(
            PageInput { image: &image, embedded, prepare_ms, embedded_ms },
            &options,
            &Job { cancel: &flag, progress: &report },
        )
    })
    .await;
    state.share().end_job(job);
    result
}

#[tauri::command]
pub fn cancel(state: State<'_, AppState>, job: u32) {
    state.share().cancel_job(job);
}

/// 保存先を選んでもらって書き出す。中身はバイト列、名前は見出しで受け取る。取りやめたときは None
#[tauri::command]
pub async fn save_file(request: Request<'_>) -> Reply<Option<String>> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("保存する中身を受け取れませんでした".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| percent_encoding::percent_decode(v.as_bytes()).decode_utf8().ok())
        .ok_or("ファイル名を受け取れませんでした")?
        .into_owned();
    let ext = name.rsplit('.').next().unwrap_or("txt").to_string();
    let picked = rfd::AsyncFileDialog::new().set_file_name(&name).add_filter(&ext, &[&ext]).save_file().await;
    let Some(file) = picked else { return Ok(None) };
    file.write(bytes).await.map_err(|e| format!("保存できませんでした。Excel などで開いていれば、閉じてからもう一度お試しください: {e}"))?;
    Ok(Some(file.path().display().to_string()))
}

/// 名前を付けたファイルの保存先を選んでもらう。取りやめたときは None
#[tauri::command]
pub async fn pick_folder(state: State<'_, AppState>) -> Reply<Option<String>> {
    let picked = rfd::AsyncFileDialog::new().set_title("名前を付けたファイルの保存先").pick_folder().await;
    let Some(folder) = picked else { return Ok(None) };
    state.share().set_folder(folder.path().to_path_buf());
    Ok(Some(folder.path().display().to_string()))
}

/// 選ばれたフォルダーへ、ファイル（または、PDF の中の 1 ページ）を新しい名前で写す。元のファイルには触れない
#[tauri::command]
pub async fn save_copy(state: State<'_, AppState>, id: u32, page: Option<usize>, name: String) -> Reply<String> {
    blocking(state, move |s| {
        let folder = s.folder()?;
        let (bytes, ext) = s.document(id)?.lock().unwrap().copy_bytes(page)?;
        let path = named::write_new(&folder, &name, ext, &bytes)?;
        Ok(path.file_name().unwrap_or_default().to_string_lossy().into_owned())
    })
    .await
}
