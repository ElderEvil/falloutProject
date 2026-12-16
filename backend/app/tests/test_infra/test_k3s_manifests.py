"""Guards that the checked-in k3s manifests match the deployment contract."""

from __future__ import annotations

from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[4]
K3S_DIR = REPO_ROOT / "deployment" / "k3s"


def _load(name: str) -> dict:
    return yaml.safe_load((K3S_DIR / name).read_text(encoding="utf-8"))


def _container(manifest: dict) -> dict:
    return manifest["spec"]["template"]["spec"]["containers"][0]


def _pod_specs() -> list[tuple[str, dict]]:
    specs: list[tuple[str, dict]] = []
    for path in sorted(K3S_DIR.glob("*.yaml")):
        for document in yaml.safe_load_all(path.read_text(encoding="utf-8")):
            if not isinstance(document, dict):
                continue
            if document.get("kind") in {"Deployment", "StatefulSet", "DaemonSet", "Job"}:
                specs.append((path.name, document["spec"]["template"]["spec"]))
            elif document.get("kind") == "CronJob":
                specs.append((path.name, document["spec"]["jobTemplate"]["spec"]["template"]["spec"]))
    return specs


def test_backend_uses_a_dependency_readiness_probe_and_a_light_liveness_probe() -> None:
    container = _container(_load("backend-deployment.yaml"))

    assert container["livenessProbe"]["httpGet"]["path"] == "/healthcheck"
    assert container["readinessProbe"]["httpGet"]["path"] == "/readiness"
    assert "fo-shelter-be" in container["image"]
    assert container["envFrom"] == [
        {"secretRef": {"name": "backend-env"}},
        {"secretRef": {"name": "rustfs-credentials"}},
    ]


def test_frontend_uses_the_release_image_baseline() -> None:
    container = _container(_load("frontend-deployment.yaml"))

    assert "fo-shelter-fe" in container["image"]


def test_frontend_and_postgres_declare_probes_and_resource_budgets() -> None:
    for name in ("frontend-deployment.yaml", "postgres-deployment.yaml"):
        container = _container(_load(name))

        assert "readinessProbe" in container, name
        assert "livenessProbe" in container, name
        assert container["resources"]["requests"]["memory"], name
        assert container["resources"]["limits"]["memory"], name


def test_worker_manifest_matches_the_release_deployment_contract() -> None:
    manifest = _load("dramatiq-worker-deployment.yaml")
    container = _container(manifest)

    assert manifest["metadata"]["name"] == "dramatiq-worker"
    assert manifest["spec"]["replicas"] == 1
    assert manifest["spec"]["strategy"] == {"type": "Recreate"}
    assert container["name"] == "dramatiq-worker"
    assert "fo-shelter-be" in container["image"]
    assert container["envFrom"] == [
        {"secretRef": {"name": "backend-env"}},
        {"secretRef": {"name": "rustfs-credentials"}},
    ]
    assert container["env"][0]["name"] == "ENVIRONMENT"
    assert any(env["name"] == "FALLOUT_WORKER" and env["value"] == "1" for env in container["env"])

    command = " ".join([*container["command"], *container["args"]])
    assert "periodiq app.core.dramatiq app.api.tasks" in command
    assert "dramatiq --processes" in command
    assert "DRAMATIQ_PROCESSES" in command
    # Three processes: the vault tick is CPU-bound with one GIL per process (#1134).
    assert any(env["name"] == "DRAMATIQ_PROCESSES" and env["value"] == "3" for env in container["env"])
    # Two connections per pool left no headroom: ticks timed out waiting on lock_for_update. Three keeps a spare
    # and fits the budget with three processes (3 + 15 + 3*8*3 = 90 < 100).
    assert any(env["name"] == "TASK_DB_POOL_SIZE" and env["value"] == "3" for env in container["env"])


