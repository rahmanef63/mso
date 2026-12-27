use std::io;
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Mutex, Weak};
use std::thread::{self, JoinHandle};

type Task = Box<dyn FnOnce() + Send>;
type Idle = Mutex<Vec<SyncSender<Task>>>;

// Keep a small number of warm threads per listener. Admission stays in the
// accept loop, so a long SSE or WebSocket cannot hold up shorter requests.
const MAX_IDLE: usize = 4;

#[derive(Default)]
pub(super) struct Workers {
    idle: Arc<Idle>,
}

impl Workers {
    pub(super) fn dispatch(
        &self,
        task: impl FnOnce() + Send + 'static,
    ) -> io::Result<Option<JoinHandle<()>>> {
        let mut task: Task = Box::new(task);
        let ready = self.idle.lock().unwrap().pop();
        if let Some(worker) = ready {
            // Only this listener can send, once, into an empty one-slot channel.
            match worker.send(task) {
                Ok(()) => return Ok(None),
                Err(undelivered) => task = undelivered.0,
            }
        }
        let idle = Arc::downgrade(&self.idle);
        thread::Builder::new()
            .spawn(move || {
                task();
                while let Some(next) = next_task(&idle) {
                    next();
                }
            })
            .map(Some)
    }
}

fn next_task(idle: &Weak<Idle>) -> Option<Task> {
    let (send, recv) = sync_channel(1);
    {
        let pool = idle.upgrade()?;
        let mut waiting = pool.lock().unwrap();
        if waiting.len() == MAX_IDLE {
            return None;
        }
        waiting.push(send);
    }
    // Dropping the listener disconnects every idle worker. No request state
    // or strong reference to the pool may survive into this wait.
    recv.recv().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;
    use std::time::{Duration, Instant};

    const WAIT: Duration = Duration::from_secs(5);

    fn wait_for_idle(pool: &Workers, count: usize) {
        let deadline = Instant::now() + WAIT;
        while pool.idle.lock().unwrap().len() != count {
            assert!(Instant::now() < deadline, "workers did not return");
            thread::yield_now();
        }
    }

    #[test]
    fn completed_tasks_reuse_one_thread_and_shutdown_releases_it() {
        let pool = Workers::default();
        let (tx, rx) = channel();
        let first = pool.dispatch(|| {}).unwrap().unwrap();
        for i in 0..128 {
            wait_for_idle(&pool, 1);
            let tx = tx.clone();
            assert!(pool
                .dispatch(move || tx.send((i, thread::current().id())).unwrap())
                .unwrap()
                .is_none());
            assert_eq!(rx.recv_timeout(WAIT).unwrap(), (i, first.thread().id()));
        }
        wait_for_idle(&pool, 1);
        drop(pool);
        first.join().unwrap();
    }

    #[test]
    fn busy_workers_do_not_queue_new_connections_and_idle_count_is_bounded() {
        let pool = Workers::default();
        let mut workers = Vec::new();
        let mut release = Vec::new();
        let (seen, arrived) = channel();
        for _ in 0..MAX_IDLE + 2 {
            let (tx, rx) = channel();
            let seen = seen.clone();
            workers.push(
                pool.dispatch(move || {
                    seen.send(()).unwrap();
                    rx.recv_timeout(WAIT).unwrap();
                })
                .unwrap()
                .unwrap(),
            );
            release.push(tx);
        }
        for _ in &workers {
            arrived.recv_timeout(WAIT).unwrap();
        }
        let active = release.pop().unwrap();
        for tx in release {
            tx.send(()).unwrap();
        }
        wait_for_idle(&pool, MAX_IDLE);
        drop(pool);
        active.send(()).unwrap();
        for worker in workers {
            worker.join().unwrap();
        }
    }

    #[test]
    fn lost_receiver_and_panicking_task_do_not_lose_the_next_request() {
        let pool = Workers::default();
        let (send, recv) = sync_channel(1);
        drop(recv);
        pool.idle.lock().unwrap().push(send);
        let failed = pool.dispatch(|| panic!("fixture")).unwrap().unwrap();
        assert!(failed.join().is_err());
        let (tx, rx) = channel();
        let next = pool
            .dispatch(move || tx.send(()).unwrap())
            .unwrap()
            .unwrap();
        drop(pool);
        next.join().unwrap();
        assert_eq!(rx.into_iter().count(), 1);
    }
}
