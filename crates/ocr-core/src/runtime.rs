//! ONNX Runtime の準備と、GPU（DirectML）/ CPU の切り替え。

use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::Instant;

use anyhow::{anyhow, bail, Context, Result};
use ort::environment::Environment;
#[cfg(not(all(windows, feature = "software-gpu")))]
use ort::ep;
use ort::session::builder::{GraphOptimizationLevel, SessionBuilder};
use ort::session::Session;
use ort::value::Tensor;
use rayon::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Device {
    Gpu,
    Cpu,
}

impl Device {
    pub fn label(self) -> &'static str {
        match self {
            Device::Gpu => "GPU",
            Device::Cpu => "CPU",
        }
    }
}

#[cfg(windows)]
const ORT_LIBRARY: &str = "onnxruntime.dll";
#[cfg(not(windows))]
const ORT_LIBRARY: &str = "libonnxruntime.so";

static ENVIRONMENT: OnceLock<Environment> = OnceLock::new();

/// 同梱の ONNX Runtime を読み込む。
/// Windows には古い onnxruntime.dll が標準で入っているため、必ず場所を指定して読む。
pub fn init(native_dir: &Path) -> Result<()> {
    let path = std::path::absolute(native_dir.join(ORT_LIBRARY))?;
    if !path.exists() {
        bail!("実行部品が見つかりません: {}", path.display());
    }
    if ENVIRONMENT.get().is_none() {
        #[cfg(windows)]
        preload_directml(native_dir);
        let env = ort::init_from(&path)
            .map_err(|e| anyhow!("{} を読み込めません: {e}", path.display()))?
            .with_telemetry(false)
            .build()
            .map_err(|e| anyhow!("ONNX Runtime を準備できません: {e}"))?;
        let _ = ENVIRONMENT.set(env);
    }
    Ok(())
}

/// Windows 標準の古い DirectML.dll より先に、同梱の版を読んでおく。
/// 失敗しても CPU では動くので、ここでは止めない
#[cfg(windows)]
fn preload_directml(native_dir: &Path) {
    use windows::core::HSTRING;
    use windows::Win32::System::LibraryLoader::LoadLibraryW;
    if let Ok(path) = std::path::absolute(native_dir.join("DirectML.dll")) {
        let _ = unsafe { LoadLibraryW(&HSTRING::from(path.as_os_str())) };
    }
}

/// 画面に出す GPU の名前。先頭が DirectML の既定で使われる
#[cfg(windows)]
pub fn gpu_names() -> Vec<String> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };
    let mut names = Vec::new();
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return names;
        };
        let mut i = 0;
        while let Ok(adapter) = factory.EnumAdapters1(i) {
            i += 1;
            if let Ok(d) = adapter.GetDesc1() {
                // 0x1414:0x8c は「Microsoft Basic Render Driver」。GPU がないときの代役で、速くならない
                let stand_in = d.VendorId == 0x1414 && d.DeviceId == 0x8c;
                if d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0 && !stand_in {
                    let end = d.Description.iter().position(|&c| c == 0).unwrap_or(d.Description.len());
                    names.push(String::from_utf16_lossy(&d.Description[..end]));
                }
            }
        }
    }
    names
}
#[cfg(not(windows))]
pub fn gpu_names() -> Vec<String> {
    Vec::new()
}

pub fn cpu_cores() -> usize {
    // 論理コアの半分を実コアとみなす。推論は実コア数を超えると遅くなりやすい
    let logical = std::thread::available_parallelism().map_or(4, |n| n.get());
    if logical > 4 { logical / 2 } else { logical }
}

#[cfg(all(windows, feature = "software-gpu"))]
fn attach_gpu(mut b: SessionBuilder) -> std::result::Result<SessionBuilder, String> {
    crate::software_gpu::attach(&mut b).map_err(|e| format!("{e:#}"))?;
    Ok(b)
}
#[cfg(not(all(windows, feature = "software-gpu")))]
fn attach_gpu(b: SessionBuilder) -> std::result::Result<SessionBuilder, String> {
    b.with_execution_providers([ep::DirectML::default().with_device_id(0).build().error_on_failure()])
        .map_err(|e| e.to_string())
}

