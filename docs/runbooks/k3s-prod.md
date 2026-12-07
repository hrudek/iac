# k3s prod cluster on homebase

How to build the `prod` cluster (phase 3 of `rebuild-2026-12.md`) and switch the
workloads over (phase 4). Run everything from the control host (EliteBook) in
the repo root unless noted. The guardrails in `rebuild-2026-12.md` apply.

## Layout

| Path | What |
|---|---|
| `ansible/playbooks/k3s.yml`, `ansible/inventory/k3s.yml` | static IP (tag `netip`), k3s server v1.35.4+k3s1 |
| `kubernetes/bootstrap/argocd/` | Argo CD v3.4.1 (upstream manifest, kustomize) |
| `kubernetes/bootstrap/root.yaml` | root Application → `kubernetes/clusters/prod` |
| `kubernetes/clusters/prod/` | app-of-apps (kustomization of Applications) |
| `kubernetes/clusters/prod/phase4/` | apps that take over `.90`–`.93` and the Zigbee dongle, off by default |
| `kubernetes/platform/<name>/` | MetalLB, ESO, cert-manager, Traefik, CoreDNS, local-path backup, Argo CD itself |
| `kubernetes/apps/<app>/` | `application.yaml`, `values.yaml`, `pvc.yaml` |

Sync waves: `-10` argocd, `0` metallb + external-secrets, `1` their config,
`2` cert-manager + traefik (+ coredns), `3` cert-manager-config,
`4` local-path-backup, `5`–`8` mosquitto, homeassistant, cloudflared,
zigbee2mqtt, `10` app-volumes. Argo CD's `argocd-cm` reports child Application
health, so each wave waits for the previous one.

## Phase 3: build the cluster

### 1. Static IP 10.8.10.71

Prerequisite: UniFi reservation for homebase at `.71`.

```sh
cd ansible
ansible-playbook -i inventory/k3s.yml playbooks/k3s.yml --tags netip \
  --become-password-file <homebase sudo password file>
```

This only stages `/etc/netplan-staged/99-homebase-static.yaml` (static
`10.8.10.71/24`, gateway `.1`, DNS `1.1.1.1 9.9.9.9`, IPv6 DNS ignored). It
sorts after NetworkManager's `90-NM-*.yaml` and merges into the same
`netplan-eth0` profile, so no second DHCP profile appears (checked with
`netplan generate --root-dir`).

`netplan try` waits for Enter on the session that dies when the IP changes, so
run it in tmux on homebase and confirm from the new address:

```sh
ssh homebase
tmux new -s netplan
sudo netplan try --config-file /etc/netplan-staged/99-homebase-static.yaml --timeout 300
# from the EliteBook, within 5 minutes:
ssh -t hrudek@10.8.10.71 'sudo pkill -USR1 -xf "/usr/bin/python3 /usr/sbin/netplan try --config-file .*"'   # accepts the config
```

If `.71` does not answer, do nothing: netplan reverts to DHCP (`.218`). Then
point the `homebase` SSH alias at `10.8.10.71`.

### 2. k3s

```sh
cd ansible
ansible-playbook -i inventory/k3s.yml playbooks/k3s.yml --become-password-file <file>
ansible-playbook -i inventory/k3s.yml playbooks/k3s.yml --tags kubeconfig
export KUBECONFIG=~/.kube/config-prod
kubectl get nodes -o wide
```

