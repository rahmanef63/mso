//! MSO release tooling. Rust replaces the ad-hoc shell/Node release steps one
//! piece at a time; this crate starts with the installer release pin.

pub mod git;
pub mod installer;
pub mod pin;
pub mod sha256;
