# 0005. Secrets in 1Password, External Secrets Operator in Kubernetes

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

The old cluster used Sealed Secrets. The repo is public, and Sealed Secrets ciphertext plus its controller key is one more thing to back up and rotate. SOPS with age was the other candidate.

## Decision

1Password is the only secret store. Nothing secret lands in Git, not even encrypted.

- Kubernetes: External Secrets Operator with the 1Password SDK provider, `ClusterSecretStore` `onepassword`, vault "Infra", read-only service account "k8s: prod", `refreshInterval: 1h`.
- The service account token is the only bootstrap Secret; it is stored in 1Password "Infra" as `SA token k8s: prod`. Re-bootstrap: `docs/runbooks/k3s-prod.md`.
- Terraform and Ansible read secrets with `op run` / `op inject` or environment variables.
- Sealed Secrets keys and the k3s datastore contain plaintext secrets: they live only in 1Password, never on the NAS.

## Consequences

- Existing Kubernetes Secrets survive a 1Password outage; only refreshes fail.
- No extra key to back up, no ciphertext in the public repo.
- Sealed Secrets was removed with the legacy `dus-prod` cluster (phase 5, 2026-12-07).
