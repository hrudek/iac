# prod cluster on homebase

Build or rebuild `prod` and restore its data. Run from the repo root unless noted.

## 1. Static IP 10.8.10.71

Needs the UniFi reservation for `.71`. The playbook only stages `/etc/netplan-staged/99-homebase-static.yaml`:

```sh
cd ansible
ansible-playbook -i inventory/k3s.yml playbooks/k3s.yml --tags netip --become-password-file <file>
```

`netplan try` waits for Enter on a session that dies when the IP changes, so run it in tmux and confirm from the new address:

```sh
ssh homebase
tmux new -s netplan
sudo netplan try --config-file /etc/netplan-staged/99-homebase-static.yaml --timeout 300
# from another host, within 5 minutes:
ssh -t hrudek@10.8.10.71 'sudo pkill -USR1 -xf "/usr/bin/python3 /usr/sbin/netplan try --config-file .*"'
```

If `.71` does not answer, wait: netplan reverts to DHCP.

## 2. k3s

```sh
cd ansible
ansible-playbook -i inventory/k3s.yml playbooks/k3s.yml --become-password-file <file>
ansible-playbook -i inventory/k3s.yml playbooks/k3s.yml --tags kubeconfig
export KUBECONFIG=~/.kube/config-prod
kubectl get nodes -o wide
```

## 3. NAS backup share

Datasets `tank/backup/k3s-prod` and `tank/backup/home-assistant`, each with an NFS share for `10.8.10.71` and `maproot_user root`, directories `root:hrudek` mode `2750`. If the NAS is unreachable, only `local-path-backup-nas` fails.

## 4. Argo CD and the app Secrets

```sh
kubectl apply --server-side --force-conflicts -k kubernetes/bootstrap/argocd
kubectl -n argocd rollout status deploy/argocd-repo-server deploy/argocd-server --timeout=5m
```

These three Secrets are made by hand from Deadbolt (after `deadbolt unlock`), before `root.yaml`.

| Secret | Key | Deadbolt item, field | Used by |
|---|---|---|---|
| `cert-manager/cloudflare-api-token` | `api-token` | `cloudflare-api-token (cert-manager)`, `credential` | ClusterIssuers (DNS-01) |
| `cloudflared/cloudflared-token` | `token` | `cloudflared-token`, `credential` | cloudflared tunnel |
| `nest-display/nest-display` | `HA_TOKEN` | `nest-display-ha-token`, `notes` | nest-display proxy to HA |

```sh
kubectl create namespace cert-manager
kubectl create namespace cloudflared
kubectl create namespace nest-display
deadbolt run --env V="deadbolt://cloudflare-api-token (cert-manager)/credential" -- sh -c 'printf %s "$V" | kubectl -n cert-manager create secret generic cloudflare-api-token --from-file=api-token=/dev/stdin --dry-run=client -o yaml | kubectl apply --server-side --force-conflicts -f -'
deadbolt run --env V="deadbolt://cloudflared-token/credential" -- sh -c 'printf %s "$V" | kubectl -n cloudflared create secret generic cloudflared-token --from-file=token=/dev/stdin --dry-run=client -o yaml | kubectl apply --server-side --force-conflicts -f -'
deadbolt run --env V="deadbolt://nest-display-ha-token/notes" -- sh -c 'printf %s "$V" | kubectl -n nest-display create secret generic nest-display --from-file=HA_TOKEN=/dev/stdin --dry-run=client -o yaml | kubectl apply --server-side --force-conflicts -f -'
```

The value goes through stdin only (`printf` is a shell builtin), never into argv, the terminal or a `last-applied-configuration` annotation. To rotate: update the Deadbolt item, run its line again, then `kubectl -n cloudflared rollout restart deploy/cloudflared` or `kubectl -n nest-display rollout restart deploy/nest-display` (cert-manager reads the Secret on each use). To check that a Secret matches Deadbolt without showing either:

```sh
deadbolt run --env V="deadbolt://nest-display-ha-token/notes" -- sh -c '[ "$(printf %s "$V" | base64 -w0)" = "$(kubectl -n nest-display get secret nest-display -o jsonpath={.data.HA_TOKEN})" ] && echo same || echo differs'
```

When restoring data, do not apply `root.yaml` yet: the apps would start on empty volumes.

## 5. Restore app data

First make sure nothing else announces `10.8.10.90`–`.93` (`arping -c 2 10.8.10.90`) and no other Zigbee2MQTT talks to the dongle.

```sh
kubectl apply -f kubernetes/clusters/prod/app-volumes.yaml
kubectl get pvc -A    # Pending until a pod mounts them
```

Bind each PVC with a short-lived pod, then unpack the newest `k3s-storage-*.tar.gz` (homebase `/var/backups/k3s-prod` or NAS `tank/backup/k3s-prod`) into `/var/lib/rancher/k3s/storage/` with `tar -xzpf … --numeric-owner`, matching each `<pv>_<namespace>_<pvc>` directory to the new PV by namespace and PVC name. Delete the helper pods.

## 6. Root Application

```sh
kubectl apply -f kubernetes/bootstrap/root.yaml
kubectl -n argocd annotate application root argocd.argoproj.io/refresh=normal --overwrite
kubectl -n argocd get applications                    # all Synced/Healthy
kubectl -n traefik get svc traefik                    # 10.8.10.90
dig +short @10.8.10.92 home.beary.cloud               # 10.8.10.90
mosquitto_sub -h 10.8.10.91 -t '$SYS/broker/version' -C 1
kubectl get certificate -A                            # all Ready
```

Then check `https://home.beary.cloud`, `https://home.rudek.dev`, the Zigbee2MQTT coordinator log and device updates in HA.

## 7. First backup

```sh
kubectl -n local-path-backup create job --from=cronjob/local-path-backup manual-1
kubectl -n local-path-backup logs -f job/manual-1
# NAS copy; needs a local archive younger than 6 h:
kubectl -n local-path-backup create job --from=cronjob/local-path-backup-nas nas-copy-test
kubectl -n local-path-backup logs -f job/nas-copy-test
kubectl -n local-path-backup delete job manual-1 nas-copy-test
```

## Operating notes

- **NAS copy** (`local-path-backup-nas`): writes with direct I/O (`dd oflag=direct`); keep that flag, buffered copies exceed the pod's 256 Mi limit. The NFS mounts are `soft`. The job is separate from `local-path-backup`, so a NAS outage does not stop the local archive.
- **Zigbee2MQTT**: the dongle accepts a single client. Keep `strategy: Recreate`. The liveness probe checks the web UI on `:8080`, which closes when Zigbee2MQTT loses the adapter; it does not check MQTT.
- **Home Assistant**: the CoIoT Service needs `externalTrafficPolicy: Local` to keep the device source IP. `home.rudek.dev` has its own certificate, separate from the `beary.cloud` names.
- **MetalLB**: `.90`–`.93` are never assigned automatically; a Service requests one with `metallb.io/loadBalancerIPs`. The L2Advertisement covers every pool.
- **DNS on homebase**: the node (`homebase_network_nameservers`) and external lookups from pods (`k3s_upstream_nameservers`) use public resolvers. Keep both independent of the LAN DNS running in the cluster and of MagicDNS.
- **k3s upgrade**: set `kube_version` in `scripts/check-kubernetes.sh` and `-kubernetes-version` in `scripts/check-template.sh` to the same minor version.
