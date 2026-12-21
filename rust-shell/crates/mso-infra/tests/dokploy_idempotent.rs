//! Dokploy calls that are safe to repeat, against the fake Dokploy in `common`.
//! Each test names the failure it reproduces. Nothing here contacts a real Dokploy.

mod common;

use std::sync::atomic::AtomicU32;
use std::sync::Arc;

use common::{fast, Fake, Fault, Refusing};
use mso_infra::dokploy::{
    Dokploy, DokployError, DomainSpec, EnvSpec, GithubAppSpec, HttpTransport, MemoryLedger,
};
use serde_json::json;

const DEPLOY: &str = "POST /application.deploy";

fn app_fixture(fake: &Fake) -> String {
    let project = fake.add_project("example");
    let env = fake.add_environment(&project);
    fake.add_application(&env, "game", json!({}))
}

#[tokio::test]
async fn deploy_accepted_then_502_is_sent_once() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    fake.fault(DEPLOY, &[Fault::ApplyThen(502)]);
    let outcome = fake.client().deploy(&app, None).await.expect("deploy");
    assert!(outcome.redeploy_queued);
    assert!(outcome.deployment_id.is_some());
    fake.with(|state| {
        assert_eq!(state.count(DEPLOY), 1);
        assert_eq!(state.deployments_for(&app), 1);
    });
}

#[tokio::test]
async fn deploy_accepted_then_timeout_is_sent_once() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    fake.fault(DEPLOY, &[Fault::ApplyThenHang]);
    let outcome = fake.client().deploy(&app, None).await.expect("deploy");
    assert!(outcome.deployment_id.is_some());
    fake.with(|state| {
        assert_eq!(state.count(DEPLOY), 1);
        assert_eq!(state.deployments_for(&app), 1);
    });
}

#[tokio::test]
async fn deploy_is_resent_when_the_connection_was_refused() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let refusing = fast(Dokploy::new(Refusing {
        inner: HttpTransport::new(fake.config()),
        before_send: AtomicU32::new(2),
    }));
    let outcome = refusing.deploy(&app, None).await.expect("deploy");
    assert!(outcome.redeploy_queued);
    fake.with(|state| {
        assert_eq!(state.count(DEPLOY), 1);
        assert_eq!(state.deployments_for(&app), 1);
    });
}

#[tokio::test]
async fn deploy_waits_out_429_then_sends_once() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    fake.fault(DEPLOY, &[Fault::Throttle(1)]);
    fake.client().deploy(&app, None).await.expect("deploy");
    fake.with(|state| {
        assert_eq!(state.count(DEPLOY), 2);
        assert_eq!(state.deployments_for(&app), 1);
    });
}

#[tokio::test]
async fn deploy_rejected_before_processing_reports_ambiguous_and_does_not_resend() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    fake.fault(DEPLOY, &[Fault::Reject(502)]);
    let error = fake
        .client()
        .deploy(&app, None)
        .await
        .expect_err("ambiguous");
    assert_eq!(error, DokployError::Ambiguous("deploy"));
    fake.with(|state| {
        assert_eq!(state.count(DEPLOY), 1);
        assert_eq!(state.deployments_for(&app), 0);
    });
}

#[tokio::test]
async fn concurrent_deploys_with_one_key_start_one_deployment() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = Arc::new(fake.client());
    let mut handles = Vec::new();
    for _ in 0..4 {
        let client = client.clone();
        let app = app.clone();
        handles.push(tokio::spawn(async move {
            client.deploy(&app, Some("release-2026-12-21")).await
        }));
    }
    let mut replayed = 0;
    for handle in handles {
        let outcome = handle.await.expect("join").expect("deploy");
        replayed += usize::from(outcome.replayed);
    }
    assert_eq!(replayed, 3);
    fake.with(|state| assert_eq!(state.deployments_for(&app), 1));
}

#[tokio::test]
async fn same_key_twice_does_not_touch_dokploy_again() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    let first = client
        .deploy(&app, Some("release-2026-12-21"))
        .await
        .expect("first");
    let hits = fake.with(|state| state.hits.len());
    let second = client
        .deploy(&app, Some("release-2026-12-21"))
        .await
        .expect("second");
    assert!(second.replayed);
    assert_eq!(second.deployment_id, first.deployment_id);
    assert_eq!(fake.with(|state| state.hits.len()), hits);
}

