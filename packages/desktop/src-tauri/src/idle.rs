//! How long since anyone touched the computer: a key, the mouse, the
//! trackpad, anywhere, not only in Ribbon. Still here?
//! (packages/core/src/still-here.ts) pauses a book that has played on this
//! long with nobody there, which on a computer is as near as anything comes
//! to its screen being off: the display sleeps, and the screen locks, after a
//! while with nothing touched. No permission is needed: only when the last
//! input was, never what it was.

/// Milliseconds since anyone last touched the computer, or None where the system can't say.
#[tauri::command]
pub fn idle_ms() -> Option<u64> {
    platform::idle_ms()
}

#[cfg(target_os = "macos")]
mod platform {
    // CoreGraphics, which the window and the web view link already.
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    }

    /// kCGEventSourceStateCombinedSessionState: every source of input in the person's session.
    const COMBINED_SESSION: i32 = 0;
    /// kCGAnyInputEventType: a key, a click, a move, a scroll, any of them.
    const ANY_INPUT: u32 = !0;

    pub fn idle_ms() -> Option<u64> {
        // SAFETY: a plain C function of two numbers, which reads when the session last had input.
        let seconds = unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION, ANY_INPUT) };
        seconds.is_finite().then(|| (seconds.max(0.0) * 1000.0) as u64)
    }
}

#[cfg(windows)]
mod platform {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    pub fn idle_ms() -> Option<u64> {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        // SAFETY: fills in the struct given, whose size it's told.
        if unsafe { GetLastInputInfo(&mut info) } == 0 {
            return None;
        }
        // Both are the same 32-bit milliseconds since the system started, which wrap after 49 days: the difference wraps with them.
        // SAFETY: reads the system's clock.
        Some(u64::from(unsafe { GetTickCount() }.wrapping_sub(info.dwTime)))
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    pub fn idle_ms() -> Option<u64> {
        None
    }
}

#[cfg(test)]
mod tests {
    #[test]
    #[cfg(any(target_os = "macos", windows))]
    fn says_how_long_since_anyone_touched_the_computer() {
        let ms = super::idle_ms().expect("the Mac and Windows say");
        // Less than a year: a number of milliseconds, not garbage.
        assert!(ms < 365 * 24 * 60 * 60 * 1000, "{ms}");
    }
}
