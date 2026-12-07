# 0012. AWS admin access for coding agents via an assumed role

Status: accepted, 2026-12-07

## Context

Coding agents will build things in AWS account `872096535821` (Lambda, API Gateway, IAM roles for them, S3, ...), always through Terraform stacks in this repo. Until now the only IAM identity was `terraform-state`, which can only read and write the state bucket. Agents need broad rights, but every call must be traceable to an agent session, and agents must not be able to switch off that trace.

## Decision

Managed in `terraform/stacks/aws-bootstrap`:

- IAM user **`agent`**: no rights except `sts:AssumeRole` on `agent-admin` and `sts:GetCallerIdentity`. One access key, created with the AWS CLI (not `aws_iam_access_key`, so the secret is never in the Terraform state), stored in 1Password "Dev Keys" as item **"AWS agent"**.
- IAM role **`agent-admin`**: `AdministratorAccess`, trust policy for the user `agent` only, `max_session_duration` 1 h, session name must match `agent-*`. Hosts set `role_session_name = agent-<host>`, so CloudTrail shows `assumed-role/agent-admin/agent-devbox`.
- **Guardrails**: one list of deny statements, used twice: as the inline policy `guardrails` on `agent-admin` and, after an `Allow *`, as the managed policy **`agent-boundary`**. They deny:
  - stopping, deleting or changing the CloudTrail trail; anything but `s3:Get*`/`s3:List*` on its log bucket (the CloudTrail service still writes through the bucket policy);
  - deleting or loosening the state bucket `bearylabs-platform-tfstate-euc1` (bucket policy, versioning, lifecycle, `s3:DeleteObjectVersion`);
  - changing or deleting the budget `monthly-total`; any `organizations:*`, `account:*`, `sso:*`, `identitystore:*` call;
  - IAM writes on `agent`, `agent-admin` (including its inline policy and boundary) and `terraform-state`; new versions or deletion of `agent-boundary`;
  - `iam:AddUserToGroup` on any group (it is authorized on the group, not the user, so it would bypass the identity protection above);
  - creating a role or user, or setting a boundary, unless the boundary is `agent-boundary`; removing any boundary.

  So a role or user an agent creates is capped by `agent-boundary`, which carries the same denies, including the boundary requirement. Agents cannot apply `aws-bootstrap`; that stays with the owner and a one-time admin session. Policy sizes (minified JSON as of this ADR): `guardrails` 2,321 of 10,240 chars, `agent-boundary` 2,385 of 6,144.
- **CloudTrail**: one multi-region trail `account` (management events, log file validation) into S3 bucket `bearylabs-platform-cloudtrail-euc1`, SSE-S3, public access blocked, objects expire after 365 days. The first copy of management events is free; storage costs cents.
- **AWS Budgets**: 10 USD/month, mail at 80 % actual and 100 % forecast. The address comes from `TF_VAR_budget_email`; it is not in the repo.
- Terraform state keeps using profile `terraform-state` (backend); resources are created with `AWS_PROFILE=agent-admin` (provider).

Session tags and `sts:SourceIdentity` were considered: the AWS CLI profile settings cannot set a source identity, so requiring one would break `source_profile` chaining. The session-name condition gives the same audit value.

## Consequences

- An agent with the key has full admin rights for an hour at a time, minus the guardrails. Blast radius is the whole account; the budget alert and CloudTrail are the safety net.
- Every IAM role or user an agent creates must set `permissions_boundary` to `agent-boundary` (otherwise `CreateRole`/`CreateUser` fails). IAM groups are effectively unavailable: they can be created, but nobody can be added.
- Residual risks: the guardrails only cover what is listed. Agents can still delete or change anything else (their own resources, other S3 buckets, the state objects themselves; old state versions survive), assume pre-existing roles that trust the account without a boundary (check with `aws iam list-roles` before relying on this), run up cost until the budget mail arrives, and read every secret in the account. Service-linked roles cannot have a boundary but have fixed AWS-defined rights. A new deny that is added later must go into the shared list, so `guardrails` and `agent-boundary` stay identical.
- Rotating the `agent` key and every change to `aws-bootstrap` need an owner admin session (`docs/runbooks/aws.md`).
- The `agent` key is a long-lived static key on the devbox and the EliteBook. Rotate it when a host is rebuilt or the key may have leaked.
- Agents can delete things they created; the record stays: CloudTrail Event history keeps management events for 90 days, and the log files in S3 (read-only for agents) expire after 365 days through the bucket lifecycle rule. The owner can still delete them earlier.