fn open_session(path: &Path, device: Device, threads: usize) -> Result<Session> {
    let env = ENVIRONMENT.get().context("ONNX Runtime が準備されていません")?;
    let build = || -> std::result::Result<Session, String> {
        let s = |e: &dyn std::fmt::Display| e.to_string();
        let mut b = Session::builder(env)
            .map_err(|e| s(&e))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| s(&e))?;
        b = match device {
            // DirectML は「メモリ配置の固定」と「並列実行」に対応していない
            Device::Gpu => b
                .with_memory_pattern(false)
                .map_err(|e| s(&e))?
                .with_parallel_execution(false)
                .map_err(|e| s(&e))
                .and_then(attach_gpu)?,
            Device::Cpu => b
                .with_intra_threads(threads)
                .map_err(|e| s(&e))?
                // 待ち時間に CPU を空回りさせない（ほかの工程と取り合わないため）
                .with_config_entry("session.intra_op.allow_spinning", "0")
                .map_err(|e| s(&e))?,
        };
        b.commit_from_file(path).map_err(|e| s(&e))
    };
    build().map_err(|e| anyhow!("{} を {} で開けません: {e}", path.display(), device.label()))
}

fn prepared_path(model: &Path) -> PathBuf {
    model.with_extension("prepared.onnx")
}

/// 計算式の整理など、PC の種類に左右されない下ごしらえを済ませたモデルを保存する。
/// 配布物を作るときに 1 回だけ行う
pub fn prepare_model(model: &Path) -> Result<PathBuf> {
    let out = prepared_path(model);
    let env = ENVIRONMENT.get().context("ONNX Runtime が準備されていません")?;
    let build = || -> std::result::Result<(), String> {
        Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level1)
            .map_err(|e| e.to_string())?
            .with_optimized_model_path(&out)
            .map_err(|e| e.to_string())?
            .commit_from_file(model)
            .map_err(|e| e.to_string())?;
        Ok(())
    };
    build().map_err(|e| anyhow!("{} の下ごしらえに失敗しました: {e}", model.display()))?;
    Ok(out)
}

/// 同じモデルを複数同時に動かすための入れ物。CPU で多くの行を並列に読むのに使う
pub struct SessionPool {
    free: Mutex<Vec<Session>>,
    returned: Condvar,
    size: usize,
    input: String,
}

impl SessionPool {
    /// 1 回の処理が重いモデル用（1 つを全コアで動かす）
    pub fn single(path: &Path, device: Device) -> Result<Self> {
        Self::open(path, device, 1, cpu_cores())
    }

    /// 1 回の処理が軽いモデル用（1 コアずつ使って並列に動かす）
    pub fn parallel(path: &Path, device: Device) -> Result<Self> {
        let size = if device == Device::Cpu { cpu_cores().clamp(1, 6) } else { 1 };
        Self::open(path, device, size, 1)
    }

    fn open(path: &Path, device: Device, size: usize, threads: usize) -> Result<Self> {
        // 下ごしらえ済みのモデルがあれば、そちらを使う（読み込みが数倍速い）
        let prepared = prepared_path(path);
        let path = if prepared.exists() { &prepared } else { path };
        let sessions = (0..size)
            .into_par_iter()
            .map(|_| open_session(path, device, threads))
            .collect::<Result<Vec<_>>>()?;
        let input = sessions[0].inputs()[0].name().to_string();
        Ok(Self { free: Mutex::new(sessions), returned: Condvar::new(), size, input })
    }

    pub fn size(&self) -> usize {
        self.size
    }

    pub fn run(&self, shape: [usize; 4], data: Vec<f32>) -> Result<(Vec<usize>, Vec<f32>)> {
        let mut session = {
            let mut free = self.free.lock().unwrap();
            loop {
                match free.pop() {
                    Some(s) => break s,
                    None => free = self.returned.wait(free).unwrap(),
                }
            }
        };
        let result = (|| {
            let tensor = Tensor::from_array((shape, data))?;
            let outputs = session.run(ort::inputs![self.input.as_str() => tensor])?;
            let (shape, values) = outputs[0].try_extract_tensor::<f32>()?;
            Ok::<_, ort::Error>((shape.iter().map(|&d| d as usize).collect(), values.to_vec()))
        })();
        // 失敗しても必ず返す。返さないと次の行が永久に待つ
        self.free.lock().unwrap().push(session);
        self.returned.notify_one();
        result.map_err(|e| anyhow!("推論に失敗しました: {e}"))
    }

    /// 2 回目以降の 1 回あたりの時間（1 回目は GPU の準備が入るので除く）
    pub fn measure(&self, shape: [usize; 4], times: u32) -> Result<f32> {
        let blank = vec![0.0f32; shape.iter().product()];
        self.run(shape, blank.clone())?;
        let t = Instant::now();
        for _ in 0..times {
            self.run(shape, blank.clone())?;
        }
        Ok(t.elapsed().as_secs_f32() * 1000.0 / times as f32)
    }
}
