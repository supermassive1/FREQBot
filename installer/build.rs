fn main() {
    #[cfg(target_os = "windows")]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("../src-tauri/icons/icon.ico");
        res.set("ProductName", "FREQ Setup");
        res.set("FileDescription", "FREQ Desktop Music Player Installer");
        res.set("CompanyName", "FREQ Audio");
        res.set("LegalCopyright", "Copyright © 2026 FREQ Audio");
        let _ = res.compile();
    }
}
