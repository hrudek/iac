# Add an app to the prod cluster

For a stateless or small stateful web app on the `prod` cluster (homebase). Conventions: [conventions.md](../conventions.md).

## 1. Generate the app directory

```sh
uvx cookiecutter -o kubernetes/apps templates/app \
  app_name=myapp docker_image=ghcr.io/owner/myapp initial_tag=1.2.3 container_port=8080
```

This creates `kubernetes/apps/myapp/` with:

| File | What |
|---|---|
| `application.yaml` | Argo CD Application: bjw-s `app-template` chart, values from this repo |
| `values.yaml` | chart values: image, resources, Service, Ingress on `<subdomain>.rudek.dev` (default `subdomain` = `app_name`) |
| `kustomization.yaml` | lets the cluster kustomization include the app |

The image must be multi-arch (homebase is arm64).

## 2. Secrets (optional)

Put the secret into 1Password vault **"Infra"** (never into Git). Add `kubernetes/apps/myapp/manifests/externalsecret.yaml`:

```yaml
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: myapp
  namespace: myapp
spec:
  refreshInterval: 1h
  secretStoreRef:
    kind: ClusterSecretStore
    name: onepassword
  target:
    name: myapp
    creationPolicy: Owner
  dataFrom:
    - extract:
        key: myapp-env   # 1Password item title; each field becomes a key
```

Add the directory as a third source in `application.yaml`:

```yaml
    - repoURL: https://github.com/hrudek/iac.git
      targetRevision: main
      path: kubernetes/apps/myapp/manifests
```

and use it in `values.yaml` (`envFrom: [{secretRef: {name: myapp}}]` under the container). A single key works like `kubernetes/apps/cloudflared`.

## 3. Storage (optional)

Use `local-path` (the default StorageClass) for state; it lives on homebase's SSD and the nightly backup CronJob copies it to the NAS. Add a `pvc.yaml` like `kubernetes/apps/mosquitto/pvc.yaml`, add it to the `include` list in `kubernetes/clusters/prod/app-volumes.yaml` (that Application deploys all app PVCs, separately from the app), and mount it with `persistence:` in `values.yaml`. Do not use NFS for databases.

## 4. DNS and TLS

- The Ingress uses Traefik (`10.8.10.90`) and cert-manager `letsencrypt-prod` (Cloudflare DNS-01).
- The template sets the host to `<subdomain>.rudek.dev`, but cert-manager's Cloudflare token currently covers only `beary.cloud`, so a `rudek.dev` certificate cannot be issued yet (pending, see the rebuild runbook). Until a `rudek.dev` token exists, edit both host lines in `values.yaml`, `ingress.app.hosts[0].host` and `ingress.app.tls[0].hosts[0]`, to `myapp.prod.beary.cloud`; LAN DNS already points `*.prod.beary.cloud` at `.90`. Use the same host in the `curl` check in step 6.
- For a LAN name other than `*.prod.beary.cloud`, add the record to **both** `kubernetes/platform/coredns/values.yaml` and `kubernetes/platform/coredns/Corefile.lan` (devbox secondary), then re-run the devbox playbook (`ansible/README.md`) so the devbox CoreDNS picks up the new Corefile.

## 5. Enable it

Add the app to `kubernetes/clusters/prod/kustomization.yaml`:

```yaml
  - ../../apps/myapp
```

Record it in `inventory/services.yaml` (`runs_on: prod`, `source: kubernetes/apps/myapp`, URLs).

## 6. Check and ship

```sh
mise run check
git switch -c feat/myapp && git add -A && git commit -m "feat(apps): add myapp"
gh pr create
```

After merge, Argo CD syncs `main` within a few minutes. Verify:

```sh
export KUBECONFIG=~/.kube/config-prod
kubectl -n argocd get application myapp
kubectl -n myapp get pods,ingress
curl -sI https://myapp.prod.beary.cloud | head -1   # or myapp.rudek.dev once its certificate works
```

## Remove an app

The `root` Application self-heals, so deleting the child Application by hand does not work: root recreates it from Git. The template's Application has no `resources-finalizer.argocd.argoproj.io` finalizer, so a plain prune would also leave the workload running.

1. Back up PVCs with data.
2. Add the finalizer to the child Application, so that pruning it deletes its resources too:

   ```sh
   kubectl -n argocd patch application myapp --type merge \
     -p '{"metadata":{"finalizers":["resources-finalizer.argocd.argoproj.io"]}}'
   ```

3. In one commit, remove the line from `kubernetes/clusters/prod/kustomization.yaml`, remove the app's `pvc.yaml` from the `include` list in `kubernetes/clusters/prod/app-volumes.yaml` (if it has one), delete `kubernetes/apps/myapp/` and its entry in `inventory/services.yaml`. Merge it; root prunes the child Application, and the finalizer cascades to its workload.
4. Check: `kubectl -n argocd get application myapp` finds nothing and `kubectl -n myapp get pods` is empty. The namespace stays (Argo CD does not delete a namespace it created with `CreateNamespace=true`), and so do PVCs annotated `Delete=false`. After the backup, remove both with `kubectl delete ns myapp`.
