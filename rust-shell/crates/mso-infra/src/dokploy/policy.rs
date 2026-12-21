use std::time::Duration;

use super::transport::TransportError;

/// What a request does on the Dokploy side, which decides whether it may be sent again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpKind {
    /// GET. Sending again changes nothing.
    Read,
    /// A save that sends the full value (`saveEnvironment`, `saveBuildType`,
    /// `saveGithubProvider`, `saveGitProvider`, `domain.update`). Sending again gives the
    /// same end state.
    Converge,
    /// `*.create`. Sending again can make a second object.
    Create,
    /// `application.deploy`. Sending again queues a second deploy.
    Trigger,
}

impl OpKind {
    /// True when sending the same request twice cannot leave a second effect.
    pub fn replay_safe(self) -> bool {
        matches!(self, Self::Read | Self::Converge)
    }
}

#[derive(Debug, Clone)]
pub struct RetryPolicy {
    /// Attempts per call, including the first.
    pub attempts: u32,
    /// First backoff delay; it doubles each attempt (500 ms, 1 s like the TypeScript client).
    pub base_delay: Duration,
    /// Upper bound for a `Retry-After` wait.
    pub max_retry_after: Duration,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            attempts: 3,
            base_delay: Duration::from_millis(500),
            max_retry_after: Duration::from_secs(10),
        }
    }
}

impl RetryPolicy {
    pub fn backoff(&self, attempt: u32) -> Duration {
        self.base_delay.saturating_mul(1u32 << attempt.min(16))
    }
}

/// A failed attempt, as the policy sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// Dokploy answered with a non-2xx status.
    Status(u16, Option<Duration>),
    /// The request failed below HTTP.
    Transport(TransportError),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// Send the same request again after this delay.
    Retry(Duration),
    /// Stop: the request may have taken effect. Create and trigger calls read Dokploy back.
    Ambiguous,
    /// Stop: the request definitely did not take effect, or it is not worth retrying.
    Fail,
}

/// Decide what to do after `attempt` (0-based) failed with `outcome`.
pub fn decide(kind: OpKind, outcome: Outcome, attempt: u32, policy: &RetryPolicy) -> Decision {
    let more = attempt + 1 < policy.attempts;
    match outcome {
        // 429 is a refusal before processing, for every kind.
        Outcome::Status(429, retry_after) if more => Decision::Retry(
            retry_after
                .map(|wait| wait.min(policy.max_retry_after))
                .unwrap_or_else(|| policy.backoff(attempt)),
        ),
        Outcome::Status(429, _) => Decision::Fail,
        Outcome::Status(status, _) if status >= 500 => {
            if !kind.replay_safe() {
                Decision::Ambiguous
            } else if more {
                Decision::Retry(policy.backoff(attempt))
            } else {
                Decision::Fail
            }
        }
        Outcome::Status(_, _) => Decision::Fail,
        Outcome::Transport(TransportError::BeforeSend) if more => {
            Decision::Retry(policy.backoff(attempt))
        }
        Outcome::Transport(TransportError::BeforeSend) => Decision::Fail,
        Outcome::Transport(TransportError::Refused | TransportError::NotConfigured) => {
            Decision::Fail
        }
        Outcome::Transport(TransportError::AfterSend | TransportError::Timeout) => {
            if !kind.replay_safe() {
                Decision::Ambiguous
            } else if more {
                Decision::Retry(policy.backoff(attempt))
            } else {
                Decision::Fail
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy() -> RetryPolicy {
        RetryPolicy::default()
    }

    #[test]
    fn creates_and_deploys_are_never_resent_after_a_possible_send() {
        for kind in [OpKind::Create, OpKind::Trigger] {
            for outcome in [
                Outcome::Status(500, None),
                Outcome::Status(502, None),
                Outcome::Status(504, None),
                Outcome::Transport(TransportError::AfterSend),
                Outcome::Transport(TransportError::Timeout),
            ] {
                assert_eq!(decide(kind, outcome, 0, &policy()), Decision::Ambiguous);
            }
        }
    }

    #[test]
    fn creates_and_deploys_are_resent_when_nothing_was_sent_or_on_429() {
        for kind in [OpKind::Create, OpKind::Trigger] {
            assert!(matches!(
                decide(
                    kind,
                    Outcome::Transport(TransportError::BeforeSend),
                    0,
                    &policy()
                ),
                Decision::Retry(_)
            ));
            assert_eq!(
                decide(
                    kind,
                    Outcome::Status(429, Some(Duration::from_secs(2))),
                    0,
                    &policy()
                ),
                Decision::Retry(Duration::from_secs(2))
            );
        }
    }

    #[test]
    fn reads_and_full_saves_retry_until_attempts_run_out() {
        for kind in [OpKind::Read, OpKind::Converge] {
            assert_eq!(
                decide(kind, Outcome::Status(502, None), 0, &policy()),
                Decision::Retry(Duration::from_millis(500))
            );
            assert_eq!(
                decide(
                    kind,
                    Outcome::Transport(TransportError::Timeout),
                    1,
                    &policy()
                ),
                Decision::Retry(Duration::from_secs(1))
            );
            assert_eq!(
                decide(kind, Outcome::Status(502, None), 2, &policy()),
                Decision::Fail
            );
        }
    }

    #[test]
    fn client_errors_and_refusals_are_final() {
        for kind in [
            OpKind::Read,
            OpKind::Converge,
            OpKind::Create,
            OpKind::Trigger,
        ] {
            assert_eq!(
                decide(kind, Outcome::Status(400, None), 0, &policy()),
                Decision::Fail
            );
            assert_eq!(
                decide(kind, Outcome::Status(404, None), 0, &policy()),
                Decision::Fail
            );
            assert_eq!(
                decide(
                    kind,
                    Outcome::Transport(TransportError::Refused),
                    0,
                    &policy()
                ),
                Decision::Fail
            );
        }
    }

    #[test]
    fn retry_after_is_capped() {
        assert_eq!(
            decide(
                OpKind::Trigger,
                Outcome::Status(429, Some(Duration::from_secs(600))),
                0,
                &policy()
            ),
            Decision::Retry(Duration::from_secs(10))
        );
    }
}
