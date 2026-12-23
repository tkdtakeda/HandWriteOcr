// 配布版では黒いコンソール画面を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod named;
mod state;

fn main() {
    tauri::Builder::default()
        .manage(state::AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::run_benchmark,
            commands::open_document,
            commands::close_document,
            commands::rotate_page,
            commands::page_image,
            commands::find_white,
            commands::recognize,
            commands::cancel,
            commands::save_file,
            commands::pick_folder,
            commands::save_copy,
        ])
        .run(tauri::generate_context!())
        .expect("画面を起動できませんでした");
}
