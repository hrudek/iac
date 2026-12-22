# Add an app to the prod cluster

## 1. Generate the app directory

```sh
uvx cookiecutter -o kubernetes/apps templates/app \
  app_name=myapp docker_image=ghcr.io/owner/myapp initial_tag=1.2.3 container_port=8080
```

The image must be multi-arch (homebase is arm64).

## 2. Secrets (optional)

Put the secret into Deadbolt (tag "Infra"). Add a row and a `deadbolt run … kubectl apply` line for it to [k3s-prod.md](k3s-prod.md#4-argo-cd-and-the-app-secrets), create the Secret with that line, and use it in `values.yaml` (`envFrom` or `secretKeyRef`). No Secret manifests in Git.

## 3. Storage (optional)

Use `local-path` (default StorageClass, backed up nightly). Add a `pvc.yaml` like `kubernetes/apps/mosquitto/pvc.yaml`, add it to the `include` list in `kubernetes/clusters/prod/app-volumes.yaml`, and mount it with `existingClaim` under `persistence:` in `values.yaml`. Do not use NFS for databases.

The PVC belongs to `app-volumes` (wave 4), never to the app: keep `Prune=false,Delete=false` on the PVC and its Namespace, and give the app a wave above 4. Unmounted PVCs are Pending, which `argocd-cm` counts as Healthy, so both can land in one PR.

## 4. LAN DNS

No wildcard for `rudek.dev`: add `10.8.10.90  <subdomain>.rudek.dev` to **both** `kubernetes/platform/coredns/values.yaml` and `kubernetes/platform/coredns/Corefile.lan` (devbox secondary), then re-run the devbox playbook ([ansible/README.md](../../ansible/README.md)). `*.prod.beary.cloud` already points at `.90`.

## 5. Enable it

Add the app to `kubernetes/clusters/prod/kustomization.yaml`:

```yaml
  - ../../apps/myapp
```

Record it in `inventory/services.yaml` (`runs_on: prod`, `source: kubernetes/apps/myapp`, URLs).

## 6. Check and ship

`mise run check`, open a PR. After merge Argo CD syncs within a few minutes:

```sh
export KUBECONFIG=~/.kube/config-prod
kubectl -n argocd get application myapp
kubectl -n myapp get pods,ingress
curl -sI https://myapp.rudek.dev | head -1
```

## Remove an app

`root` self-heals and the template's Application has no resources finalizer, so deleting it by hand or just pruning it leaves the workload running.

1. Back up PVCs with data.
2. Add the finalizer:

   ```sh
   kubectl -n argocd patch application myapp --type merge \
     -p '{"metadata":{"finalizers":["resources-finalizer.argocd.argoproj.io"]}}'
   ```

3. In one commit, remove the line from `kubernetes/clusters/prod/kustomization.yaml`, remove the app's `pvc.yaml` from the `include` list in `kubernetes/clusters/prod/app-volumes.yaml` (if it has one), delete `kubernetes/apps/myapp/` and its entry in `inventory/services.yaml`. Merge.
4. The namespace and PVCs annotated `Delete=false` stay; remove them with `kubectl delete ns myapp`.
