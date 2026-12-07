# 0003. Ubuntu 26.04 LTS for the devbox

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

The owner's laptop runs Omarchy. Omarchy has no official headless edition, is a rolling release, and has no cloud image, all of which hurt on a 24/7 VM.

## Decision

The `devbox` VM runs Ubuntu 26.04 LTS from the official cloud image, configured by `ansible/playbooks/devbox.yml`. The owner's CLI tools come from dotfiles (dotctl) and mise.

## Consequences

- Stable base with cloud-init; the VM can be recreated from Terraform plus Ansible.
- Desktop-specific dotfiles are skipped on the devbox.
