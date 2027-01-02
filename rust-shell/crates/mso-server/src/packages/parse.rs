//! Match lib/host/package-updates.ts, including each manager's JSON field order.
use crate::reads::js_space;
use serde::Serialize;

#[derive(Serialize)]
#[serde(untagged)]
pub(super) enum Update<'a> {
    Apt {
        name: &'a str,
        candidate: &'a str,
        architecture: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        current: Option<&'a str>,
    },
    Rpm {
        name: &'a str,
        architecture: &'a str,
        candidate: &'a str,
    },
    Pacman {
        name: &'a str,
        current: &'a str,
        candidate: &'a str,
    },
    Zypper {
        name: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        current: Option<&'a str>,
        candidate: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        architecture: Option<&'a str>,
    },
}

fn words(s: &str) -> impl Iterator<Item = &str> {
    s.split(js_space).filter(|w| !w.is_empty())
}

fn apt(line: &str) -> Option<Update<'_>> {
    if line.starts_with("Listing") || line.starts_with(js_space) {
        return None;
    }
    let mut fields = line.splitn(2, js_space);
    let (name, repo) = fields.next()?.split_once('/')?;
    if name.is_empty() || repo.is_empty() {
        return None;
    }
    let (candidate, tail) = fields
        .next()?
        .trim_start_matches(js_space)
        .split_once(js_space)?;
    let mut tail = tail.trim_start_matches(js_space).splitn(2, js_space);
    let architecture = tail.next().filter(|s| !s.is_empty())?;
    let rest = tail.next().unwrap_or_default().trim_start_matches(js_space);
    let current = rest
        .strip_prefix("[upgradable from: ")
        .and_then(|s| s.split_once(']'))
        .map(|(v, _)| v)
        .filter(|s| !s.is_empty());
    Some(Update::Apt {
        name,
        candidate,
        architecture,
        current,
    })
}

pub(super) fn parse<'a>(manager: &str, text: &'a str) -> Vec<Update<'a>> {
    let mut name_col = 1;
    let mut updates = Vec::new();
    for raw in text.split('\n') {
        let line = raw.trim_matches(js_space);
        let mut fields = words(line);
        let update = match manager {
            "apt" => apt(raw),
            "dnf" | "yum" => {
                if line.starts_with("Obsoleting") {
                    break;
                }
                if line.starts_with("Last metadata") {
                    continue;
                }
                let Some((name, architecture)) = fields.next().and_then(|s| s.rsplit_once('.'))
                else {
                    continue;
                };
                fields.next().map(|candidate| Update::Rpm {
                    name,
                    architecture,
                    candidate,
                })
            }
            "pacman" => match (fields.next(), fields.next(), fields.next(), fields.next()) {
                (Some(name), Some(current), Some("->"), Some(candidate)) => Some(Update::Pacman {
                    name,
                    current,
                    candidate,
                }),
                _ => None,
            },
            "zypper" => {
                let cols: Vec<_> = raw.split('|').map(|s| s.trim_matches(js_space)).collect();
                if let Some(i) = cols.iter().position(|c| *c == "Name") {
                    name_col = i;
                    continue;
                }
                if cols.len() < name_col + 4 {
                    continue;
                }
                let name = cols[name_col];
                if name.bytes().all(|b| b == b'-' || b == b'+') {
                    continue;
                }
                let optional = |i: usize| (!cols[i].is_empty()).then_some(cols[i]);
                Some(Update::Zypper {
                    name,
                    current: optional(name_col + 1),
                    candidate: cols[name_col + 2],
                    architecture: optional(name_col + 3),
                })
            }
            _ => None,
        };
        if let Some(update) = update {
            updates.push(update);
            if updates.len() > 250 {
                break;
            }
        }
    }
    updates
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn caps_work_and_preserves_a_truncation_sentinel() {
        assert_eq!(parse("apt", &"a/b 2 all\n".repeat(300)).len(), 251);
        assert_eq!(
            parse("yum", "pkg.x 2 repo\nObsoleting Packages\nold.x 1").len(),
            1
        );
        assert!(parse("pacman", "bad partial ->").is_empty());
    }
}
