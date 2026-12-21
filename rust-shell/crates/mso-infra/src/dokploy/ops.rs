//! Dokploy operations, one per `dokploy.*` integration operation in
//! `lib/infra/connection-dispatch.ts`, written so that calling them again is safe.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::client::{array, obj, query_value, text, CallError, Dokploy};
use super::error::DokployError;
use super::ledger::{now_secs, Entry};
use super::policy::OpKind;
use super::transport::{ApiRequest, Transport};
use super::validate::{self, upsert_public_env_text};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub project_id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Application {
    pub project_id: String,
    pub environment_id: String,
    pub environment: String,
    pub application_id: String,
    pub name: String,
    pub app_name: String,
    pub status: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deployment {
    pub deployment_id: String,
    pub status: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectOutcome {
    pub project_id: String,
    pub name: String,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeployOutcome {
    pub application_id: String,
    pub redeploy_queued: bool,
    /// The deployment that this call started, when Dokploy already lists it.
    pub deployment_id: Option<String>,
    /// True when the answer came from the idempotency ledger and nothing was sent.
    pub replayed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvSpec {
    pub application_id: String,
    pub key: String,
    pub value: String,
    /// Queue a deploy after a change. Defaults to true, as the MCP tool does today.
    pub redeploy: Option<bool>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvOutcome {
    pub application_id: String,
    pub key: String,
    pub changed: bool,
    pub redeploy_queued: bool,
    pub deployment_id: Option<String>,
    /// True when an earlier call saved the value but its deploy was not confirmed, and this
    /// call finished that deploy.
    pub resumed: bool,
    pub replayed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverOutcome {
    pub application_id: String,
    pub source_type: String,
    pub custom_git_url: String,
    pub branch: String,
    pub redeploy_queued: bool,
    pub deployment_id: Option<String>,
    /// True when the application already used the HTTPS Git source.
    pub already_git: bool,
    pub replayed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerfileOutcome {
    pub application_id: String,
    pub build_type: String,
    pub dockerfile: String,
    pub docker_context_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DomainSpec {
    pub application_id: String,
    pub host: String,
    pub port: u32,
    pub https: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainOutcome {
    pub application_id: String,
    pub domain_id: String,
    pub host: String,
    pub port: u32,
    pub https: bool,
    pub created: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GithubAppSpec {
    pub project_id: String,
    pub name: String,
    pub github_id: String,
    pub owner: String,
    pub repository: String,
    pub branch: String,
    pub build_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubAppOutcome {
    pub project_id: String,
    pub environment_id: String,
    pub application_id: String,
    pub name: String,
    pub source_type: String,
    pub owner: String,
    pub repository: String,
    pub branch: String,
    pub build_path: String,
    pub created: bool,
}

/// Natural keys used to find an object again after an ambiguous create.
enum Finder<'a> {
    Project {
        name: &'a str,
    },
    Environment {
        project_id: &'a str,
    },
    Application {
        project_id: &'a str,
        name: &'a str,
    },
    Domain {
        application_id: &'a str,
        host: &'a str,
    },
}

impl Finder<'_> {
    fn label(&self) -> &'static str {
        match self {
            Self::Project { .. } => "project",
            Self::Environment { .. } => "environment",
            Self::Application { .. } => "application",
            Self::Domain { .. } => "domain",
        }
    }
}

/// Caller-supplied idempotency key: `^[A-Za-z0-9._:-]{8,128}$`.
fn caller_key(value: Option<&str>) -> Result<Option<String>, DokployError> {
    match value.map(str::trim).filter(|key| !key.is_empty()) {
        None => Ok(None),
        Some(key)
            if (8..=128).contains(&key.len())
                && key
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-')) =>
        {
            Ok(Some(key.to_owned()))
        }
        Some(_) => Err(DokployError::Invalid("idempotency key")),
    }
}

/// FNV-1a, enough to tell values apart in a ledger key without storing the value.
fn fingerprint(value: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in value.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn replay<O: for<'de> Deserialize<'de>>(result: Value) -> Result<O, DokployError> {
    serde_json::from_value(result)
        .map_err(|_| DokployError::Ledger("entry has an unexpected shape"))
}

impl<T: Transport> Dokploy<T> {
    // ---------------------------------------------------------------- reads

    pub async fn list_projects(&self) -> Result<Vec<Project>, DokployError> {
        let rows = self
            .call_definite(OpKind::Read, ApiRequest::get("/project.all"))
            .await?;
        Ok(array(&rows, "project.all")?
            .iter()
            .map(|row| {
                let row = obj(row);
                Project {
                    project_id: text(row, &["projectId", "id"]),
                    name: text(row, &["name"]),
                }
            })
            .filter(|row| !row.project_id.is_empty() && !row.name.is_empty())
            .collect())
    }

    async fn environments(&self, project_id: &str) -> Result<Vec<Value>, DokployError> {
        let payload = self
            .call_definite(
                OpKind::Read,
                ApiRequest::get(format!(
                    "/environment.byProjectId?projectId={}",
                    query_value(project_id)
                )),
            )
            .await?;
        Ok(payload.as_array().cloned().unwrap_or_default())
    }

    pub async fn list_applications(
        &self,
        project_id: &str,
    ) -> Result<Vec<Application>, DokployError> {
        let id = validate::dokploy_id(project_id, "project id")?;
        let mut rows = Vec::new();
        for item in self.environments(&id).await? {
            let environment = obj(&item);
            let environment_id = text(environment, &["environmentId", "id"]);
            let environment_name = text(environment, &["name"]);
            let Some(apps) = environment.get("applications").and_then(Value::as_array) else {
                continue;
            };
            for raw in apps {
                let app = obj(raw);
                let application_id = text(app, &["applicationId", "id"]);
                if application_id.is_empty() {
                    continue;
                }
                rows.push(Application {
                    project_id: id.clone(),
                    environment_id: environment_id.clone(),
                    environment: environment_name.clone(),
                    application_id,
                    name: text(app, &["name"]),
                    app_name: text(app, &["appName"]),
                    status: app
                        .get("applicationStatus")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                });
            }
        }
        Ok(rows)
    }

    /// Up to 50 deployments, newest first as Dokploy returns them.
    pub async fn list_deployments(
        &self,
        application_id: &str,
    ) -> Result<Vec<Deployment>, DokployError> {
        let id = validate::dokploy_id(application_id, "application id")?;
        let payload = self
            .call_definite(
                OpKind::Read,
                ApiRequest::get(format!(
                    "/deployment.all?applicationId={}",
                    query_value(&id)
                )),
            )
            .await?;
        Ok(array(&payload, "deployment.all")?
            .iter()
            .take(50)
            .map(|raw| {
                let row = obj(raw);
                Deployment {
                    deployment_id: text(row, &["deploymentId", "id"]),
                    status: row.get("status").and_then(Value::as_str).map(str::to_owned),
                    created_at: text(row, &["createdAt", "created_at"]),
                }
            })
            .filter(|row| !row.deployment_id.is_empty())
            .collect())
    }

    async fn deployment_ids(&self, application_id: &str) -> Result<Vec<String>, DokployError> {
        Ok(self
            .list_deployments(application_id)
            .await?
            .into_iter()
            .map(|row| row.deployment_id)
            .collect())
    }

    async fn read_application(
        &self,
        application_id: &str,
    ) -> Result<serde_json::Map<String, Value>, DokployError> {
        let payload = self
            .call_definite(
                OpKind::Read,
                ApiRequest::get(format!(
                    "/application.one?applicationId={}",
                    query_value(application_id)
                )),
            )
            .await?;
        Ok(obj(&payload).clone())
    }

    async fn domains(
        &self,
        application_id: &str,
    ) -> Result<Vec<serde_json::Map<String, Value>>, DokployError> {
        let payload = self
            .call_definite(
                OpKind::Read,
                ApiRequest::get(format!(
                    "/domain.byApplicationId?applicationId={}",
                    query_value(application_id)
                )),
            )
            .await?;
        Ok(payload
            .as_array()
            .map(|rows| rows.iter().map(|row| obj(row).clone()).collect())
            .unwrap_or_default())
    }

    async fn find(&self, finder: &Finder<'_>) -> Result<Vec<String>, DokployError> {
        Ok(match finder {
            Finder::Project { name } => self
                .list_projects()
                .await?
                .into_iter()
                .filter(|row| row.name == *name)
                .map(|row| row.project_id)
                .collect(),
            Finder::Environment { project_id } => {
                let environments = self.environments(project_id).await?;
                let rows: Vec<&serde_json::Map<String, Value>> =
                    environments.iter().map(obj).collect();
                let pick = rows
                    .iter()
                    .find(|row| row.get("isDefault") == Some(&Value::Bool(true)))
                    .or_else(|| {
                        rows.iter()
                            .find(|row| text(row, &["name"]).eq_ignore_ascii_case("production"))
                    })
                    .or_else(|| rows.first());
                pick.map(|row| text(row, &["environmentId", "id"]))
                    .filter(|id| !id.is_empty())
                    .into_iter()
                    .collect()
            }
            Finder::Application { project_id, name } => self
                .list_applications(project_id)
                .await?
                .into_iter()
                .filter(|row| row.name == *name || row.app_name == *name)
                .map(|row| row.application_id)
                .collect(),
            Finder::Domain {
                application_id,
                host,
            } => self
                .domains(application_id)
                .await?
                .iter()
                .filter(|row| text(row, &["host"]).to_ascii_lowercase() == *host)
                .map(|row| text(row, &["domainId", "id"]))
                .collect(),
        })
    }

    // ---------------------------------------------------------------- create helper

    /// Find the object by its natural key; create it only when absent. After a create
    /// that answered ambiguously, read Dokploy back instead of creating again.
    async fn ensure_one(
        &self,
        finder: Finder<'_>,
        create: ApiRequest,
    ) -> Result<(String, bool), DokployError> {
        let kind = finder.label();
        let existing = self.find(&finder).await?;
        match existing.len() {
            0 => {}
            1 => return Ok((existing[0].clone(), false)),
            _ => {
                return Err(DokployError::Duplicate {
                    kind,
                    ids: existing,
                })
            }
        }
        let answered = match self.call(OpKind::Create, create).await {
            Ok(_) => true,
            Err(CallError::Ambiguous) => false,
            Err(CallError::Definite(error)) => return Err(error),
        };
        for poll in 0..=self.reconcile.polls {
            if poll > 0 {
                self.pause().await;
            }
            let found = self.find(&finder).await?;
            match found.len() {
                0 => continue,
                1 => return Ok((found[0].clone(), true)),
                _ => return Err(DokployError::Duplicate { kind, ids: found }),
            }
        }
        Err(if answered {
            DokployError::Unverified(match kind {
                "project" => "project create",
                "environment" => "environment create",
                "application" => "application create",
                _ => "domain create",
            })
        } else {
            DokployError::Ambiguous(match kind {
                "project" => "project create",
                "environment" => "environment create",
                "application" => "application create",
                _ => "domain create",
            })
        })
    }

    // ---------------------------------------------------------------- deploy core

    async fn find_new_deployment(
        &self,
        application_id: &str,
        baseline: &[String],
        polls: u32,
    ) -> Result<Option<String>, DokployError> {
        for poll in 0..=polls {
            if poll > 0 {
                self.pause().await;
            }
            let ids = self.deployment_ids(application_id).await?;
            if let Some(id) = ids.into_iter().find(|id| !baseline.contains(id)) {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }

    /// A failed read or an empty list cannot establish that a POST was rejected.
    async fn reconcile_deploy(
        &self,
        application_id: &str,
        baseline: &[String],
    ) -> Result<String, DokployError> {
        match self
            .find_new_deployment(application_id, baseline, self.reconcile.polls)
            .await
        {
            Ok(Some(id)) => Ok(id),
            Ok(None) | Err(_) => Err(DokployError::Ambiguous("deploy")),
        }
    }

    /// Send one deploy. The caller holds the application lock. `baseline` is the list of
    /// deployment ids from before the intent started. Never sends twice on its own: an
    /// ambiguous answer is checked against Dokploy and, when no new deployment shows up,
    /// reported as [`DokployError::Ambiguous`].
    async fn send_deploy(
        &self,
        application_id: &str,
        baseline: &[String],
    ) -> Result<Option<String>, DokployError> {
        match self
            .call(
                OpKind::Trigger,
                ApiRequest::post(
                    "/application.deploy",
                    json!({ "applicationId": application_id }),
                ),
            )
            .await
        {
            // A 2xx confirms the queue accepted the deploy. The id is optional.
            Ok(_) => Ok(self
                .find_new_deployment(application_id, baseline, 0)
                .await
                .unwrap_or_default()),
            Err(CallError::Definite(error)) => Err(error),
            Err(CallError::Ambiguous) => self
                .reconcile_deploy(application_id, baseline)
                .await
                .map(Some),
        }
    }

    /// Deploy for a ledger intent, resuming a pending one. The caller holds the lock.
    /// An ambiguous send can only be reconciled. A definite refusal permits a new send.
    async fn deploy_for_intent(
        &self,
        ledger_key: &str,
        application_id: &str,
    ) -> Result<(Option<String>, bool), DokployError> {
        let entry = self.ledger.get(ledger_key)?;
        if let Some(Entry::DeployPending {
            baseline,
            sent: true,
            ..
        }) = &entry
        {
            let id = self.reconcile_deploy(application_id, baseline).await?;
            return Ok((Some(id), true));
        }
        let resumed = matches!(entry, Some(Entry::DeployPending { .. }));
        let baseline = self.deployment_ids(application_id).await?;
        self.ledger.put(
            ledger_key,
            Entry::DeployPending {
                application_id: application_id.to_owned(),
                baseline: baseline.clone(),
                sent: true,
                at: now_secs(),
            },
        )?;
        match self.send_deploy(application_id, &baseline).await {
            Ok(id) => Ok((id, resumed)),
            Err(error @ DokployError::Ambiguous(_)) => Err(error),
            Err(error) => {
                self.ledger.put(
                    ledger_key,
                    Entry::DeployPending {
                        application_id: application_id.to_owned(),
                        baseline,
                        sent: false,
                        at: now_secs(),
                    },
                )?;
                Err(error)
            }
        }
    }

    fn finish<O: Serialize>(&self, ledger_key: &str, outcome: &O) -> Result<(), DokployError> {
        let result = serde_json::to_value(outcome)
            .map_err(|_| DokployError::Ledger("could not be encoded"))?;
        self.ledger.put(
            ledger_key,
            Entry::Done {
                result,
                at: now_secs(),
            },
        )
    }

    fn done<O: for<'de> Deserialize<'de>>(
        &self,
        ledger_key: &str,
    ) -> Result<Option<O>, DokployError> {
        match self.ledger.get(ledger_key)? {
            Some(Entry::Done { result, .. }) => replay(result).map(Some),
            _ => Ok(None),
        }
    }

    // ---------------------------------------------------------------- operations

    /// `dokploy.application.deploy`. With an idempotency key, a repeat returns the first
    /// result. Without one, the client still never sends the deploy twice by itself, and
    /// two calls for the same application run one after the other.
    pub async fn deploy(
        &self,
        application_id: &str,
        idempotency_key: Option<&str>,
    ) -> Result<DeployOutcome, DokployError> {
        let id = validate::dokploy_id(application_id, "application id")?;
        let key = caller_key(idempotency_key)?;
        let _lock = self.locks.acquire(&format!("app:{id}")).await;
        let Some(key) = key else {
            let baseline = self.deployment_ids(&id).await?;
            let deployment_id = self.send_deploy(&id, &baseline).await?;
            return Ok(DeployOutcome {
                application_id: id,
                redeploy_queued: true,
                deployment_id,
                replayed: false,
            });
        };
        let ledger_key = format!("deploy:{id}:{key}");
        if let Some(mut outcome) = self.done::<DeployOutcome>(&ledger_key)? {
            outcome.replayed = true;
            return Ok(outcome);
        }
        let (deployment_id, _) = self.deploy_for_intent(&ledger_key, &id).await?;
        let outcome = DeployOutcome {
            application_id: id,
            redeploy_queued: true,
            deployment_id,
            replayed: false,
        };
        self.finish(&ledger_key, &outcome)?;
        Ok(outcome)
    }

    /// `dokploy.project.ensure`.
    pub async fn ensure_project(&self, name: &str) -> Result<ProjectOutcome, DokployError> {
        let clean = validate::resource_name(name, "project name")?;
        let _lock = self.locks.acquire(&format!("project-name:{clean}")).await;
        let (project_id, created) = self
            .ensure_one(
                Finder::Project { name: &clean },
                ApiRequest::post("/project.create", json!({ "name": clean })),
            )
            .await?;
        Ok(ProjectOutcome {
            project_id,
            name: clean,
            created,
        })
    }

    /// `dokploy.application.publicEnv.upsert`. The ledger key comes from the caller's key,
    /// or from the application, variable and value, so repeating the same change after a
    /// lost deploy finishes that deploy instead of reporting "unchanged".
    pub async fn upsert_public_build_env(
        &self,
        spec: &EnvSpec,
    ) -> Result<EnvOutcome, DokployError> {
        let id = validate::dokploy_id(&spec.application_id, "application id")?;
        let key_name = spec.key.trim().to_owned();
        // Validate the key and value before anything is read or sent.
        upsert_public_env_text("", &key_name, &spec.value)?;
        let redeploy = spec.redeploy.unwrap_or(true);
        let key = caller_key(spec.idempotency_key.as_deref())?;
        let ledger_key = match &key {
            Some(key) => format!("env:{id}:{key}"),
            None => format!(
                "env-auto:{id}:{key_name}:{redeploy}:{}",
                fingerprint(&spec.value)
            ),
        };
        let _lock = self.locks.acquire(&format!("app:{id}")).await;
        let entry = self.ledger.get(&ledger_key)?;
        let pending = matches!(entry, Some(Entry::DeployPending { .. }));
        let cached = match entry {
            Some(Entry::Done { result, .. }) => {
                let mut outcome = replay::<EnvOutcome>(result)?;
                outcome.replayed = true;
                if key.is_some() {
                    return Ok(outcome);
                }
                Some(outcome)
            }
            _ => None,
        };

        let before = self.read_application(&id).await?;
        let source_env = before.get("env").and_then(Value::as_str).unwrap_or("");
        let source_args = before
            .get("buildArgs")
            .and_then(Value::as_str)
            .unwrap_or("");
        let (next_env, env_changed) = upsert_public_env_text(source_env, &key_name, &spec.value)?;
        let (next_args, args_changed) =
            upsert_public_env_text(source_args, &key_name, &spec.value)?;
        let changed = env_changed || args_changed;
        if !changed && !pending {
            // An inferred key can recur after a rollback. Both live values must match.
            if let Some(outcome) = cached {
                return Ok(outcome);
            }
            return Ok(EnvOutcome {
                application_id: id,
                key: key_name,
                changed: false,
                redeploy_queued: false,
                deployment_id: None,
                resumed: false,
                replayed: false,
            });
        }
        if changed {
            if redeploy && !pending {
                // Record the intent before the save, so a save that lands and a deploy that
                // gets lost are both visible to the next identical call.
                self.ledger.put(
                    &ledger_key,
                    Entry::DeployPending {
                        application_id: id.clone(),
                        baseline: Vec::new(),
                        sent: false,
                        at: now_secs(),
                    },
                )?;
            }
            self.call_definite(
                OpKind::Converge,
                ApiRequest::post(
                    "/application.saveEnvironment",
                    json!({
                        "applicationId": id,
                        "env": next_env,
                        "buildArgs": next_args,
                        "buildSecrets": before.get("buildSecrets").and_then(Value::as_str),
                        "createEnvFile": before.get("createEnvFile") == Some(&Value::Bool(true)),
                    }),
                ),
            )
            .await?;
            let after = self.read_application(&id).await?;
            let verified_env = upsert_public_env_text(
                after.get("env").and_then(Value::as_str).unwrap_or(""),
                &key_name,
                &spec.value,
            )?;
            let verified_args = upsert_public_env_text(
                after.get("buildArgs").and_then(Value::as_str).unwrap_or(""),
                &key_name,
                &spec.value,
            )?;
            if verified_env.1 || verified_args.1 {
                return Err(DokployError::Unverified("public build environment update"));
            }
        }
        if !redeploy {
            let outcome = EnvOutcome {
                application_id: id,
                key: key_name,
                changed,
                redeploy_queued: false,
                deployment_id: None,
                resumed: false,
                replayed: false,
            };
            self.finish(&ledger_key, &outcome)?;
            return Ok(outcome);
        }
        let (deployment_id, _) = self.deploy_for_intent(&ledger_key, &id).await?;
        let outcome = EnvOutcome {
            application_id: id,
            key: key_name,
            changed,
            redeploy_queued: true,
            deployment_id,
            resumed: pending,
            replayed: false,
        };
        self.finish(&ledger_key, &outcome)?;
        Ok(outcome)
    }

    /// `dokploy.git.recover`: move a public GitHub source to plain HTTPS Git and deploy.
    /// An application that already uses the HTTPS Git URL is not changed again.
    pub async fn recover_github_to_https_git(
        &self,
        application_id: &str,
        idempotency_key: Option<&str>,
    ) -> Result<RecoverOutcome, DokployError> {
        let id = validate::dokploy_id(application_id, "application id")?;
        let key = caller_key(idempotency_key)?;
        let _lock = self.locks.acquire(&format!("app:{id}")).await;
        let before = self.read_application(&id).await?;
        let source_type = text(&before, &["sourceType"]);
        let (custom_git_url, branch, already_git) = match source_type.as_str() {
            "github" => {
                let owner = text(&before, &["owner"]);
                let repository = text(&before, &["repository"]);
                let branch = before
                    .get("branch")
                    .and_then(Value::as_str)
                    .unwrap_or("main")
                    .to_owned();
                let build_path = before
                    .get("buildPath")
                    .and_then(Value::as_str)
                    .unwrap_or("/")
                    .to_owned();
                let owner_ok = (1..=100).contains(&owner.len()) && validate::git_part(&owner);
                if !owner_ok
                    || !validate::git_part(&repository)
                    || !validate::branch(&branch)
                    || !validate::build_path(&build_path)
                {
                    return Err(DokployError::Invalid("GitHub source metadata"));
                }
                (
                    format!("https://github.com/{owner}/{repository}.git"),
                    branch,
                    false,
                )
            }
            "git" => {
                let url = text(&before, &["customGitUrl"]);
                let branch = text(&before, &["customGitBranch"]);
                let recovered = url
                    .strip_prefix("https://github.com/")
                    .and_then(|rest| rest.strip_suffix(".git"))
                    .and_then(|rest| rest.split_once('/'))
                    .is_some_and(|(owner, repo)| {
                        validate::git_part(owner) && validate::git_part(repo)
                    });
                if !recovered || !validate::branch(&branch) {
                    return Err(DokployError::Invalid(
                        "application source (not a GitHub or recovered HTTPS Git source)",
                    ));
                }
                (url, branch, true)
            }
            _ => {
                return Err(DokployError::Invalid(
                    "application source (not using the GitHub source provider)",
                ))
            }
        };
        let ledger_key = match &key {
            Some(key) => format!("recover:{id}:{key}"),
            None => format!(
                "recover-auto:{id}:{}:{branch}",
                fingerprint(&custom_git_url)
            ),
        };
        if already_git || key.is_some() {
            if let Some(mut outcome) = self.done::<RecoverOutcome>(&ledger_key)? {
                outcome.replayed = true;
                return Ok(outcome);
            }
        }
        if !already_git {
            let watch_paths: Vec<Value> = before
                .get("watchPaths")
                .and_then(Value::as_array)
                .map(|paths| {
                    paths
                        .iter()
                        .filter(|path| path.is_string())
                        .take(50)
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            let build_path = before
                .get("buildPath")
                .and_then(Value::as_str)
                .unwrap_or("/");
            self.call_definite(
                OpKind::Converge,
                ApiRequest::post(
                    "/application.saveGitProvider",
                    json!({
                        "applicationId": id,
                        "customGitBuildPath": build_path,
                        "customGitUrl": custom_git_url,
                        "watchPaths": watch_paths,
                        "enableSubmodules": before.get("enableSubmodules") == Some(&Value::Bool(true)),
                        "customGitBranch": branch,
                        "customGitSSHKeyId": Value::Null,
                    }),
                ),
            )
            .await?;
            let after = self.read_application(&id).await?;
            if text(&after, &["sourceType"]) != "git"
                || text(&after, &["customGitUrl"]) != custom_git_url
                || text(&after, &["customGitBranch"]) != branch
            {
                return Err(DokployError::Unverified("HTTPS Git recovery"));
            }
        }
        let (deployment_id, _) = self.deploy_for_intent(&ledger_key, &id).await?;
        let outcome = RecoverOutcome {
            application_id: id,
            source_type: "git".to_owned(),
            custom_git_url,
            branch,
            redeploy_queued: true,
            deployment_id,
            already_git,
            replayed: false,
        };
        self.finish(&ledger_key, &outcome)?;
        Ok(outcome)
    }

    /// `dokploy.dockerfile`: a full-value save, safe to repeat.
    pub async fn configure_dockerfile_build(
        &self,
        application_id: &str,
        dockerfile: Option<&str>,
        docker_context_path: Option<&str>,
    ) -> Result<DockerfileOutcome, DokployError> {
        let id = validate::dokploy_id(application_id, "application id")?;
        let dockerfile = dockerfile.unwrap_or("Dockerfile").trim().to_owned();
        let context = match docker_context_path.unwrap_or(".").trim() {
            "" => ".".to_owned(),
            value => value.to_owned(),
        };
        if !validate::dockerfile_path(&dockerfile) {
            return Err(DokployError::Invalid("Dockerfile path"));
        }
        if !validate::docker_context_path(&context) {
            return Err(DokployError::Invalid("Docker context path"));
        }
        let _lock = self.locks.acquire(&format!("app:{id}")).await;
        self.call_definite(
            OpKind::Converge,
            ApiRequest::post(
                "/application.saveBuildType",
                json!({
                    "applicationId": id,
                    "buildType": "dockerfile",
                    "dockerfile": dockerfile,
                    "dockerContextPath": context,
                    "dockerBuildStage": Value::Null,
                    "herokuVersion": Value::Null,
                    "railpackVersion": Value::Null,
                }),
            ),
        )
        .await?;
        let after = self.read_application(&id).await?;
        let build_type = text(&after, &["buildType"]);
        if build_type != "dockerfile" {
            return Err(DokployError::Unverified("Dockerfile build type"));
        }
        Ok(DockerfileOutcome {
            application_id: id,
            build_type,
            dockerfile,
            docker_context_path: context,
        })
    }

    /// `dokploy.domain.ensure`.
    pub async fn ensure_domain(&self, spec: &DomainSpec) -> Result<DomainOutcome, DokployError> {
        let id = validate::dokploy_id(&spec.application_id, "application id")?;
        let host = spec.host.trim().to_ascii_lowercase();
        if !validate::host(&host) {
            return Err(DokployError::Invalid("domain host"));
        }
        if !(1..=65535).contains(&spec.port) {
            return Err(DokployError::Invalid("domain port"));
        }
        let certificate = if spec.https { "letsencrypt" } else { "none" };
        let _lock = self.locks.acquire(&format!("app:{id}")).await;
        let (domain_id, created) = self
            .ensure_one(
                Finder::Domain { application_id: &id, host: &host },
                ApiRequest::post(
                    "/domain.create",
                    json!({ "host": host, "port": spec.port, "https": spec.https, "applicationId": id, "certificateType": certificate }),
                ),
            )
            .await?;
        let current = self
            .domains(&id)
            .await?
            .into_iter()
            .find(|row| text(row, &["domainId", "id"]) == domain_id)
            .ok_or(DokployError::Unverified("domain"))?;
        let matches = |row: &serde_json::Map<String, Value>| {
            row.get("port")
                .and_then(Value::as_u64)
                .is_none_or(|port| port == u64::from(spec.port))
                && (row.get("https") == Some(&Value::Bool(true))) == spec.https
        };
        if !matches(&current) {
            self.call_definite(
                OpKind::Converge,
                ApiRequest::post(
                    "/domain.update",
                    json!({ "domainId": domain_id, "host": host, "port": spec.port, "https": spec.https, "certificateType": certificate }),
                ),
            )
            .await?;
            let verified = self
                .domains(&id)
                .await?
                .into_iter()
                .find(|row| text(row, &["domainId", "id"]) == domain_id);
            if !verified.as_ref().is_some_and(matches) {
                return Err(DokployError::Unverified("domain"));
            }
        }
        Ok(DomainOutcome {
            application_id: id,
            domain_id,
            host,
            port: spec.port,
            https: spec.https,
            created,
        })
    }

    /// `dokploy.application.ensureGithub`.
    pub async fn ensure_github_application(
        &self,
        spec: &GithubAppSpec,
    ) -> Result<GithubAppOutcome, DokployError> {
        let project_id = validate::dokploy_id(&spec.project_id, "project id")?;
        let github_id = validate::dokploy_id(&spec.github_id, "github id")?;
        let name = validate::resource_name(&spec.name, "application name")?;
        let owner = spec.owner.trim().to_owned();
        let repository = spec.repository.trim().to_owned();
        let branch = spec.branch.trim().to_owned();
        let build_path = match spec.build_path.as_deref().unwrap_or("/").trim() {
            "" => "/".to_owned(),
            value => value.to_owned(),
        };
        if !validate::git_part(&owner)
            || !validate::git_part(&repository)
            || !validate::branch(&branch)
            || !validate::build_path(&build_path)
        {
            return Err(DokployError::Invalid("GitHub source metadata"));
        }
        let provider = self
            .call_definite(
                OpKind::Read,
                ApiRequest::get(format!("/github.one?githubId={}", query_value(&github_id))),
            )
            .await?;
        if text(obj(&provider), &["githubId"]) != github_id {
            return Err(DokployError::Unverified("GitHub provider"));
        }
        let repositories = self
            .call_definite(
                OpKind::Read,
                ApiRequest::get(format!(
                    "/github.getGithubRepositories?githubId={}",
                    query_value(&github_id)
                )),
            )
            .await?;
        let accessible = array(&repositories, "github.getGithubRepositories")?
            .iter()
            .take(500)
            .any(|raw| {
                let row = obj(raw);
                let login = row
                    .get("owner")
                    .and_then(Value::as_object)
                    .map(|owner| text(owner, &["login"]))
                    .unwrap_or_else(|| text(row, &["owner"]));
                text(row, &["name"]) == repository && login == owner
            });
        if !accessible {
            return Err(DokployError::Invalid(
                "repository (not accessible through the selected GitHub provider)",
            ));
        }
        let _lock = self.locks.acquire(&format!("project:{project_id}")).await;
        let (environment_id, _) = self
            .ensure_one(
                Finder::Environment {
                    project_id: &project_id,
                },
                ApiRequest::post(
                    "/environment.create",
                    json!({ "name": "Production", "projectId": project_id }),
                ),
            )
            .await?;
        let (application_id, created) = self
            .ensure_one(
                Finder::Application { project_id: &project_id, name: &name },
                ApiRequest::post(
                    "/application.create",
                    json!({ "name": name, "environmentId": environment_id, "sourceType": "github" }),
                ),
            )
            .await?;
        let application_id = validate::dokploy_id(&application_id, "application id")?;
        self.call_definite(
            OpKind::Converge,
            ApiRequest::post(
                "/application.saveGithubProvider",
                json!({
                    "applicationId": application_id,
                    "repository": repository,
                    "owner": owner,
                    "buildPath": build_path,
                    "githubId": github_id,
                    "branch": branch,
                    "triggerType": "push",
                    "enableSubmodules": false,
                    "watchPaths": [],
                }),
            ),
        )
        .await?;
        let after = self.read_application(&application_id).await?;
        let source_type = text(&after, &["sourceType"]);
        if source_type != "github"
            || text(&after, &["githubId"]) != github_id
            || text(&after, &["owner"]) != owner
            || text(&after, &["repository"]) != repository
            || text(&after, &["branch"]) != branch
        {
            return Err(DokployError::Unverified("GitHub application source"));
        }
        let shown = text(&after, &["name"]);
        Ok(GithubAppOutcome {
            project_id,
            environment_id,
            application_id,
            name: if shown.is_empty() { name } else { shown },
            source_type,
            owner,
            repository,
            branch,
            build_path,
            created,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caller_keys_are_bounded() {
        assert_eq!(caller_key(None), Ok(None));
        assert_eq!(caller_key(Some("  ")), Ok(None));
        assert_eq!(
            caller_key(Some("release:2026-12-21")),
            Ok(Some("release:2026-12-21".to_owned()))
        );
        assert!(caller_key(Some("short")).is_err());
        assert!(caller_key(Some("has space in it")).is_err());
    }

    #[test]
    fn fingerprints_differ_by_value() {
        assert_ne!(
            fingerprint("https://a.example"),
            fingerprint("https://b.example")
        );
        assert_eq!(fingerprint("x").len(), 16);
    }
}