#[tokio::test]
async fn keyed_deploy_resumes_after_an_ambiguous_answer_without_a_second_deploy() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    // Dokploy queues the deploy but the deployment row only appears after our checks.
    fake.fault(DEPLOY, &[Fault::Reject(502)]);
    let error = client
        .deploy(&app, Some("release-2026-12-21"))
        .await
        .expect_err("ambiguous");
    assert_eq!(error, DokployError::Ambiguous("deploy"));
    // Simulate the late row by queueing it directly, then retry with the same key.
    fake.with(|state| {
        state.deployments.insert(
            0,
            json!({ "deploymentId": "deploy_late0001", "applicationId": app, "status": "running" }),
        );
    });
    let outcome = client
        .deploy(&app, Some("release-2026-12-21"))
        .await
        .expect("resume");
    assert_eq!(outcome.deployment_id.as_deref(), Some("deploy_late0001"));
    fake.with(|state| assert_eq!(state.count(DEPLOY), 1));
}

#[tokio::test]
async fn ensure_project_create_accepted_then_502_makes_one_project() {
    let fake = Fake::start().await;
    fake.fault("POST /project.create", &[Fault::ApplyThen(502)]);
    let outcome = fake
        .client()
        .ensure_project("example")
        .await
        .expect("ensure");
    assert!(outcome.created);
    fake.with(|state| {
        assert_eq!(state.projects.len(), 1);
        assert_eq!(state.count("POST /project.create"), 1);
    });
    let again = fake
        .client()
        .ensure_project("example")
        .await
        .expect("again");
    assert!(!again.created);
    assert_eq!(again.project_id, outcome.project_id);
}

#[tokio::test]
async fn ensure_reports_existing_duplicates_and_deletes_nothing() {
    let fake = Fake::start().await;
    let first = fake.add_project("example");
    let second = fake.add_project("example");
    let error = fake
        .client()
        .ensure_project("example")
        .await
        .expect_err("duplicate");
    assert_eq!(
        error,
        DokployError::Duplicate {
            kind: "project",
            ids: vec![first, second]
        }
    );
    fake.with(|state| {
        assert_eq!(state.projects.len(), 2);
        assert_eq!(state.count("POST /project.create"), 0);
    });
}

#[tokio::test]
async fn env_upsert_finishes_a_lost_deploy_on_the_next_identical_call() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    let spec = EnvSpec {
        application_id: app.clone(),
        key: "VITE_CONVEX_URL".to_owned(),
        value: "https://api.example.com".to_owned(),
        redeploy: None,
        idempotency_key: None,
    };
    fake.fault(DEPLOY, &[Fault::Reject(403)]);
    let error = client
        .upsert_public_build_env(&spec)
        .await
        .expect_err("deploy lost");
    assert_eq!(error, DokployError::Http(403));
    fake.with(|state| {
        assert!(state.application(&app)["env"]
            .as_str()
            .unwrap_or("")
            .contains("VITE_CONVEX_URL=https://api.example.com"));
        assert_eq!(state.deployments_for(&app), 0);
    });
    // The TypeScript client answers "unchanged" here and never deploys.
    let outcome = client.upsert_public_build_env(&spec).await.expect("resume");
    assert!(!outcome.changed);
    assert!(outcome.redeploy_queued);
    assert!(outcome.resumed);
    fake.with(|state| assert_eq!(state.deployments_for(&app), 1));
    // An inferred key must confirm the current values before replaying.
    let hits = fake.with(|state| state.hits.len());
    assert!(
        client
            .upsert_public_build_env(&spec)
            .await
            .expect("replay")
            .replayed
    );
    assert_eq!(fake.with(|state| state.hits.len()), hits + 1);
}

#[tokio::test]
async fn env_upsert_with_unchanged_value_does_not_deploy() {
    let fake = Fake::start().await;
    let project = fake.add_project("example");
    let env = fake.add_environment(&project);
    let app = fake.add_application(
        &env,
        "game",
        json!({ "env": "VITE_X=1\n", "buildArgs": "VITE_X=1\n" }),
    );
    let outcome = fake
        .client()
        .upsert_public_build_env(&EnvSpec {
            application_id: app.clone(),
            key: "VITE_X".to_owned(),
            value: "1".to_owned(),
            redeploy: None,
            idempotency_key: None,
        })
        .await
        .expect("upsert");
    assert!(!outcome.changed && !outcome.redeploy_queued);
    fake.with(|state| {
        assert_eq!(state.deployments_for(&app), 0);
        assert_eq!(state.count("POST /application.saveEnvironment"), 0);
    });
}

#[tokio::test]
async fn env_save_is_retried_because_it_sends_the_full_value() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    fake.fault(
        "POST /application.saveEnvironment",
        &[Fault::ApplyThen(502)],
    );
    let outcome = fake
        .client()
        .upsert_public_build_env(&EnvSpec {
            application_id: app.clone(),
            key: "NEXT_PUBLIC_URL".to_owned(),
            value: "https://a.example".to_owned(),
            redeploy: Some(false),
            idempotency_key: None,
        })
        .await
        .expect("upsert");
    assert!(outcome.changed);
    fake.with(|state| {
        assert_eq!(state.count("POST /application.saveEnvironment"), 2);
        assert_eq!(state.deployments_for(&app), 0);
    });
}

