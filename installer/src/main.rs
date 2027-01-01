#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(not(windows))]
fn main() {
    eprintln!("FREQ Setup is a Windows installer binary.");
}

#[cfg(windows)]
fn main() {
    win_installer::run();
}

#[cfg(windows)]
mod win_installer {
    use std::ffi::c_void;
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::thread;
    use std::time::Duration;

    const VERSION: &str = env!("CARGO_PKG_VERSION");
    const FREQ_EXE_BYTES: &[u8] = include_bytes!("../../src-tauri/target/release/freq.exe");
    const FREQ_ICO_BYTES: &[u8] = include_bytes!("../../src-tauri/icons/icon.ico");

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const WIN_W: i32 = 544;
    const WIN_H: i32 = 384;

    const WM_DESTROY: u32 = 0x0002;
    const WM_PAINT: u32 = 0x000F;
    const WM_ERASEBKGND: u32 = 0x0014;
    const WM_NCHITTEST: u32 = 0x0084;
    const WM_MOUSEMOVE: u32 = 0x0200;
    const WM_LBUTTONDOWN: u32 = 0x0201;
    const WM_LBUTTONUP: u32 = 0x0202;
    const WM_TIMER: u32 = 0x0113;
    const WM_APP_UPDATE: u32 = 0x8001;

    const HTCLIENT: isize = 1;
    const HTCAPTION: isize = 2;

    const WS_POPUP: u32 = 0x8000_0000;
    const WS_MINIMIZEBOX: u32 = 0x0002_0000;
    const WS_VISIBLE: u32 = 0x1000_0000;
    const WS_EX_APPWINDOW: u32 = 0x0004_0000;
    const SW_SHOW: i32 = 5;
    const SW_MINIMIZE: i32 = 6;
    const SM_CXSCREEN: i32 = 0;
    const SM_CYSCREEN: i32 = 1;
    const TRANSPARENT: i32 = 1;
    const DT_LEFT: u32 = 0x0000_0000;
    const DT_CENTER: u32 = 0x0000_0001;
    const DT_VCENTER: u32 = 0x0000_0004;
    const DT_SINGLELINE: u32 = 0x0000_0020;
    const DT_END_ELLIPSIS: u32 = 0x0000_8000;
    const PS_SOLID: i32 = 0;
    const SRCCOPY: u32 = 0x00CC_0020;
    const CLEARTYPE_QUALITY: u32 = 5;
    const FW_NORMAL: i32 = 400;
    const FW_SEMIBOLD: i32 = 600;
    const FW_BOLD: i32 = 700;
    const FW_EXTRABOLD: i32 = 800;

    const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_ROUND: u32 = 2;

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    impl Rect {
        fn contains(&self, x: i32, y: i32) -> bool {
            x >= self.left && x < self.right && y >= self.top && y < self.bottom
        }
    }

    #[repr(C)]
    struct Msg {
        hwnd: *mut c_void,
        message: u32,
        wparam: usize,
        lparam: isize,
        time: u32,
        pt: Point,
    }

    #[repr(C)]
    struct PaintStruct {
        hdc: *mut c_void,
        f_erase: i32,
        rc_paint: Rect,
        f_restore: i32,
        f_inc_update: i32,
        rgb_reserved: [u8; 32],
    }

    #[repr(C)]
    struct WndClassExW {
        cb_size: u32,
        style: u32,
        lpfn_wnd_proc: extern "system" fn(*mut c_void, u32, usize, isize) -> isize,
        cb_cls_extra: i32,
        cb_wnd_extra: i32,
        h_instance: *mut c_void,
        h_icon: *mut c_void,
        h_cursor: *mut c_void,
        hbr_background: *mut c_void,
        lpsz_menu_name: *const u16,
        lpsz_class_name: *const u16,
        h_icon_sm: *mut c_void,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
    }

