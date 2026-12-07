#!/usr/bin/env bash
# terraform fmt, init (no backend), validate and tflint for every stack and
# module. Legacy roots under terraform/live/ are only validated: they go away
# or move in phase 5 of the rebuild.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p "${TF_PLUGIN_CACHE_DIR:-.cache/terraform/plugins}"

terraform fmt -check -recursive -diff terraform/stacks terraform/modules

lint_dirs=()
while IFS= read -r d; do lint_dirs+=("$d"); done < <(
  find terraform/stacks terraform/modules -name '*.tf' -printf '%h\n' | sort -u)
legacy_dirs=()
while IFS= read -r d; do legacy_dirs+=("$d"); done < <(
  find terraform/live -name '*.tf' -not -path '*/.terraform/*' -printf '%h\n' | sort -u)

for d in "${lint_dirs[@]}" "${legacy_dirs[@]}"; do
  echo "--- validate $d"
  lock=(-lockfile=readonly)
  [[ $d == terraform/modules/* ]] && lock=() # modules have no lock file
  terraform -chdir="$d" init -backend=false -input=false "${lock[@]}" >/dev/null
  terraform -chdir="$d" validate -no-color
done

tflint --init --config "$PWD/.tflint.hcl" >/dev/null
for d in "${lint_dirs[@]}"; do
  echo "--- tflint $d"
  tflint --chdir="$d" --config "$PWD/.tflint.hcl"
done
