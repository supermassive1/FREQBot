use std::collections::HashSet;
use std::sync::{Condvar, Mutex, OnceLock};

pub const MAX_DISCOVERY_WORKERS: usize = 2;

struct GateState {
    active: usize,
    in_flight: HashSet<String>,
}

static DISCOVERY_GATE: OnceLock<(Mutex<GateState>, Condvar)> = OnceLock::new();

fn gate() -> &'static (Mutex<GateState>, Condvar) {
    DISCOVERY_GATE.get_or_init(|| {
        (
            Mutex::new(GateState {
                active: 0,
                in_flight: HashSet::new(),
            }),
            Condvar::new(),
        )
    })
}

pub struct DiscoveryPermit {
    key: String,
}

impl Drop for DiscoveryPermit {
    fn drop(&mut self) {
        let (lock, cv) = gate();
        if let Ok(mut st) = lock.lock() {
            st.active = st.active.saturating_sub(1);
            st.in_flight.remove(&self.key);
            cv.notify_all();
        }
    }
}

/// Acquires a bounded discovery slot (max 2 concurrent workers) and skips duplicate keys.
/// Returns `None` if an identical `key` is already in flight.
#[allow(dead_code)]
pub fn try_acquire_discovery(key: impl Into<String>) -> Option<DiscoveryPermit> {
    let key = key.into();
    let (lock, cv) = gate();
    let mut st = lock.lock().unwrap_or_else(|e| e.into_inner());
    if st.in_flight.contains(&key) {
        return None;
    }
    while st.active >= MAX_DISCOVERY_WORKERS {
        st = cv.wait(st).unwrap_or_else(|e| e.into_inner());
        if st.in_flight.contains(&key) {
            return None;
        }
    }
    st.active += 1;
    st.in_flight.insert(key.clone());
    Some(DiscoveryPermit { key })
}