The role asserts arm64/Debian, the memory cgroup and the node IP, installs
`nfs-common` (NFS volumes for the backup and the migration pods), writes
`/etc/rancher/k3s/config.yaml` (`--disable traefik,servicelb`,
`--node-ip 10.8.10.71`, `--tls-san homebase,10.8.10.71`,
`--write-kubeconfig-mode 0640`, `--resolv-conf /etc/rancher/k3s/resolv.conf` with `1.1.1.1` and `9.9.9.9` instead of the host's Tailscale MagicDNS, default data dir) and installs the pinned
release. `local-path` (k3s built-in) is the default StorageClass.

### 3. NAS backup share

Datasets `tank/backup/k3s-prod` and `tank/backup/home-assistant`, each with
an NFS share for host `10.8.10.71` and `maproot_user root`
(`midclt call pool.dataset.create` / `sharing.nfs.create`), directories
`root:hrudek` mode `2750` (the owner reads them over the read-only SMB share
`backup`). In `kubernetes/platform/local-path-backup`, the CronJob
`local-path-backup` writes the archive to `/var/backups/k3s-prod` on homebase
(7 archives, 03:30); `local-path-backup-nas` (06:15) copies the newest archive
to `tank/backup/k3s-prod` (7 archives) and mirrors Home Assistant's
`/config/backups` to `tank/backup/home-assistant`. If the NAS is unreachable
only the NAS job fails.

Check after a change:

```sh
# needs a local archive younger than 6 h: run local-path-backup first if it is later than ~09:30
kubectl -n local-path-backup create job --from=cronjob/local-path-backup-nas nas-copy-test
kubectl -n local-path-backup logs -f job/nas-copy-test
kubectl -n local-path-backup delete job nas-copy-test
```

### 4. Argo CD and the ESO bootstrap token

```sh
kubectl apply --server-side --force-conflicts -k kubernetes/bootstrap/argocd
kubectl -n argocd rollout status deploy/argocd-repo-server deploy/argocd-server --timeout=5m
```

ESO bootstrap token: the only hand-made Secret. It holds the token of the
read-only service account "k8s: prod" (vault "Infra", item
`SA token k8s: prod`, ID `hrzsateqfo7p4mf2wqjqddaeq4`; the ID is used because
`:` is not allowed in secret references). Use an `op` session that can read
"Infra" (service account env, not the desktop app):

```sh
kubectl create namespace external-secrets
/usr/bin/op read --no-newline 'op://Infra/hrzsateqfo7p4mf2wqjqddaeq4/password' \
  | kubectl -n external-secrets create secret generic onepassword-sa-token --from-file=token=/dev/stdin
```

To re-bootstrap (rotated token, rebuilt cluster): delete the Secret and run the
same command; the `onepassword` ClusterSecretStore picks it up. Synced Secrets
survive a 1Password outage (`refreshInterval: 1h`).

```sh
kubectl apply -f kubernetes/bootstrap/root.yaml
kubectl -n argocd get applications
```

Expected: argocd, metallb, metallb-config, external-secrets,
external-secrets-config, cert-manager, cert-manager-config, traefik,
local-path-backup Synced/Healthy; app-volumes Progressing (PVCs wait for a pod).
Traefik gets `10.8.10.94` from the temporary pool `.94`–`.99`.

Checks:

```sh
kubectl get clustersecretstore onepassword            # Ready True
kubectl -n cert-manager get externalsecret,secret cloudflare-api-token
kubectl -n traefik get svc traefik                    # EXTERNAL-IP 10.8.10.94
```

### 5. Bind the PVCs and restore data

The PVCs come from `app-volumes` and stay Pending until a pod mounts them
(`local-path` creates the directory only then). In the 2026-12 rebuild, helper
pods (`kubernetes/tools/pvc-migrate/`, removed in phase 5 together with the old
NFS volumes) bound them and rsynced the data in from the old `dus-prod` cluster.

For a rebuild of `prod`, restore from the nightly archive instead, before the
apps start: bind each PVC with a short-lived pod (mount the PVC, `sleep`), then
unpack the newest `k3s-storage-*.tar.gz` from `/var/backups/k3s-prod` on
homebase (or its copy on the NAS, `tank/backup/k3s-prod`) (one
directory per volume, `<pv>_<namespace>_<pvc>`) into
`/var/lib/rancher/k3s/storage/` on homebase with ownership preserved
(`tar -xzpf … --numeric-owner`), matching each old directory to the new PV by
namespace and PVC name. Delete the helper pods; the PVCs stay.

### 6. First backup

```sh
kubectl -n local-path-backup create job --from=cronjob/local-path-backup manual-1
kubectl -n local-path-backup logs -f job/manual-1
ssh homebase sudo ls -lh /var/backups/k3s-prod
```

## Phase 4: switch-on

Every step below is a commit to `main` that uncomments one line; Argo CD polls
every 3 minutes, or refresh at once with
`kubectl -n argocd annotate application root argocd.argoproj.io/refresh=normal --overwrite`.
Wait for each Application before the next:
`kubectl -n argocd wait application/<name> --for=jsonpath='{.status.health.status}'=Healthy --timeout=10m`.

0. Old cluster (`KUBECONFIG=~/.kube/config-dus-prod`), per `rebuild-2026-12.md`:
   pause its Argo CD, scale HA, Z2M, Mosquitto and cloudflared to 0, confirm
   the pods are gone. Copy the data once more through the helper pods, then
   delete them (PVCs stay). (The old cluster and its helper pods were removed
   in phase 5; this step is history.)
   Release `.90`–`.93` there (delete those LoadBalancer Services or stop VM 200)
   and check that nothing answers: `arping -c 2 10.8.10.90` (… `.93`).
1. MetalLB final IPs: in `kubernetes/clusters/prod/kustomization.yaml`
   uncomment `- phase4` (only `metallb-final-ips` is active there) and, in the
   same commit, set `metallb.io/loadBalancerIPs: "10.8.10.90"` in
   `kubernetes/platform/traefik/values.yaml`.
   Check: `kubectl -n traefik get svc traefik` shows `10.8.10.90`.
2. CoreDNS: uncomment `../../../platform/coredns` in `phase4/kustomization.yaml`.
   Check: `dig +short @10.8.10.92 home.beary.cloud` → `10.8.10.90`,
   `dig +short @10.8.10.92 example.com` answers.
3. Mosquitto: uncomment `../../../apps/mosquitto`.
   Check: service on `10.8.10.91`, `mosquitto_sub -h 10.8.10.91 -t '$SYS/broker/version' -C 1`.
4. Home Assistant: uncomment `../../../apps/homeassistant`.
   Check: `https://home.prod.beary.cloud` with a valid certificate,
   `kubectl -n homeassistant get certificate` Ready, CoIoT service on `10.8.10.93`,
   MQTT integration connected. `homeassistant-rudek-dev-tls` stays not-Ready
   until the cert-manager token covers `rudek.dev`; the other names are not
   affected.
5. cloudflared: confirm the old connector is at 0 replicas, then uncomment
   `../../../apps/cloudflared`. Check: `kubectl -n cloudflared get externalsecret`
   Ready, tunnel healthy in Cloudflare, `https://home.beary.cloud` loads.
6. Zigbee2MQTT, last: confirm the old Z2M pod is gone
   (`KUBECONFIG=~/.kube/config-dus-prod kubectl -n zigbee2mqtt get pods` is empty),
   then uncomment `../../../apps/zigbee2mqtt`. Check: logs show the coordinator
   on `tcp://10.8.10.230:6638`, devices report in HA.

Then finish phase 4 in `rebuild-2026-12.md` (old VM 200 stopped, not destroyed).

### Rollback of a phase-4 step

Child Applications have no deletion finalizer, so removing a line alone leaves
the workload running. To stop one app (PVCs stay, they belong to app-volumes):

```sh
kubectl -n argocd patch application <name> --type merge \
  -p '{"metadata":{"finalizers":["resources-finalizer.argocd.argoproj.io"]}}'
# then comment the line out again in git and push; root prunes the Application
# and Argo CD deletes its resources.
```

Release `.90`–`.93` (step 1 rollback, same way for `metallb-final-ips`) before
the old cluster announces them again.

## Images

All images are multi-arch with `linux/arm64`: Argo CD, MetalLB, ESO,
cert-manager, Traefik, CoreDNS, Home Assistant, Mosquitto, Zigbee2MQTT,
cloudflared, busybox, alpine.