    #[link(name = "user32")]
    extern "system" {
        fn RegisterClassExW(lpwcx: *const WndClassExW) -> u16;
        fn CreateWindowExW(
            dw_ex_style: u32,
            lp_class_name: *const u16,
            lp_window_name: *const u16,
            dw_style: u32,
            x: i32,
            y: i32,
            n_width: i32,
            n_height: i32,
            hwnd_parent: *mut c_void,
            h_menu: *mut c_void,
            h_instance: *mut c_void,
            lp_param: *mut c_void,
        ) -> *mut c_void;
        fn DefWindowProcW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
        fn ShowWindow(hwnd: *mut c_void, n_cmd_show: i32) -> i32;
        fn UpdateWindow(hwnd: *mut c_void) -> i32;
        fn GetMessageW(lp_msg: *mut Msg, hwnd: *mut c_void, min: u32, max: u32) -> i32;
        fn TranslateMessage(lp_msg: *const Msg) -> i32;
        fn DispatchMessageW(lp_msg: *const Msg) -> isize;
        fn PostQuitMessage(exit_code: i32);
        fn PostMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
        fn InvalidateRect(hwnd: *mut c_void, lp_rect: *const Rect, b_erase: i32) -> i32;
        fn BeginPaint(hwnd: *mut c_void, lp_paint: *mut PaintStruct) -> *mut c_void;
        fn EndPaint(hwnd: *mut c_void, lp_paint: *const PaintStruct) -> i32;
        fn FillRect(hdc: *mut c_void, lprc: *const Rect, hbr: *mut c_void) -> i32;
        fn DrawTextW(hdc: *mut c_void, lpch_text: *const u16, cch: i32, lprc: *mut Rect, format: u32) -> i32;
        fn GetSystemMetrics(n_index: i32) -> i32;
        fn ScreenToClient(hwnd: *mut c_void, lp_point: *mut Point) -> i32;
        fn LoadCursorW(h_instance: *mut c_void, lp_cursor_name: *const u16) -> *mut c_void;
        fn LoadIconW(h_instance: *mut c_void, lp_icon_name: *const u16) -> *mut c_void;
        fn SetTimer(hwnd: *mut c_void, id: usize, elapse: u32, func: *const c_void) -> usize;
        fn KillTimer(hwnd: *mut c_void, id: usize) -> i32;
        fn DestroyWindow(hwnd: *mut c_void) -> i32;
        fn SetProcessDPIAware() -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(hdc: *mut c_void) -> *mut c_void;
        fn CreateCompatibleBitmap(hdc: *mut c_void, cx: i32, cy: i32) -> *mut c_void;
        fn SelectObject(hdc: *mut c_void, h: *mut c_void) -> *mut c_void;
        fn DeleteObject(ho: *mut c_void) -> i32;
        fn DeleteDC(hdc: *mut c_void) -> i32;
        fn BitBlt(
            hdc: *mut c_void,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            hdc_src: *mut c_void,
            x1: i32,
            y1: i32,
            rop: u32,
        ) -> i32;
        fn CreateSolidBrush(color: u32) -> *mut c_void;
        fn CreatePen(i_style: i32, c_width: i32, color: u32) -> *mut c_void;
        fn RoundRect(
            hdc: *mut c_void,
            left: i32,
            top: i32,
            right: i32,
            bottom: i32,
            width: i32,
            height: i32,
        ) -> i32;
        fn SetBkMode(hdc: *mut c_void, mode: i32) -> i32;
        fn SetTextColor(hdc: *mut c_void, color: u32) -> u32;
        fn CreateFontW(
            c_height: i32,
            c_width: i32,
            c_escapement: i32,
            c_orientation: i32,
            c_weight: i32,
            b_italic: u32,
            b_underline: u32,
            b_strikeout: u32,
            i_charset: u32,
            i_out_precision: u32,
            i_clip_precision: u32,
            i_quality: u32,
            i_pitch_and_family: u32,
            psz_face_name: *const u16,
        ) -> *mut c_void;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *const c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    fn rgb(r: u8, g: u8, b: u8) -> u32 {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct InstallState {
        status: String,
        installed_exe: Option<PathBuf>,
        failed: bool,
    }

    static PROGRESS_PCT: AtomicU32 = AtomicU32::new(0);
    static COMPLETED: AtomicBool = AtomicBool::new(false);
    static CANCELLED: AtomicBool = AtomicBool::new(false);
    static HOVER_PART: AtomicU32 = AtomicU32::new(0); // 1=min, 2=close, 3=action_btn, 4..6=experience cards
    static EXPERIENCE_CHOICE: AtomicU32 = AtomicU32::new(1); // 0=Beginner, 1=Average, 2=Power
    static ANIM_TICK: AtomicU32 = AtomicU32::new(0);
    static STATE: OnceLock<Mutex<InstallState>> = OnceLock::new();

    fn rect_min() -> Rect { Rect { left: WIN_W - 84, top: 0, right: WIN_W - 42, bottom: 38 } }
    fn rect_close() -> Rect { Rect { left: WIN_W - 42, top: 0, right: WIN_W, bottom: 38 } }
    fn rect_action() -> Rect { Rect { left: WIN_W - 184, top: 324, right: WIN_W - 22, bottom: 360 } }
    fn rect_exp(idx: u32) -> Rect {
        let w = 160;
        let gap = 8;
        let left = 24 + (idx as i32) * (w + gap);
        Rect { left, top: 160, right: left + w, bottom: 210 }
    }

    fn experience_code(idx: u32) -> &'static str {
        match idx {
            0 => "Beginner",
            2 => "Power",
            _ => "Average",
        }
    }

    fn experience_label(idx: u32) -> &'static str {
        match idx {
            0 => "Beginner",
            2 => "Advanced Power User",
            _ => "Average User",
        }
    }

