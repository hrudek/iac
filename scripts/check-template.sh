#!/usr/bin/env bash
# Render templates/app with its defaults and validate the result like a real app.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
cookiecutter --no-input -o "$out" templates/app app_name=template-check >/dev/null
app="$out/template-check"
yamllint --strict "$app"
kubeconform -strict -summary -ignore-missing-schemas \
  -schema-location default \
  -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json' \
  "$app/application.yaml"
helm template template-check app-template --repo https://bjw-s-labs.github.io/helm-charts \
  --version "$(yq -r '.spec.sources[0].targetRevision' "$app/application.yaml")" -f "$app/values.yaml" |
  kubeconform -strict -summary -kubernetes-version 1.35.0 -