#[tokio::test]
async fn git_recover_twice_does_not_fail_and_deploys_once() {
    let fake = Fake::start().await;
    let project = fake.add_project("example");
    let env = fake.add_environment(&project);
    let app = fake.add_application(
        &env,
        "game",
        json!({ "owner": "example-org", "repository": "example-app", "branch": "main", "buildPath": "/" }),
    );
    let client = fake.client();
    let first = client
        .recover_github_to_https_git(&app, None)
        .await
        .expect("first");
    assert_eq!(
        first.custom_git_url,
        "https://github.com/example-org/example-app.git"
    );
    let second = client
        .recover_github_to_https_git(&app, None)
        .await
        .expect("second");
    assert!(second.replayed);
    fake.with(|state| assert_eq!(state.deployments_for(&app), 1));
    // A new client without the ledger entry still treats the app as already recovered.
    let fresh = fake.client();
    let third = fresh
        .recover_github_to_https_git(&app, None)
        .await
        .expect("third");
    assert!(third.already_git);
    fake.with(|state| assert_eq!(state.count("POST /application.saveGitProvider"), 1));
}

#[tokio::test]
async fn ensure_domain_create_accepted_then_timeout_makes_one_domain() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    fake.fault("POST /domain.create", &[Fault::ApplyThenHang]);
    let spec = DomainSpec {
        application_id: app.clone(),
        host: "game.example.com".to_owned(),
        port: 3000,
        https: true,
    };
    let outcome = fake.client().ensure_domain(&spec).await.expect("ensure");
    assert!(outcome.created);
    fake.with(|state| assert_eq!(state.domains.len(), 1));
    let again = fake
        .client()
        .ensure_domain(&DomainSpec { port: 8080, ..spec })
        .await
        .expect("update");
    assert!(!again.created);
    fake.with(|state| {
        assert_eq!(state.domains.len(), 1);
        assert_eq!(state.domains[0]["port"], 8080);
    });
}

#[tokio::test]
async fn ensure_github_application_create_accepted_then_502_makes_one_application() {
    let fake = Fake::start().await;
    let project = fake.add_project("example");
    fake.fault("POST /environment.create", &[Fault::ApplyThen(502)]);
    fake.fault("POST /application.create", &[Fault::ApplyThen(504)]);
    let spec = GithubAppSpec {
        project_id: project.clone(),
        name: "game".to_owned(),
        github_id: "github_00000001".to_owned(),
        owner: "example-org".to_owned(),
        repository: "example-app".to_owned(),
        branch: "main".to_owned(),
        build_path: None,
    };
    let outcome = fake
        .client()
        .ensure_github_application(&spec)
        .await
        .expect("ensure");
    assert!(outcome.created);
    fake.with(|state| {
        assert_eq!(state.environments.len(), 1);
        assert_eq!(state.applications.len(), 1);
    });
    let again = fake
        .client()
        .ensure_github_application(&spec)
        .await
        .expect("again");
    assert!(!again.created);
    assert_eq!(again.application_id, outcome.application_id);
}

#[tokio::test]
async fn reads_retry_on_502_and_client_errors_do_not_retry() {
    let fake = Fake::start().await;
    fake.add_project("example");
    fake.fault(
        "GET /project.all",
        &[Fault::Reject(502), Fault::Reject(503)],
    );
    assert_eq!(fake.client().list_projects().await.expect("list").len(), 1);
    fake.with(|state| assert_eq!(state.count("GET /project.all"), 3));
    fake.fault("GET /project.all", &[Fault::Reject(403)]);
    assert_eq!(
        fake.client().list_projects().await.expect_err("forbidden"),
        DokployError::Http(403)
    );
}

#[tokio::test]
async fn errors_and_debug_output_never_contain_the_api_key() {
    let fake = Fake::start().await;
    let config = fake.config();
    assert!(!format!("{config:?}").contains(common::API_KEY));
    let mut wrong = config.clone();
    wrong.api_key = "wrong-placeholder".to_owned();
    let client = fast(
        Dokploy::new(HttpTransport::new(wrong)).with_ledger(Arc::new(MemoryLedger::default())),
    );
    let error = client.list_projects().await.expect_err("unauthorized");
    assert_eq!(error, DokployError::Http(401));
    assert!(!error.to_string().contains("placeholder"));
}

