#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKeyAction {
    PlayPause,
    NextTrack,
    PrevTrack,
    Stop,
    VolumeUp,
    VolumeDown,
    VolumeMute,
}

#[cfg(windows)]
mod win_impl {
    use super::MediaKeyAction;
    use crate::logger;
    use std::ffi::c_void;
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::sync::{Mutex, OnceLock};
    use std::thread;

    const WH_KEYBOARD_LL: i32 = 13;
    const WM_KEYDOWN: usize = 0x0100;
    const WM_SYSKEYDOWN: usize = 0x0104;
    const WM_HOTKEY: u32 = 0x0312;

    const GA_ROOT: u32 = 2;
    const GA_ROOTOWNER: u32 = 3;

    const VK_VOLUME_MUTE: u32 = 0xAD;
    const VK_VOLUME_DOWN: u32 = 0xAE;
    const VK_VOLUME_UP: u32 = 0xAF;
    const VK_MEDIA_NEXT_TRACK: u32 = 0xB0;
    const VK_MEDIA_PREV_TRACK: u32 = 0xB1;
    const VK_MEDIA_STOP: u32 = 0xB2;
    const VK_MEDIA_PLAY_PAUSE: u32 = 0xB3;

    const HK_PLAY_PAUSE: i32 = 1;
    const HK_NEXT: i32 = 2;
    const HK_PREV: i32 = 3;
    const HK_STOP: i32 = 4;

