//! 画像・PDF から文字を取り出す処理本体。画面（Tauri）には依存しない。
//!
//! - `imaging`   画像の読み込み・切り出し・白地さがし
//! - `pdf`       埋め込み文字の取り出しとページの画像化
//! - `runtime`   GPU / CPU の切り替え
//! - `detect`    文字のある場所を探す
//! - `recognize` 文字を読む（活字用・手書き用。trait を実装すれば増やせる）
//! - `pipeline`  上記をつなぎ、工程ごとの時間を測る

pub mod detect;
pub mod document;
pub mod imaging;
pub mod layout;
pub mod pdf;
pub mod pipeline;
pub mod recognize;
pub mod runtime;
#[cfg(all(windows, feature = "software-gpu"))]
mod software_gpu;
pub mod types;

pub use document::Document;
pub use pipeline::OcrEngine;
pub use types::*;
