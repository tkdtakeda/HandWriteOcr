//! 読み込んだ文書・OCR エンジン・実行中の処理を保持する。

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use anyhow::{Context, Result};
use image::RgbImage;
use ocr_core::{Document, OcrEngine};

/// 直近のページだけ画像のまま残す。50 枚すべてを残すとメモリーが足りなくなる
const RASTER_CACHE: usize = 3;

type Raster = ((u32, usize), Arc<RgbImage>);

pub struct AppState(Arc<Inner>);

pub struct Inner {
    engine: Mutex<Option<Arc<OcrEngine>>>,
    documents: Mutex<HashMap<u32, Arc<Mutex<Document>>>>,
    rasters: Mutex<VecDeque<Raster>>,
    jobs: Mutex<HashMap<u32, Arc<AtomicBool>>>,
    next_id: AtomicU32,
    /// 利用者が選んだ保存先
    folder: Mutex<Option<PathBuf>>,
}

impl AppState {
    pub fn new() -> Self {
        Self(Arc::new(Inner {
            engine: Default::default(),
            documents: Default::default(),
            rasters: Default::default(),
            jobs: Default::default(),
            next_id: AtomicU32::new(1),
            folder: Default::default(),
        }))
    }
    pub fn share(&self) -> Arc<Inner> {
        self.0.clone()
    }
}

/// モデルと実行部品の置き場所。配布版は EXE の隣、開発中はリポジトリ直下の runtime/
fn runtime_dir() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    exe.ancestors()
        .skip(1)
        .map(|d| d.join("runtime"))
        .find(|d| d.join("models").is_dir())
        .context("runtime フォルダーが見つかりません。ZIP の中身をすべて同じ場所に展開してください")
}

impl Inner {
    /// 初めて使うときに準備する。失敗しても次回また試せる
    pub fn engine(&self) -> Result<Arc<OcrEngine>> {
        let mut slot = self.engine.lock().unwrap();
        if let Some(e) = &*slot {
            return Ok(e.clone());
        }
        let dir = runtime_dir()?;
        let e = Arc::new(OcrEngine::new(&dir.join("models"), &dir.join("native"))?);
        *slot = Some(e.clone());
        Ok(e)
    }

    pub fn add_document(&self, doc: Document) -> u32 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.documents.lock().unwrap().insert(id, Arc::new(Mutex::new(doc)));
        id
    }

    pub fn document(&self, id: u32) -> Result<Arc<Mutex<Document>>> {
        self.documents.lock().unwrap().get(&id).cloned().context("ファイルが閉じられています。もう一度読み込んでください")
    }

    pub fn close_document(&self, id: u32) {
        self.documents.lock().unwrap().remove(&id);
        self.rasters.lock().unwrap().retain(|r| r.0 .0 != id);
    }

    pub fn raster(&self, id: u32, page: usize) -> Result<Arc<RgbImage>> {
        if let Some(r) = self.rasters.lock().unwrap().iter().find(|r| r.0 == (id, page)) {
            return Ok(r.1.clone());
        }
        let doc = self.document(id)?;
        // 回転と同時に進んで古い向きが残らないよう、文書を押さえたまま記憶する
        let doc = doc.lock().unwrap();
        let img = Arc::new(doc.raster(page)?);
        let mut cache = self.rasters.lock().unwrap();
        cache.push_front(((id, page), img.clone()));
        cache.truncate(RASTER_CACHE);
        Ok(img)
    }

    pub fn forget_raster(&self, id: u32, page: usize) {
        self.rasters.lock().unwrap().retain(|r| r.0 != (id, page));
    }

    pub fn set_folder(&self, folder: PathBuf) {
        *self.folder.lock().unwrap() = Some(folder);
    }
    pub fn folder(&self) -> Result<PathBuf> {
        self.folder.lock().unwrap().clone().context("保存先のフォルダーを選んでください")
    }

    pub fn start_job(&self, id: u32) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.jobs.lock().unwrap().insert(id, flag.clone());
        flag
    }
    pub fn end_job(&self, id: u32) {
        self.jobs.lock().unwrap().remove(&id);
    }
    pub fn cancel_job(&self, id: u32) {
        if let Some(f) = self.jobs.lock().unwrap().get(&id) {
            f.store(true, Ordering::Relaxed);
        }
    }
}
