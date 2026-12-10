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

## 4. Argo CD and the ESO token

```sh
kubectl apply --server-side --force-conflicts -k kubernetes/bootstrap/argocd
kubectl -n argocd rollout status deploy/argocd-repo-server deploy/argocd-server --timeout=5m
kubectl create namespace external-secrets
/usr/bin/op read --no-newline 'op://Infra/hrzsateqfo7p4mf2wqjqddaeq4/password' \
  | kubectl -n external-secrets create secret generic onepassword-sa-token --from-file=token=/dev/stdin
```

The item is `SA token k8s: prod`; it is referenced by ID because `:` is not allowed in secret references. Use a service-account `op` session, not the desktop app. To rotate: delete the Secret and run the command again.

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
kubectl get clustersecretstore onepassword            # Ready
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
