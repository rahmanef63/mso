//! What the command must not inherit from the launcher: capabilities and descriptors.

use std::io;

const CAPABILITY_VERSION_3: u32 = 0x2008_0522;
/// `SECBIT_NOROOT` with its lock bit: uid 0 gets no capabilities from `execve`.
const SECBITS_NOROOT_LOCKED: libc::c_ulong = 0b11;

#[repr(C)]
struct CapHeader {
    version: u32,
    pid: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct CapData {
    effective: u32,
    permitted: u32,
    inheritable: u32,
}

fn check(what: &str, result: libc::c_long) -> Result<(), String> {
    if result == 0 {
        return Ok(());
    }
    Err(format!("{what}: {}", io::Error::last_os_error()))
}

/// Drops every capability for good. A non-root uid loses them at `execve` anyway, but a
/// root caller keeps uid 0 in the namespace and would get CAP_SYS_ADMIN back, enough to
/// unmount the masks.
pub fn drop_capabilities() -> Result<(), String> {
    const NONE: libc::c_ulong = 0;
    // SAFETY: these prctl options take integers only.
    unsafe {
        check(
            "securebits",
            libc::prctl(
                libc::PR_SET_SECUREBITS,
                SECBITS_NOROOT_LOCKED,
                NONE,
                NONE,
                NONE,
            ) as libc::c_long,
        )?;
        let mut cap: libc::c_ulong = 0;
        // Reading a capability number the kernel does not know fails, which ends the list.
        while libc::prctl(libc::PR_CAPBSET_READ, cap, NONE, NONE, NONE) >= 0 {
            check(
                "bounding set",
                libc::prctl(libc::PR_CAPBSET_DROP, cap, NONE, NONE, NONE) as libc::c_long,
            )?;
            cap += 1;
        }
        check(
            "ambient set",
            libc::prctl(
                libc::PR_CAP_AMBIENT,
                libc::PR_CAP_AMBIENT_CLEAR_ALL as libc::c_ulong,
                NONE,
                NONE,
                NONE,
            ) as libc::c_long,
        )?;
    }
    let header = CapHeader {
        version: CAPABILITY_VERSION_3,
        pid: 0,
    };
    let data = [CapData::default(); 2];
    // SAFETY: version 3 reads one header and exactly two data entries, both alive here.
    check("capset", unsafe {
        libc::syscall(libc::SYS_capset, &header, data.as_ptr())
    })
}

/// Marks everything above stderr close-on-exec, so a descriptor the caller forgot to
/// close (a store, a socket) does not reach the command.
pub fn seal_descriptors() -> Result<(), String> {
    // SAFETY: close_range takes integers only and changes flags, not open descriptors.
    let sealed = unsafe {
        libc::syscall(
            libc::SYS_close_range,
            3 as libc::c_uint,
            libc::c_uint::MAX,
            libc::CLOSE_RANGE_CLOEXEC,
        )
    };
    if sealed == 0 {
        return Ok(());
    }
    // Kernels before 5.11: walk the table. Unreadable means unknown, so refuse.
    let fds = std::fs::read_dir("/proc/self/fd").map_err(|e| format!("list descriptors: {e}"))?;
    for entry in fds {
        let name = entry
            .map_err(|e| format!("list descriptors: {e}"))?
            .file_name();
        let Some(fd) = name.to_str().and_then(|n| n.parse::<i32>().ok()) else {
            continue;
        };
        if fd > 2 {
            // SAFETY: fcntl with F_SETFD takes integers only.
            check("close-on-exec", unsafe {
                libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) as libc::c_long
            })?;
        }
    }
    Ok(())
}