def test_exactly_one_workload_invokes_the_periodiq_scheduler() -> None:
    invokers: list[tuple[str, str, str]] = []
    for filename, pod_spec in _pod_specs():
        for container in [*pod_spec.get("initContainers", []), *pod_spec.get("containers", [])]:
            command = " ".join([*container.get("command", []), *container.get("args", [])])
            if "periodiq" in command:
                invokers.append((filename, container["name"], command))

    assert len(invokers) == 1, f"expected exactly one Periodiq invoker, got {invokers}"
    filename, container_name, command = invokers[0]
    assert filename == "dramatiq-worker-deployment.yaml"
    assert container_name == "dramatiq-worker"
    assert command.count("periodiq app.core.dramatiq app.api.tasks") == 1
    assert "periodiq --processes" not in command


def test_postgres_observability_config_is_pinned() -> None:
    manifest = _load("postgres-deployment.yaml")
    container = _container(manifest)

    assert container["image"] == "postgres:18-alpine"
    assert any(mount["mountPath"] == "/var/lib/postgresql" for mount in container["volumeMounts"])
    args = " ".join(container["args"])
    assert "pg_stat_statements,auto_explain" in args
    assert "track_io_timing=on" in args
    assert "auto_explain.log_min_duration=200ms" in args
    assert "pg_stat_statements.track=all" in args


def test_image_cleanup_job_is_privileged_and_keeps_two_releases() -> None:
    job = _load("image-cleanup-job.yaml")
    pod = job["spec"]["template"]["spec"]
    container = pod["containers"][0]

    assert job["spec"]["backoffLimit"] == 2
    assert job["spec"]["activeDeadlineSeconds"] == 600
    assert pod["automountServiceAccountToken"] is False
    assert pod["restartPolicy"] == "Never"
    assert container["securityContext"] == {"privileged": True, "runAsUser": 0}
    assert any(env["name"] == "KEEP_RELEASES" and env["value"] == "2" for env in container["env"])
    assert any(volume["hostPath"]["path"] == "/" for volume in pod["volumes"])

    script = " ".join([*container["command"], *container["args"]])
    assert "set -euo pipefail" in script
    assert "fo-shelter-be" in script
    assert "fo-shelter-fe" in script
    assert "LC_ALL=C sort -V" in script
    assert "tail -n" in script
    assert "userSpecifiedImage" in script
    assert "crictl rmi" in script
    assert "--prune" not in script


def test_traefik_preserves_client_ip_without_trusting_forwarded_headers() -> None:
    config = _load("traefik-config.yaml")
    values = yaml.safe_load(config["spec"]["valuesContent"])
    websecure = values["ports"]["websecure"]

    assert values["service"]["spec"]["externalTrafficPolicy"] == "Local"
    assert websecure["forwardedHeaders"]["trustedIPs"] == []
    assert "proxyProtocol" not in websecure


def test_service_manifest_matches_live_names_and_ingress() -> None:
    documents = [document for document in yaml.safe_load_all((K3S_DIR / "services.yaml").read_text()) if document]
    services = {document["metadata"]["name"]: document for document in documents}

    assert set(services) == {"backend-service", "frontend-service", "postgres-service"}
    assert all(service["spec"]["type"] == "ClusterIP" for service in services.values())
    assert services["backend-service"]["spec"]["ports"][0]["port"] == 8000
    assert services["frontend-service"]["spec"]["ports"][0]["port"] == 3000
    assert services["postgres-service"]["spec"]["ports"][0]["port"] == 5432

    deployments = {
        "backend-service": "backend-deployment.yaml",
        "frontend-service": "frontend-deployment.yaml",
        "postgres-service": "postgres-deployment.yaml",
    }
    for service_name, filename in deployments.items():
        deployment = _load(filename)
        pod_labels = deployment["spec"]["template"]["metadata"]["labels"]
        assert services[service_name]["spec"]["selector"].items() <= pod_labels.items()

    ingress = _load("ingress.yaml")
    backend_names = {
        path["backend"]["service"]["name"] for rule in ingress["spec"]["rules"] for path in rule["http"]["paths"]
    }
    assert backend_names == {"backend-service", "frontend-service"}
