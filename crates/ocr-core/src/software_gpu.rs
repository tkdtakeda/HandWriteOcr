//! 検証専用：GPU のない PC（CI）で DirectML を動かす。
//!
//! ONNX Runtime は通常の指定ではソフトウェア描画の装置（WARP）を拒むため、装置を自分で作って渡す。
//! 速さの参考にはならないが、「モデルが DirectML で正しく計算できるか」を確かめられる。
//! 配布版には含めない（Cargo の機能 `software-gpu` を付けたときだけ有効）。

use std::ffi::c_void;

use anyhow::{anyhow, Context, Result};
use ort::session::builder::SessionBuilder;
use ort::AsPointer;
use windows::core::{w, Interface, GUID, HRESULT, s};
use windows::Win32::AI::MachineLearning::DirectML::{IDMLDevice, DML_CREATE_DEVICE_FLAG_NONE};
use windows::Win32::Graphics::Direct3D::D3D_FEATURE_LEVEL_11_0;
use windows::Win32::Graphics::Direct3D12::{D3D12CreateDevice, ID3D12CommandQueue, ID3D12Device, D3D12_COMMAND_QUEUE_DESC};
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIAdapter, IDXGIFactory4};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};

type DmlCreateDevice = unsafe extern "system" fn(*mut c_void, i32, *const GUID, *mut *mut c_void) -> HRESULT;

pub fn attach(builder: &mut SessionBuilder) -> Result<()> {
    unsafe {
        let factory: IDXGIFactory4 = CreateDXGIFactory1()?;
        let adapter: IDXGIAdapter = factory.EnumWarpAdapter()?;
        let mut device: Option<ID3D12Device> = None;
        D3D12CreateDevice(&adapter, D3D_FEATURE_LEVEL_11_0, &mut device)?;
        let device = device.context("D3D12 の装置を作れません")?;
        let queue: ID3D12CommandQueue = device.CreateCommandQueue(&D3D12_COMMAND_QUEUE_DESC::default())?;

        // DirectML.dll は同梱の版を先に読み込んである（runtime::init）。直接リンクすると標準の古い版に結び付いてしまう
        let module = GetModuleHandleW(w!("DirectML.dll"))?;
        let create = GetProcAddress(module, s!("DMLCreateDevice")).context("DMLCreateDevice がありません")?;
        let create: DmlCreateDevice = std::mem::transmute(create);
        let mut raw = std::ptr::null_mut();
        create(device.as_raw(), DML_CREATE_DEVICE_FLAG_NONE.0, &IDMLDevice::IID, &mut raw).ok()?;
        let dml = IDMLDevice::from_raw(raw);

        let api = ort::ep::directml::api().context("DirectML に対応していない ONNX Runtime です")?;
        let status = (api.SessionOptionsAppendExecutionProvider_DML1)(builder.ptr_mut(), dml.as_raw(), queue.as_raw());
        if !status.0.is_null() {
            return Err(anyhow!("DirectML を接続できません"));
        }
        // 装置は ONNX Runtime が参照を持つので、ここで手放してよい
    }
    Ok(())
}
