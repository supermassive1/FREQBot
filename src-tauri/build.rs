fn main() {
    println!("cargo:rerun-if-env-changed=FREQ_YT_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=FREQ_YT_CLIENT_SECRET");
    tauri_build::build()
}
