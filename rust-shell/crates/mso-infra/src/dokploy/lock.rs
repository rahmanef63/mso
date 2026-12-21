use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

/// One holder at a time per key, such as `app:<applicationId>`. Two agents that deploy the
/// same application at once are served one after the other, and the second one sees the
/// first one's ledger entry.
#[derive(Debug, Default)]
pub struct Locks {
    map: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
}

impl Locks {
    pub async fn acquire(&self, key: &str) -> OwnedMutexGuard<()> {
        let slot = {
            let mut map = self
                .map
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            // Drop slots nobody holds, so the map stays as small as the set of busy keys.
            map.retain(|_, slot| Arc::strong_count(slot) > 1);
            map.entry(key.to_owned()).or_default().clone()
        };
        slot.lock_owned().await
    }
}