    fn write_experience_seed() {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let data_dir = PathBuf::from(appdata).join("FREQ").join("FREQ").join("data");
            if fs::create_dir_all(&data_dir).is_ok() {
                let code = experience_code(EXPERIENCE_CHOICE.load(Ordering::Relaxed));
                let _ = fs::write(data_dir.join("install-experience.txt"), code);
            }
        }
    }

    fn set_status(hwnd_raw: usize, pct: u32, msg: &str) {
        PROGRESS_PCT.store(pct.min(100), Ordering::SeqCst);
        if let Some(m) = STATE.get() {
            if let Ok(mut g) = m.lock() {
                g.status = msg.to_string();
            }
        }
        unsafe {
            PostMessageW(hwnd_raw as *mut c_void, WM_APP_UPDATE, 0, 0);
        }
    }

    fn install_dir() -> PathBuf {
        let local = std::env::var("LOCALAPPDATA")
            .unwrap_or_else(|_| std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\".to_string()));
        PathBuf::from(local).join("Programs").join("FREQ")
    }

    fn system32_exe(rel_path: &str) -> PathBuf {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        PathBuf::from(root).join("System32").join(rel_path)
    }

    fn run_hidden(program: &Path, args: &[&str]) {
        let _ = Command::new(program)
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }

    fn create_shortcut(lnk_path: &Path, target: &Path, icon: &Path) {
        let lnk_s = lnk_path.to_string_lossy();
        let target_s = target.to_string_lossy();
        let work_s = target.parent().unwrap_or_else(|| Path::new("")).to_string_lossy();
        let icon_s = icon.to_string_lossy();
        if [lnk_s.as_ref(), target_s.as_ref(), work_s.as_ref(), icon_s.as_ref()]
            .iter()
            .any(|s| s.chars().any(|c| matches!(c, '\r' | '\n' | '\0')))
        {
            return;
        }
        let ps = format!(
            "$ws = New-Object -ComObject WScript.Shell; \
             $s = $ws.CreateShortcut('{}'); \
             $s.TargetPath = '{}'; \
             $s.WorkingDirectory = '{}'; \
             $s.IconLocation = '{},0'; \
             $s.Description = 'FREQ Launcher & Desktop Music Player'; \
             $s.Save()",
            lnk_s.replace('\'', "''"),
            target_s.replace('\'', "''"),
            work_s.replace('\'', "''"),
            icon_s.replace('\'', "''"),
        );
        let ps_exe = system32_exe(r"WindowsPowerShell\v1.0\powershell.exe");
        run_hidden(&ps_exe, &["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps]);
    }

    fn stop_other_freq_processes() {
        let my_pid = std::process::id();
        let pid_filter = format!("PID ne {my_pid}");
        let taskkill = system32_exe("taskkill.exe");
        run_hidden(&taskkill, &["/F", "/FI", &pid_filter, "/IM", "freq.exe"]);
    }

    fn perform_uninstall() {
        stop_other_freq_processes();
        thread::sleep(Duration::from_millis(250));
        let dir = install_dir();
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let _ = fs::remove_file(PathBuf::from(&profile).join("Desktop").join("FREQ.lnk"));
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            let sm = PathBuf::from(appdata).join("Microsoft").join("Windows").join("Start Menu").join("Programs").join("FREQ");
            let _ = fs::remove_dir_all(sm);
        }
        let reg_exe = system32_exe("reg.exe");
        run_hidden(
            &reg_exe,
            &["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\FREQ", "/f"],
        );
        let _ = fs::remove_file(dir.join("freq.exe"));
        let _ = fs::remove_file(dir.join("freq.exe.bak"));
        let _ = fs::remove_file(dir.join("freq-update.exe"));
        let _ = fs::remove_file(dir.join("icon.ico"));
        let _ = fs::remove_dir_all(&dir);
    }

    fn perform_install(hwnd_raw: usize) {
        set_status(hwnd_raw, 6, "Warming up the vacuum tubes...");
        thread::sleep(Duration::from_millis(750));
        if CANCELLED.load(Ordering::SeqCst) { return; }

        set_status(hwnd_raw, 16, "Untangling backstage XLR cables...");
        // Close any OTHER running FREQ process so upgrade overwrites cleanly (never self-kills)
        stop_other_freq_processes();
        thread::sleep(Duration::from_millis(700));

        let dir = install_dir();
        if let Err(e) = fs::create_dir_all(&dir) {
            if let Some(m) = STATE.get() {
                if let Ok(mut g) = m.lock() {
                    g.failed = true;
                    g.status = format!("Install folder error: {e}");
                }
            }
            unsafe { PostMessageW(hwnd_raw as *mut c_void, WM_APP_UPDATE, 0, 0); }
            return;
        }

        // Clean up any leftover temp files from previous interrupted updates
        let _ = fs::remove_file(dir.join("freq-update.exe"));
        let _ = fs::remove_file(dir.join("freq.exe.bak"));

        set_status(hwnd_raw, 30, "Adjusting EQ levels & sweetening the low end...");
        let exe_path = dir.join("freq.exe");
        let ico_path = dir.join("icon.ico");
        let uninst_path = dir.join("FREQ-Uninstall.exe");

        // Write freq.exe with brief retry loop in case OS is still releasing file handles
        let mut write_err = None;
        for attempt in 0..8 {
            match fs::write(&exe_path, FREQ_EXE_BYTES) {
                Ok(()) => {
                    write_err = None;
                    break;
                }
                Err(e) => {
                    write_err = Some(e);
                    if attempt < 7 {
                        stop_other_freq_processes();
                        thread::sleep(Duration::from_millis(350));
                    }
                }
            }
        }
        if let Some(e) = write_err {
            if let Some(m) = STATE.get() {
                if let Ok(mut g) = m.lock() {
                    g.failed = true;
                    g.status = format!("Could not write freq.exe: {e}");
                }
            }
            unsafe { PostMessageW(hwnd_raw as *mut c_void, WM_APP_UPDATE, 0, 0); }
            return;
        }
        thread::sleep(Duration::from_millis(650));
        if CANCELLED.load(Ordering::SeqCst) { return; }

        set_status(hwnd_raw, 48, "Harmonizing secondary vocal tracks...");
        let _ = fs::write(&ico_path, FREQ_ICO_BYTES);
        if let Ok(self_exe) = std::env::current_exe() {
            let _ = fs::copy(self_exe, &uninst_path);
        }
        thread::sleep(Duration::from_millis(750));
        if CANCELLED.load(Ordering::SeqCst) { return; }

        set_status(hwnd_raw, 66, "Soundchecking the subwoofers (sorry, neighbors)...");
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let desktop_lnk = PathBuf::from(profile).join("Desktop").join("FREQ.lnk");
            create_shortcut(&desktop_lnk, &exe_path, &ico_path);
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            let sm_dir = PathBuf::from(appdata).join("Microsoft").join("Windows").join("Start Menu").join("Programs").join("FREQ");
            let _ = fs::create_dir_all(&sm_dir);
            create_shortcut(&sm_dir.join("FREQ.lnk"), &exe_path, &ico_path);
        }
        thread::sleep(Duration::from_millis(700));
        if CANCELLED.load(Ordering::SeqCst) { return; }

        set_status(hwnd_raw, 84, "Aligning vinyl grooves & dusting the needle...");
        let reg_key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\FREQ";
        let uninst_cmd = format!("\"{}\" --uninstall", uninst_path.to_string_lossy());
        let ico_str = ico_path.to_string_lossy().to_string();
        let dir_str = dir.to_string_lossy().to_string();
        let reg_exe = system32_exe("reg.exe");
        run_hidden(&reg_exe, &["add", reg_key, "/v", "DisplayName", "/d", "FREQ", "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "DisplayVersion", "/d", VERSION, "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "Publisher", "/d", "FREQ Audio", "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "DisplayIcon", "/d", &ico_str, "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "InstallLocation", "/d", &dir_str, "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "UninstallString", "/d", &uninst_cmd, "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "NoModify", "/t", "REG_DWORD", "/d", "1", "/f"]);
        run_hidden(&reg_exe, &["add", reg_key, "/v", "NoRepair", "/t", "REG_DWORD", "/d", "1", "/f"]);
        thread::sleep(Duration::from_millis(700));
        if CANCELLED.load(Ordering::SeqCst) { return; }

        set_status(hwnd_raw, 94, "Giving the final mix one last approving nod...");
        thread::sleep(Duration::from_millis(650));

        if let Some(m) = STATE.get() {
            if let Ok(mut g) = m.lock() {
                g.installed_exe = Some(exe_path);
            }
        }
        write_experience_seed();
        COMPLETED.store(true, Ordering::SeqCst);
        set_status(hwnd_raw, 100, "Soundcheck complete! Ready to open FREQ Launcher.");
    }

    fn launch_freq() {
        write_experience_seed();
        if let Some(m) = STATE.get() {
            if let Ok(g) = m.lock() {
                if let Some(ref exe) = g.installed_exe {
                    let _ = Command::new(exe).spawn();
                }
            }
        }
    }

    unsafe fn make_font(height: i32, weight: i32, face: &str) -> *mut c_void {
        let f = wide(face);
        CreateFontW(
            height, 0, 0, 0, weight, 0, 0, 0, 1, 0, 0, CLEARTYPE_QUALITY, 0, f.as_ptr(),
        )
    }

    unsafe fn draw_f_mark(hdc: *mut c_void, left: i32, top: i32, size: i32, radius: i32) {
        let br_blk = CreateSolidBrush(rgb(0, 0, 0));
        let pen_edge = CreatePen(PS_SOLID, 1, rgb(44, 44, 44));
        let old_b = SelectObject(hdc, br_blk);
        let old_p = SelectObject(hdc, pen_edge);
        RoundRect(hdc, left, top, left + size, top + size, radius, radius);
        SelectObject(hdc, old_b);
        SelectObject(hdc, old_p);
        DeleteObject(br_blk);
        DeleteObject(pen_edge);

        let f_font = make_font(-((size * 72) / 100), FW_BOLD, "Open Sans");
        let old_f = SelectObject(hdc, f_font);
        SetTextColor(hdc, rgb(255, 255, 255));
        let mut r = Rect { left, top: top - (size / 28), right: left + size, bottom: top + size };
        let txt = wide("F");
        DrawTextW(hdc, txt.as_ptr(), -1, &mut r, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        SelectObject(hdc, old_f);
        DeleteObject(f_font);
    }

    unsafe fn paint_window(hwnd: *mut c_void) {
        let mut ps = std::mem::zeroed::<PaintStruct>();
        let hdc = BeginPaint(hwnd, &mut ps);

        let mem_dc = CreateCompatibleDC(hdc);
        let bmp = CreateCompatibleBitmap(hdc, WIN_W, WIN_H);
        let old_bmp = SelectObject(mem_dc, bmp);
        SetBkMode(mem_dc, TRANSPARENT);

        // Main dark Fluent surface (#202020)
        let br_main = CreateSolidBrush(rgb(32, 32, 32));
        let rc_all = Rect { left: 0, top: 0, right: WIN_W, bottom: WIN_H };
        FillRect(mem_dc, &rc_all, br_main);
        DeleteObject(br_main);

        // Footer strip (#191919)
        let br_foot = CreateSolidBrush(rgb(25, 25, 25));
        let rc_foot = Rect { left: 0, top: 302, right: WIN_W, bottom: WIN_H };
        FillRect(mem_dc, &rc_foot, br_foot);
        DeleteObject(br_foot);

        // Subtle divider line above footer
        let br_div = CreateSolidBrush(rgb(46, 46, 46));
        let rc_div = Rect { left: 1, top: 302, right: WIN_W - 1, bottom: 303 };
        FillRect(mem_dc, &rc_div, br_div);
        DeleteObject(br_div);

        // Outer hairline border
        let pen_border = CreatePen(PS_SOLID, 1, rgb(56, 56, 56));
        let br_null = CreateSolidBrush(rgb(32, 32, 32));
        let _ = br_null;
        let rc_top = Rect { left: 0, top: 0, right: WIN_W, bottom: 1 };
        let rc_bot = Rect { left: 0, top: WIN_H - 1, right: WIN_W, bottom: WIN_H };
        let rc_l = Rect { left: 0, top: 0, right: 1, bottom: WIN_H };
        let rc_r = Rect { left: WIN_W - 1, top: 0, right: WIN_W, bottom: WIN_H };
        let br_b = CreateSolidBrush(rgb(58, 58, 58));
        FillRect(mem_dc, &rc_top, br_b);
        FillRect(mem_dc, &rc_bot, br_b);
        FillRect(mem_dc, &rc_l, br_b);
        FillRect(mem_dc, &rc_r, br_b);
        DeleteObject(br_b);
        DeleteObject(pen_border);
        DeleteObject(br_null);

        // Top bar mini F icon + "FREQ Setup"
        draw_f_mark(mem_dc, 16, 10, 20, 6);
        let f_titlebar = make_font(-13, FW_NORMAL, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_titlebar);
        SetTextColor(mem_dc, rgb(235, 235, 235));
        let mut r_tb = Rect { left: 46, top: 8, right: 260, bottom: 32 };
        let s_tb = wide("FREQ Setup");
        DrawTextW(mem_dc, s_tb.as_ptr(), -1, &mut r_tb, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_titlebar);

        // Window chrome buttons (minimize & close)
        let hov = HOVER_PART.load(Ordering::Relaxed);
        let rmin = rect_min();
        if hov == 1 {
            let br_h = CreateSolidBrush(rgb(52, 52, 52));
            FillRect(mem_dc, &rmin, br_h);
            DeleteObject(br_h);
        }
        let rcls = rect_close();
        if hov == 2 {
            let br_c = CreateSolidBrush(rgb(196, 43, 28));
            FillRect(mem_dc, &rcls, br_c);
            DeleteObject(br_c);
        }
        let f_chr = make_font(-14, FW_NORMAL, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_chr);
        SetTextColor(mem_dc, rgb(228, 228, 228));
        let mut rm = rmin;
        let s_min = wide("─");
        DrawTextW(mem_dc, s_min.as_ptr(), -1, &mut rm, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        let mut rc = rcls;
        let s_cls = wide("✕");
        DrawTextW(mem_dc, s_cls.as_ptr(), -1, &mut rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_chr);

        // Main Card Body: Large rounded-square pure black Open Sans 'F' icon
        draw_f_mark(mem_dc, 24, 56, 74, 18);

        // App Title & Publisher (matching Spotify / Store card hierarchy)
        let f_h1 = make_font(-22, FW_BOLD, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_h1);
        SetTextColor(mem_dc, rgb(250, 250, 250));
        let mut r_h1 = Rect { left: 116, top: 58, right: WIN_W - 24, bottom: 92 };
        let s_h1 = wide("FREQ - Music and Lyrics");
        DrawTextW(mem_dc, s_h1.as_ptr(), -1, &mut r_h1, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_h1);

        let f_pub = make_font(-14, FW_NORMAL, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_pub);
        SetTextColor(mem_dc, rgb(186, 186, 186));
        let mut r_pub = Rect { left: 116, top: 92, right: WIN_W - 24, bottom: 118 };
        let s_pub = wide("FREQ Audio");
        DrawTextW(mem_dc, s_pub.as_ptr(), -1, &mut r_pub, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_pub);

        // Experience Preference Selector (Beginner / Average User / Advanced Power User)
        let exp_sel = EXPERIENCE_CHOICE.load(Ordering::Relaxed);
        let f_exp_hdr = make_font(-12, FW_SEMIBOLD, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_exp_hdr);
        SetTextColor(mem_dc, rgb(230, 230, 230));
        let mut r_eh = Rect { left: 24, top: 138, right: 260, bottom: 156 };
        let s_eh = wide("Choose your experience");
        DrawTextW(mem_dc, s_eh.as_ptr(), -1, &mut r_eh, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_exp_hdr);

        let f_exp_sub = make_font(-11, FW_NORMAL, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_exp_sub);
        SetTextColor(mem_dc, rgb(156, 156, 156));
        let mut r_es = Rect { left: 260, top: 138, right: WIN_W - 24, bottom: 156 };
        let s_es = wide("Change anytime in Launcher or Settings");
        DrawTextW(mem_dc, s_es.as_ptr(), -1, &mut r_es, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_exp_sub);

        let exp_cards: [(&str, &str); 3] = [
            ("Beginner", "Light & guided"),
            ("Average User", "Clean & familiar"),
            ("Advanced Power User", "Shortcuts & pro tips"),
        ];
        for (i, (title, sub)) in exp_cards.iter().enumerate() {
            let idx = i as u32;
            let rc = rect_exp(idx);
            let is_sel = exp_sel == idx;
            let is_hov = hov == (4 + idx);
            let bg = if is_sel {
                rgb(42, 51, 45)
            } else if is_hov {
                rgb(44, 44, 44)
            } else {
                rgb(38, 38, 38)
            };
            let bd = if is_sel {
                rgb(74, 222, 128)
            } else if is_hov {
                rgb(76, 76, 76)
            } else {
                rgb(54, 54, 54)
            };
            let br_c = CreateSolidBrush(bg);
            let pen_c = CreatePen(PS_SOLID, 1, bd);
            let ob = SelectObject(mem_dc, br_c);
            let op = SelectObject(mem_dc, pen_c);
            RoundRect(mem_dc, rc.left, rc.top, rc.right, rc.bottom, 8, 8);
            SelectObject(mem_dc, ob);
            SelectObject(mem_dc, op);
            DeleteObject(br_c);
            DeleteObject(pen_c);

            let f_ct = make_font(-12, FW_SEMIBOLD, "Segoe UI");
            let of = SelectObject(mem_dc, f_ct);
            SetTextColor(mem_dc, rgb(250, 250, 250));
            let mut rt = Rect { left: rc.left + 10, top: rc.top + 8, right: rc.right - 8, bottom: rc.top + 26 };
            let st = wide(title);
            DrawTextW(mem_dc, st.as_ptr(), -1, &mut rt, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
            SelectObject(mem_dc, of);
            DeleteObject(f_ct);

            let f_cs = make_font(-11, FW_NORMAL, "Segoe UI");
            let of = SelectObject(mem_dc, f_cs);
            SetTextColor(mem_dc, if is_sel { rgb(134, 239, 172) } else { rgb(156, 156, 156) });
            let mut rs = Rect { left: rc.left + 10, top: rc.top + 26, right: rc.right - 8, bottom: rc.bottom - 6 };
            let ss = wide(sub);
            DrawTextW(mem_dc, ss.as_ptr(), -1, &mut rs, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
            SelectObject(mem_dc, of);
            DeleteObject(f_cs);
        }

        let detail_txt = match exp_sel {
            0 => "Fewer inputs, streamlined settings, and helpful tips across the app.",
            2 => "Full controls plus reminders for deeper shortcuts, sync, and sharing tools.",
            _ => "Standard streaming layout without tip banners — jump straight in.",
        };
        let f_det = make_font(-11, FW_NORMAL, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_det);
        SetTextColor(mem_dc, rgb(172, 172, 172));
        let mut r_det = Rect { left: 24, top: 215, right: WIN_W - 24, bottom: 233 };
        let s_det = wide(detail_txt);
        DrawTextW(mem_dc, s_det.as_ptr(), -1, &mut r_det, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_det);

        // Status label directly above progress bar
        let (status_str, failed) = STATE
            .get()
            .and_then(|m| m.lock().ok())
            .map(|g| (g.status.clone(), g.failed))
            .unwrap_or_else(|| ("Starting installation...".to_string(), false));

        let f_st = make_font(-14, FW_SEMIBOLD, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_st);
        SetTextColor(mem_dc, if failed { rgb(248, 113, 113) } else { rgb(244, 244, 244) });
        let mut r_st = Rect { left: 24, top: 246, right: WIN_W - 24, bottom: 268 };
        let s_st = wide(&status_str);
        DrawTextW(mem_dc, s_st.as_ptr(), -1, &mut r_st, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_st);

        // Slim Windows 11 progress bar track + dark-blue -> light-blue -> light-green gradient fill
        let bar_l = 24;
        let bar_r = WIN_W - 24;
        let bar_w = bar_r - bar_l;
        let br_track = CreateSolidBrush(rgb(79, 79, 79));
        let rc_track = Rect { left: bar_l, top: 274, right: bar_r, bottom: 277 };
        FillRect(mem_dc, &rc_track, br_track);
        DeleteObject(br_track);

        let pct = PROGRESS_PCT.load(Ordering::Relaxed) as i32;
        if failed && pct > 0 {
            let fill_w = ((bar_w * pct) / 100).max(24).min(bar_w);
            let br_err = CreateSolidBrush(rgb(239, 68, 68));
            let rc_err = Rect { left: bar_l, top: 273, right: bar_l + fill_w, bottom: 278 };
            FillRect(mem_dc, &rc_err, br_err);
            DeleteObject(br_err);
        } else if pct > 0 {
            let x_end = if pct >= 100 {
                bar_r
            } else {
                let fill_w = ((bar_w * pct) / 100).max(32);
                let shimmer = ((ANIM_TICK.load(Ordering::Relaxed) as i32 * 6) % (bar_w.max(1))) / 8;
                (bar_l + fill_w + shimmer.min(14)).min(bar_r)
            };
            let step = 4;
            let mut x = bar_l;
            while x < x_end {
                let nx = (x + step).min(x_end);
                let t = ((x - bar_l) as f32 / (bar_w.max(1) as f32)).clamp(0.0, 1.0);
                let (r, g, b) = if t < 0.22 {
                    let u = t / 0.22;
                    (
                        (30.0 + (37.0 - 30.0) * u) as u8,
                        (64.0 + (99.0 - 64.0) * u) as u8,
                        (175.0 + (235.0 - 175.0) * u) as u8,
                    )
                } else if t < 0.42 {
                    let u = (t - 0.22) / 0.20;
                    (
                        (37.0 + (56.0 - 37.0) * u) as u8,
                        (99.0 + (189.0 - 99.0) * u) as u8,
                        (235.0 + (248.0 - 235.0) * u) as u8,
                    )
                } else if t < 0.65 {
                    let u = (t - 0.42) / 0.23;
                    (
                        (56.0 + (34.0 - 56.0) * u) as u8,
                        (189.0 + (197.0 - 189.0) * u) as u8,
                        (248.0 + (94.0 - 248.0) * u) as u8,
                    )
                } else {
                    let u = (t - 0.65) / 0.35;
                    (
                        (34.0 + (46.0 - 34.0) * u) as u8,
                        (197.0 + (230.0 - 197.0) * u) as u8,
                        (94.0 + (107.0 - 94.0) * u) as u8,
                    )
                };
                let br_seg = CreateSolidBrush(rgb(r, g, b));
                let rc_seg = Rect { left: x, top: 273, right: nx, bottom: 278 };
                FillRect(mem_dc, &rc_seg, br_seg);
                DeleteObject(br_seg);
                x = nx;
            }
        }

        // Footer Left: Clean square F badge + version & privacy metadata
        draw_f_mark(mem_dc, 24, 320, 42, 10);

        let f_meta_h = make_font(-13, FW_BOLD, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_meta_h);
        SetTextColor(mem_dc, rgb(242, 242, 242));
        let mut r_mh = Rect { left: 78, top: 318, right: 336, bottom: 336 };
        let s_mh = wide(&format!("FREQ v{VERSION}"));
        DrawTextW(mem_dc, s_mh.as_ptr(), -1, &mut r_mh, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_meta_h);

        let f_meta_s = make_font(-11, FW_NORMAL, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_meta_s);
        SetTextColor(mem_dc, rgb(172, 172, 172));
        let mut r_ms1 = Rect { left: 78, top: 336, right: 336, bottom: 351 };
        let s_ms1 = wide("Native Desktop Music Player");
        DrawTextW(mem_dc, s_ms1.as_ptr(), -1, &mut r_ms1, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        let mut r_ms2 = Rect { left: 78, top: 351, right: 336, bottom: 366 };
        let s_ms2 = wide(&format!("Privacy-First • Free • {}", experience_label(exp_sel)));
        DrawTextW(mem_dc, s_ms2.as_ptr(), -1, &mut r_ms2, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_meta_s);

        // Footer Right: Rounded Cancel / Launch FREQ button
        let ract = rect_action();
        let done = COMPLETED.load(Ordering::Relaxed);
        let btn_bg = if done {
            if hov == 3 { rgb(72, 176, 255) } else { rgb(53, 161, 255) }
        } else if hov == 3 {
            rgb(56, 56, 56)
        } else {
            rgb(44, 44, 44)
        };
        let btn_border = if done { rgb(96, 190, 255) } else { rgb(74, 74, 74) };
        let br_btn = CreateSolidBrush(btn_bg);
        let pen_btn = CreatePen(PS_SOLID, 1, btn_border);
        let old_b = SelectObject(mem_dc, br_btn);
        let old_p = SelectObject(mem_dc, pen_btn);
        RoundRect(mem_dc, ract.left, ract.top, ract.right, ract.bottom, 8, 8);
        SelectObject(mem_dc, old_b);
        SelectObject(mem_dc, old_p);
        DeleteObject(br_btn);
        DeleteObject(pen_btn);

        let f_btn = make_font(-14, if done { FW_SEMIBOLD } else { FW_NORMAL }, "Segoe UI");
        let old_f = SelectObject(mem_dc, f_btn);
        SetTextColor(mem_dc, if done { rgb(12, 14, 18) } else { rgb(242, 242, 242) });
        let mut rb = ract;
        let s_btn = wide(if done { "Launch FREQ" } else if failed { "Close" } else { "Cancel" });
        DrawTextW(mem_dc, s_btn.as_ptr(), -1, &mut rb, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        SelectObject(mem_dc, old_f);
        DeleteObject(f_btn);

        BitBlt(hdc, 0, 0, WIN_W, WIN_H, mem_dc, 0, 0, SRCCOPY);
        SelectObject(mem_dc, old_bmp);
        DeleteObject(bmp);
        DeleteDC(mem_dc);
        EndPaint(hwnd, &ps);
    }

    extern "system" fn wnd_proc(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize {
        unsafe {
            match msg {
                WM_ERASEBKGND => 1,
                WM_PAINT => {
                    paint_window(hwnd);
                    0
                }
                WM_APP_UPDATE => {
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                    0
                }
                WM_TIMER => {
                    ANIM_TICK.fetch_add(1, Ordering::Relaxed);
                    if !COMPLETED.load(Ordering::Relaxed) {
                        InvalidateRect(hwnd, std::ptr::null(), 0);
                    }
                    0
                }
                WM_NCHITTEST => {
                    let sx = (lparam & 0xFFFF) as i16 as i32;
                    let sy = ((lparam >> 16) & 0xFFFF) as i16 as i32;
                    let mut pt = Point { x: sx, y: sy };
                    ScreenToClient(hwnd, &mut pt);
                    if pt.y < 38 && !rect_min().contains(pt.x, pt.y) && !rect_close().contains(pt.x, pt.y) {
                        return HTCAPTION;
                    }
                    HTCLIENT
                }
                WM_MOUSEMOVE => {
                    let x = (lparam & 0xFFFF) as i16 as i32;
                    let y = ((lparam >> 16) & 0xFFFF) as i16 as i32;
                    let next = if rect_min().contains(x, y) {
                        1
                    } else if rect_close().contains(x, y) {
                        2
                    } else if rect_action().contains(x, y) {
                        3
                    } else if rect_exp(0).contains(x, y) {
                        4
                    } else if rect_exp(1).contains(x, y) {
                        5
                    } else if rect_exp(2).contains(x, y) {
                        6
                    } else {
                        0
                    };
                    if HOVER_PART.swap(next, Ordering::Relaxed) != next {
                        InvalidateRect(hwnd, std::ptr::null(), 0);
                    }
                    0
                }
                WM_LBUTTONDOWN => 0,
                WM_LBUTTONUP => {
                    let x = (lparam & 0xFFFF) as i16 as i32;
                    let y = ((lparam >> 16) & 0xFFFF) as i16 as i32;
                    if rect_min().contains(x, y) {
                        ShowWindow(hwnd, SW_MINIMIZE);
                    } else if rect_close().contains(x, y) {
                        CANCELLED.store(true, Ordering::SeqCst);
                        DestroyWindow(hwnd);
                    } else if rect_exp(0).contains(x, y) {
                        EXPERIENCE_CHOICE.store(0, Ordering::SeqCst);
                        if COMPLETED.load(Ordering::Relaxed) { write_experience_seed(); }
                        InvalidateRect(hwnd, std::ptr::null(), 0);
                    } else if rect_exp(1).contains(x, y) {
                        EXPERIENCE_CHOICE.store(1, Ordering::SeqCst);
                        if COMPLETED.load(Ordering::Relaxed) { write_experience_seed(); }
                        InvalidateRect(hwnd, std::ptr::null(), 0);
                    } else if rect_exp(2).contains(x, y) {
                        EXPERIENCE_CHOICE.store(2, Ordering::SeqCst);
                        if COMPLETED.load(Ordering::Relaxed) { write_experience_seed(); }
                        InvalidateRect(hwnd, std::ptr::null(), 0);
                    } else if rect_action().contains(x, y) {
                        if COMPLETED.load(Ordering::Relaxed) {
                            launch_freq();
                            DestroyWindow(hwnd);
                        } else {
                            CANCELLED.store(true, Ordering::SeqCst);
                            DestroyWindow(hwnd);
                        }
                    }
                    0
                }
                WM_DESTROY => {
                    KillTimer(hwnd, 1);
                    PostQuitMessage(0);
                    0
                }
                _ => DefWindowProcW(hwnd, msg, wparam, lparam),
            }
        }
    }

    pub fn run() {
        if std::env::args().any(|a| a.eq_ignore_ascii_case("--uninstall")) {
            perform_uninstall();
            return;
        }

        let _ = STATE.set(Mutex::new(InstallState {
            status: "Starting installation...".to_string(),
            installed_exe: None,
            failed: false,
        }));

        unsafe {
            let _ = SetProcessDPIAware();
            let hinst = GetModuleHandleW(std::ptr::null());
            let cls_name = wide("FreqFluentSetupWindow");
            let wnd_title = wide(&format!("FREQ Setup v{VERSION}"));
            let wc = WndClassExW {
                cb_size: std::mem::size_of::<WndClassExW>() as u32,
                style: 0,
                lpfn_wnd_proc: wnd_proc,
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance: hinst,
                h_icon: LoadIconW(hinst, 1 as *const u16),
                h_cursor: LoadCursorW(std::ptr::null_mut(), 32512 as *const u16),
                hbr_background: std::ptr::null_mut(),
                lpsz_menu_name: std::ptr::null(),
                lpsz_class_name: cls_name.as_ptr(),
                h_icon_sm: LoadIconW(hinst, 1 as *const u16),
            };
            RegisterClassExW(&wc);

            let sx = GetSystemMetrics(SM_CXSCREEN);
            let sy = GetSystemMetrics(SM_CYSCREEN);
            let x = ((sx - WIN_W) / 2).max(0);
            let y = ((sy - WIN_H) / 2).max(0);

            let hwnd = CreateWindowExW(
                WS_EX_APPWINDOW,
                cls_name.as_ptr(),
                wnd_title.as_ptr(),
                WS_POPUP | WS_MINIMIZEBOX | WS_VISIBLE,
                x,
                y,
                WIN_W,
                WIN_H,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                hinst,
                std::ptr::null_mut(),
            );
            if hwnd.is_null() {
                return;
            }

            let dark: u32 = 1;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark as *const u32 as *const c_void,
                4,
            );
            let corner: u32 = DWMWCP_ROUND;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner as *const u32 as *const c_void,
                4,
            );

            ShowWindow(hwnd, SW_SHOW);
            UpdateWindow(hwnd);
            SetTimer(hwnd, 1, 50, std::ptr::null());

            let hwnd_raw = hwnd as usize;
            thread::spawn(move || {
                perform_install(hwnd_raw);
            });

            let mut msg = std::mem::zeroed::<Msg>();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}
