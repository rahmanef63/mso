//! A fresh private root per experiment. There is deliberately no resume/open
//! mode and no interface accepting a workspace or user-selected root.
use super::Op;
use nix::{
    errno::Errno,
    fcntl::{openat, renameat2, OFlag, RenameFlags},
    sys::stat::{mkdirat, Mode},
    unistd::{unlinkat, UnlinkatFlags},
};
use ring::rand::{SecureRandom, SystemRandom};
use std::{
    fs::{self, File},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::PathBuf,
};

const PRIVATE: Mode = Mode::S_IRWXU;

pub struct Scratch {
    path: PathBuf,
    pub(super) base: File,
}

impl Scratch {
    pub fn new() -> Self {
        let mut bytes = [0; 16];
        SystemRandom::new().fill(&mut bytes).unwrap();
        let path =
            std::env::temp_dir().join(format!("mso-once-{:032x}", u128::from_ne_bytes(bytes)));
        fs::DirBuilder::new().mode(0o700).create(&path).unwrap();
        let base = File::options()
            .read(true)
            .custom_flags((OFlag::O_DIRECTORY | OFlag::O_NOFOLLOW).bits())
            .open(&path)
            .unwrap();
        Self { path, base }
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    // Persist a coordinator reference separately from the unmodified audit
    // rows. An ID is never rebound, even if admission later fails.
    pub fn register(&self, request: u64, bytes: &[u8]) -> io::Result<()> {
        let mut entry = create(&self.base, &format!("request-{request}"))?;
        entry.write_all(bytes)?;
        entry.sync_all()?;
        self.base.sync_all()
    }

    pub fn journal(&self) -> String {
        fs::read_to_string(self.path.join("receipts")).unwrap()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.path).unwrap();
    }
}

fn create(parent: &File, name: &str) -> io::Result<File> {
    let flags =
        OFlag::O_WRONLY | OFlag::O_EXCL | OFlag::O_CREAT | OFlag::O_NOFOLLOW | OFlag::O_CLOEXEC;
    Ok(openat(parent, name, flags, Mode::S_IRUSR | Mode::S_IWUSR)?.into())
}

fn directory(base: &File) -> io::Result<File> {
    let flags = OFlag::O_DIRECTORY | OFlag::O_NOFOLLOW | OFlag::O_CLOEXEC | OFlag::O_RDONLY;
    Ok(openat(base, "box", flags, Mode::empty())?.into())
}

pub struct Store {
    base: File,
    root: File,
    journal: File,
}

impl Store {
    pub fn fresh(scratch: &Scratch) -> io::Result<Self> {
        let base = scratch.base.try_clone()?;
        // Exclusive creation seals this session even if later setup fails.
        let journal = create(&base, "receipts")?;
        journal.sync_all()?;
        base.sync_all()?;
        mkdirat(&base, "box", PRIVATE)?;
        let root = directory(&base)?;
        base.sync_all()?;
        Ok(Self {
            base,
            root,
            journal,
        })
    }

    pub fn append(&mut self, line: &str, tear: bool) -> io::Result<()> {
        if tear {
            self.journal.write_all(&line.as_bytes()[..3])?;
            self.journal.sync_all()?;
            return Err(io::Error::other("injected receipt failure"));
        }
        writeln!(self.journal, "{line}")?;
        self.journal.sync_all()
    }

    pub fn same_root(&self) -> io::Result<bool> {
        let old = self.root.metadata()?;
        let current = directory(&self.base)?.metadata()?;
        Ok((old.dev(), old.ino()) == (current.dev(), current.ino()))
    }

    // Never reopen the destination via a pathname. Only a definitive EEXIST
    // means conflict. Any other failure, including sync/cleanup, is ambiguous.
    pub fn apply(&self, leaf: &str, op: Op) -> io::Result<bool> {
        let root = &self.root;
        let result = match op {
            Op::Mkdir => mkdirat(root, leaf, PRIVATE),
            Op::Write(data) => {
                let mut file = create(root, ".pending")?;
                file.write_all(data.as_bytes())?;
                file.sync_all()?;
                let result = renameat2(root, ".pending", root, leaf, RenameFlags::RENAME_NOREPLACE);
                if result.is_err() {
                    unlinkat(root, ".pending", UnlinkatFlags::NoRemoveDir)?;
                }
                result
            }
        };
        root.sync_all()?;
        match result {
            Ok(()) => Ok(true),
            Err(Errno::EEXIST) => Ok(false),
            Err(error) => Err(error.into()),
        }
    }
}
