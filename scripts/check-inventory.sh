#!/usr/bin/env bash
# Schema-validate inventory/*.yaml, then check the cross-references the
# schemas cannot express: runs_on, parent and network names, repo paths.
set -euo pipefail
cd "$(dirname "$0")/../inventory"

for f in hosts network services; do
  check-jsonschema --schemafile "schema/$f.schema.json" "$f.yaml"
done

fail=0
hosts=$(yq -r '.hosts | keys | .[]' hosts.yaml)
clusters=$(yq -r '[.hosts[].cluster | select(.)] | unique | .[]' hosts.yaml)
vlans=$(yq -r '.vlans[].name' network.yaml)
known() { grep -qxF "$1" <<<"$2"; }
err() { echo "inventory: $*" >&2; fail=1; }

while read -r name target; do
  known "$target" "$hosts"$'\n'"$clusters" || err "$name: runs_on: unknown host or cluster '$target'"
done < <(yq -r '.services | to_entries | .[] | .key + " " + .value.runs_on' services.yaml
         yq -r '.dns.lan_resolvers[] | .ip + " " + .runs_on' network.yaml)

while read -r name parent; do
  known "$parent" "$hosts" || err "hosts.$name.parent: unknown host '$parent'"
done < <(yq -r '.hosts | to_entries | .[] | select(.value.parent) | .key + " " + .value.parent' hosts.yaml)

while read -r name net; do
  known "$net" "$vlans" || err "$name: unknown network '$net'"
done < <(yq -r '(.hosts | to_entries | .[] | select(.value.network) | .key + " " + .value.network)' hosts.yaml
         yq -r '.reservations[] | .name + " " + .network' network.yaml)

while read -r path; do
  [[ -e ../$path ]] || err "path does not exist: $path"
done < <(yq -r '.services[].source | select(. and (test("://") | not))' services.yaml
         yq -r '.hosts[].managed_by[]?' hosts.yaml
         yq -r '.dns.lan_resolvers[].source, .dns.zones[].terraform | select(.)' network.yaml)

exit "$fail"
