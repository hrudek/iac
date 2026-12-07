# 0010. sudo on the devbox needs a password

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

Coding agents run on the devbox as the admin user `hrudek`. With passwordless sudo, every agent is effectively root. The devbox also has read/write on 1Password "Dev Keys" and "Infra" (owner decision 2026-12-07, see [architecture](../architecture.md#secrets)), and those vaults contain infrastructure SSH keys and tokens; homebase had a similar exposure before.

## Decision

`hrudek` has a password and sudo asks for it. cloud-init grants passwordless sudo only for the first Ansible run; the last role (`admin_password`) sets the password and removes the NOPASSWD rule.

## Consequences

- Agents need a human for anything that needs root.
- Later Ansible runs need `--become-password-file`.