#[tokio::test]
async fn private_remote_addresses_are_refused_before_sending() {
    let config = mso_infra::dokploy::DokployConfig::new("http://10.0.0.5:3000/api", "x");
    let client = fast(Dokploy::new(HttpTransport::new(config)));
    assert_eq!(
        client.list_projects().await.expect_err("refused"),
        DokployError::AddressRefused
    );
}

#[tokio::test]
async fn accepted_deploy_survives_a_failed_status_read() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    let key = Some("release-read-failed");
    fake.fault("GET /deployment.all", &[Fault::Pass, Fault::Reject(403)]);
    let first = client.deploy(&app, key).await.expect("accepted");
    assert!(first.redeploy_queued);
    assert!(first.deployment_id.is_none());
    assert!(client.deploy(&app, key).await.expect("replay").replayed);
    fake.with(|state| assert_eq!(state.count(DEPLOY), 1));
}

#[tokio::test]
async fn failed_reconciliation_never_drops_a_pending_key() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    let key = Some("release-check-again");
    fake.fault(DEPLOY, &[Fault::ApplyThen(502)]);
    fake.fault(
        "GET /deployment.all",
        &[Fault::Pass, Fault::Reject(403), Fault::Reject(403)],
    );
    for _ in 0..2 {
        assert_eq!(
            client.deploy(&app, key).await,
            Err(DokployError::Ambiguous("deploy"))
        );
    }
    let outcome = client.deploy(&app, key).await.expect("reconcile");
    assert!(outcome.deployment_id.is_some());
    fake.with(|state| assert_eq!(state.count(DEPLOY), 1));
}

#[tokio::test]
async fn missing_row_after_an_ambiguous_send_does_not_authorize_another_post() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    fake.fault(DEPLOY, &[Fault::Reject(502)]);
    for _ in 0..2 {
        assert_eq!(
            client.deploy(&app, Some("release-late")).await,
            Err(DokployError::Ambiguous("deploy"))
        );
    }
    fake.with(|state| assert_eq!(state.count(DEPLOY), 1));
}

#[tokio::test]
async fn inferred_env_keys_do_not_suppress_a_rollback() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    for value in ["one", "two", "one"] {
        let outcome = client
            .upsert_public_build_env(&EnvSpec {
                application_id: app.clone(),
                key: "VITE_X".to_owned(),
                value: value.to_owned(),
                redeploy: None,
                idempotency_key: None,
            })
            .await
            .expect("upsert");
        assert!(outcome.changed && !outcome.replayed);
    }
    fake.with(|state| {
        let row = state.application(&app);
        for field in ["env", "buildArgs"] {
            assert_eq!(row[field].as_str().unwrap().trim(), "VITE_X=one");
        }
        assert_eq!(state.count("POST /application.saveEnvironment"), 3);
        assert_eq!(state.deployments_for(&app), 3);
    });
}

#[tokio::test]
async fn ambiguous_env_deploy_waits_for_the_late_row() {
    let fake = Fake::start().await;
    let app = app_fixture(&fake);
    let client = fake.client();
    let spec = EnvSpec {
        application_id: app.clone(),
        key: "VITE_X".to_owned(),
        value: "one".to_owned(),
        redeploy: None,
        idempotency_key: None,
    };
    fake.fault(DEPLOY, &[Fault::Reject(502)]);
    for _ in 0..2 {
        assert_eq!(
            client.upsert_public_build_env(&spec).await,
            Err(DokployError::Ambiguous("deploy"))
        );
    }
    fake.with(|state| {
        state.deployments.push(json!({
            "deploymentId": "deploy_late0001",
            "applicationId": app,
            "status": "running"
        }));
    });
    let result = client.upsert_public_build_env(&spec).await.expect("resume");
    assert!(result.resumed && result.redeploy_queued && !result.changed);
    fake.with(|state| {
        assert_eq!(state.count(DEPLOY), 1);
        assert_eq!(state.count("POST /application.saveEnvironment"), 1);
    });
}

#[tokio::test]
async fn restoring_a_github_source_invalidates_the_inferred_recovery_result() {
    let fake = Fake::start().await;
    let project = fake.add_project("example");
    let env = fake.add_environment(&project);
    let app = fake.add_application(
        &env,
        "game",
        json!({ "owner": "example-org", "repository": "example-app", "branch": "main" }),
    );
    let client = fake.client();
    for _ in 0..2 {
        fake.with(|state| state.applications[0]["sourceType"] = json!("github"));
        let result = client
            .recover_github_to_https_git(&app, None)
            .await
            .expect("recover");
        assert!(!result.replayed);
    }
    fake.with(|state| {
        assert_eq!(state.count("POST /application.saveGitProvider"), 2);
        assert_eq!(state.count(DEPLOY), 2);
    });
}
