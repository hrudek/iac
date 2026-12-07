#!/usr/bin/env bash
# Render everything the prod cluster syncs and validate it with kubeconform:
#   1. every kustomization outside the legacy dus-prod paths (kustomize build)
#   2. every plain manifest directory that an Application points at
#   3. every Helm chart an Application installs, with its values file from this repo
# The legacy dus-prod trees are not checked; they are removed in phase 5.
set -euo pipefail
cd "$(dirname "$0")/.."

kube_version=1.35.0 # k3s v1.35.4 on homebase
kubeconform_args=(
  -strict -summary -output text
  -kubernetes-version "$kube_version"
  -ignore-missing-schemas
  -schema-location default
  -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
)
validate() { kubeconform "${kubeconform_args[@]}" "$@"; }

not_legacy() { grep -v -e '/dus-prod' -e '^kubernetes/tools/'; }

echo "--- kustomize"
find kubernetes -name kustomization.yaml -printf '%h\n' | not_legacy | sort | while read -r dir; do
  echo "$dir"
  kustomize build "$dir" | validate -
done

echo "--- plain manifests"
find kubernetes -name '*.yaml' \
  ! -name kustomization.yaml ! -name values.yaml ! -name application.yaml \
  | grep -v '/dus-prod' | sort | xargs kubeconform "${kubeconform_args[@]}"

echo "--- helm charts"
render_dir=$(mktemp -d)
trap 'rm -rf "$render_dir"' EXIT
find kubernetes -name application.yaml | grep -v '/dus-prod' | sort | while read -r app; do
  yq -r '
    .spec.destination.namespace as $ns
    | (.spec.sources // [.spec.source])[]
    | select(.chart)
    | [.repoURL, .chart, .targetRevision, (.helm.releaseName // .chart), $ns,
       ((.helm.valueFiles // []) | map(sub("^\$values/"; "")) | join(","))]
    | @tsv' "$app" |
    while IFS=$'\t' read -r repo chart version release ns values; do
      [[ -n $chart ]] || continue
      echo "$app: $chart $version"
      args=(template "$release" "$chart" --repo "$repo" --version "$version" --namespace "$ns" --include-crds)
      IFS=, read -r -a files <<<"$values"
      for f in "${files[@]}"; do args+=(-f "$f"); done
      helm "${args[@]}" >"$render_dir/out.yaml"
      validate "$render_dir/out.yaml"
    done
done