    #[repr(C)]
    struct KbdLlHookStruct {
        vk_code: u32,
        scan_code: u32,
        flags: u32,
        time: u32,
        dw_extra_info: usize,
    }

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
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

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
    }

    #[link(name = "user32")]
    extern "system" {
        fn SetWindowsHookExW(
            id_hook: i32,
            lpfn: extern "system" fn(i32, usize, isize) -> isize,
            hmod: *mut c_void,
            dw_thread_id: u32,
        ) -> *mut c_void;
        fn CallNextHookEx(
            hhk: *mut c_void,
            n_code: i32,
            wparam: usize,
            lparam: isize,
        ) -> isize;
        fn UnhookWindowsHookEx(hhk: *mut c_void) -> i32;
        fn RegisterHotKey(hwnd: *mut c_void, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: *mut c_void, id: i32) -> i32;
        fn GetMessageW(
            lp_msg: *mut Msg,
            hwnd: *mut c_void,
            w_msg_filter_min: u32,
            w_msg_filter_max: u32,
        ) -> i32;
        fn TranslateMessage(lp_msg: *const Msg) -> i32;
        fn DispatchMessageW(lp_msg: *const Msg) -> isize;
        fn GetForegroundWindow() -> *mut c_void;
        fn GetAncestor(hwnd: *mut c_void, ga_flags: u32) -> *mut c_void;
        fn GetWindowThreadProcessId(hwnd: *mut c_void, lpdw_process_id: *mut u32) -> u32;
    }

    static HOOK_TX: OnceLock<Mutex<Sender<MediaKeyAction>>> = OnceLock::new();

    fn hwnd_matches_pid(hwnd: *mut c_void, self_pid: u32) -> bool {
        if hwnd.is_null() {
            return false;
        }
        let mut pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
        }
        pid == self_pid
    }

    /// Recognizes FREQ as foreground even when focus sits inside a WebView2 child HWND.
    fn is_freq_foreground() -> bool {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return false;
            }
            let self_pid = std::process::id();
            if hwnd_matches_pid(hwnd, self_pid) {
                return true;
            }
            let root = GetAncestor(hwnd, GA_ROOT);
            if hwnd_matches_pid(root, self_pid) {
                return true;
            }
            let owner = GetAncestor(hwnd, GA_ROOTOWNER);
            hwnd_matches_pid(owner, self_pid)
        }
    }

    fn send_action(act: MediaKeyAction) {
        if let Some(mtx) = HOOK_TX.get() {
            if let Ok(tx) = mtx.try_lock() {
                let _ = tx.send(act);
            }
        }
    }

    extern "system" fn ll_keyboard_proc(n_code: i32, wparam: usize, lparam: isize) -> isize {
        if n_code >= 0 && (wparam == WM_KEYDOWN || wparam == WM_SYSKEYDOWN) && lparam != 0 {
            let vk_code = unsafe { (*(lparam as *const KbdLlHookStruct)).vk_code };
            let action = match vk_code {
                VK_MEDIA_PLAY_PAUSE => Some(MediaKeyAction::PlayPause),
                VK_MEDIA_NEXT_TRACK => Some(MediaKeyAction::NextTrack),
                VK_MEDIA_PREV_TRACK => Some(MediaKeyAction::PrevTrack),
                VK_MEDIA_STOP => Some(MediaKeyAction::Stop),
                VK_VOLUME_UP if is_freq_foreground() => Some(MediaKeyAction::VolumeUp),
                VK_VOLUME_DOWN if is_freq_foreground() => Some(MediaKeyAction::VolumeDown),
                VK_VOLUME_MUTE if is_freq_foreground() => Some(MediaKeyAction::VolumeMute),
                _ => None,
            };

            if let Some(act) = action {
                send_action(act);
                return 1;
            }
        }
        unsafe { CallNextHookEx(std::ptr::null_mut(), n_code, wparam, lparam) }
    }

    pub fn spawn_listener() -> Receiver<MediaKeyAction> {
        let (tx, rx) = mpsc::channel();
        let _ = HOOK_TX.set(Mutex::new(tx));

        let _ = thread::Builder::new()
            .name("media-keys-hook".to_string())
            .spawn(move || unsafe {
                let hmod = GetModuleHandleW(std::ptr::null());
                let hook = SetWindowsHookExW(WH_KEYBOARD_LL, ll_keyboard_proc, hmod, 0);
                let mut registered_hotkeys = false;

                if hook.is_null() {
                    logger::log_error_always(
                        "WH_KEYBOARD_LL hook returned null — falling back to RegisterHotKey for media keys.",
                    );
                    let r1 = RegisterHotKey(std::ptr::null_mut(), HK_PLAY_PAUSE, 0, VK_MEDIA_PLAY_PAUSE);
                    let r2 = RegisterHotKey(std::ptr::null_mut(), HK_NEXT, 0, VK_MEDIA_NEXT_TRACK);
                    let r3 = RegisterHotKey(std::ptr::null_mut(), HK_PREV, 0, VK_MEDIA_PREV_TRACK);
                    let r4 = RegisterHotKey(std::ptr::null_mut(), HK_STOP, 0, VK_MEDIA_STOP);
                    registered_hotkeys = r1 != 0 || r2 != 0 || r3 != 0 || r4 != 0;
                    if !registered_hotkeys {
                        return;
                    }
                } else {
                    logger::log_event(
                        "MEDIA_KEYS",
                        "Windows global keyboard media-key hook active (Play/Pause, Prev, Next, Stop + foreground Volume/Mute).",
                    );
                }

                let mut msg = Msg {
                    hwnd: std::ptr::null_mut(),
                    message: 0,
                    wparam: 0,
                    lparam: 0,
                    time: 0,
                    pt: Point { x: 0, y: 0 },
                };
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    if msg.message == WM_HOTKEY {
                        match msg.wparam as i32 {
                            HK_PLAY_PAUSE => send_action(MediaKeyAction::PlayPause),
                            HK_NEXT => send_action(MediaKeyAction::NextTrack),
                            HK_PREV => send_action(MediaKeyAction::PrevTrack),
                            HK_STOP => send_action(MediaKeyAction::Stop),
                            _ => {}
                        }
                    }
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                if !hook.is_null() {
                    UnhookWindowsHookEx(hook);
                }
                if registered_hotkeys {
                    UnregisterHotKey(std::ptr::null_mut(), HK_PLAY_PAUSE);
                    UnregisterHotKey(std::ptr::null_mut(), HK_NEXT);
                    UnregisterHotKey(std::ptr::null_mut(), HK_PREV);
                    UnregisterHotKey(std::ptr::null_mut(), HK_STOP);
                }
            });

        rx
    }
}

#[cfg(not(windows))]
mod non_win_impl {
    use super::MediaKeyAction;
    use std::sync::mpsc::{self, Receiver};

    pub fn spawn_listener() -> Receiver<MediaKeyAction> {
        let (_tx, rx) = mpsc::channel();
        rx
    }
}

pub fn spawn_listener() -> std::sync::mpsc::Receiver<MediaKeyAction> {
    #[cfg(windows)]
    {
        win_impl::spawn_listener()
    }
    #[cfg(not(windows))]
    {
        non_win_impl::spawn_listener()
    }
}
