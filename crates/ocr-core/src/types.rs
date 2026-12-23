//! 画面側と受け渡しするデータの形。

use serde::{Deserialize, Serialize};

/// ページ画像の画素を単位とする四角
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }
    pub fn right(&self) -> f32 {
        self.x + self.w
    }
    pub fn bottom(&self) -> f32 {
        self.y + self.h
    }
    pub fn area(&self) -> f32 {
        self.w.max(0.0) * self.h.max(0.0)
    }
    pub fn intersection(&self, o: &Rect) -> f32 {
        let w = self.right().min(o.right()) - self.x.max(o.x);
        let h = self.bottom().min(o.bottom()) - self.y.max(o.y);
        w.max(0.0) * h.max(0.0)
    }
    /// 画像の内側に収める。完全に外側なら None
    pub fn clamp_to(&self, width: u32, height: u32) -> Option<Rect> {
        let x = self.x.max(0.0).floor();
        let y = self.y.max(0.0).floor();
        let r = self.right().min(width as f32).ceil();
        let b = self.bottom().min(height as f32).ceil();
        (r - x >= 4.0 && b - y >= 4.0).then(|| Rect::new(x, y, r - x, b - y))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeviceChoice {
    Auto,
    Gpu,
    Cpu,
}

/// どの読み取り方を使うか
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineMode {
    /// 活字用と手書き用の両方で読み、比べる
    Compare,
    /// 活字用で読み、自信のない行だけ手書き用でも読む
    Fast,
    /// 活字用だけ
    Printed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Quality {
    Standard,
    High,
}

/// PDF の埋め込み文字の扱い
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EmbeddedMode {
    /// 優先する。ただし壊れた文字やスキャナーが付けた隠し文字は OCR で読み直す
    Auto,
    /// 必ず優先する
    Always,
    /// 使わない
    Never,
}

/// 文字の並ぶ向き
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    /// 見つかった文字の形から決める
    Auto,
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OcrOptions {
    pub device: DeviceChoice,
    pub engine: EngineMode,
    pub quality: Quality,
    pub embedded: EmbeddedMode,
    /// 文字さがしに使う画像の長辺（画素）
    pub detect_size: u32,
    /// 読む範囲。空ならページ全体
    pub regions: Vec<Rect>,
    pub direction: Direction,
}

impl Default for OcrOptions {
    fn default() -> Self {
        Self {
            device: DeviceChoice::Auto,
            engine: EngineMode::Compare,
            quality: Quality::Standard,
            embedded: EmbeddedMode::Auto,
            detect_size: 1280,
            regions: Vec::new(),
            direction: Direction::Auto,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextSource {
    Embedded,
    Printed,
    Handwriting,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CharResult {
    pub ch: char,
    pub conf: f32,
    /// 次に可能性の高い文字
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub alt: Vec<char>,
}

/// 1 つの読み取り方による結果
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Reading {
    pub chars: Vec<CharResult>,
}

impl Reading {
    pub fn text(&self) -> String {
        self.chars.iter().map(|c| c.ch).collect()
    }
    pub fn confidence(&self) -> f32 {
        if self.chars.is_empty() {
            return 0.0;
        }
        self.chars.iter().map(|c| c.conf).sum::<f32>() / self.chars.len() as f32
    }
    pub fn weakest(&self) -> f32 {
        self.chars.iter().map(|c| c.conf).fold(1.0, f32::min)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextLine {
    pub id: u32,
    pub text: String,
    pub confidence: f32,
    pub source: TextSource,
    pub rect: Rect,
    /// 左上から時計回りの 4 点。傾いた文字の枠を描くのに使う
    pub quad: [[f32; 2]; 4],
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub chars: Vec<CharResult>,
    /// もう一方の読み取り方の結果（違ったときだけ）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other: Option<OtherReading>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OtherReading {
    pub text: String,
    pub confidence: f32,
    pub source: TextSource,
}

/// 工程ごとの時間と、遅さの原因を推測するための手がかり
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub model_load_ms: f32,
    pub prepare_ms: f32,
    pub embedded_ms: f32,
    pub detect_ms: f32,
    pub printed_ms: f32,
    pub handwriting_ms: f32,
    pub total_ms: f32,
    pub page_width: u32,
    pub page_height: u32,
    /// 読んだ面積の割合（0〜1）
    pub area_ratio: f32,
    pub region_count: u32,
    pub line_count: u32,
    pub embedded_lines: u32,
    pub handwriting_lines: u32,
    pub detect_size: u32,
    /// 実際に使った装置
    pub device: String,
    /// GPU を選んだのに CPU で動いた、などの事情
    pub device_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageResult {
    pub lines: Vec<TextLine>,
    pub metrics: Metrics,
    /// 埋め込み文字を使わなかった理由など
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub stage: &'static str,
    pub done: u32,
    pub total: u32,
}
