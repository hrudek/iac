# 0012. AWS admin access for coding agents via an assumed role

Status: accepted, 2026-12-07

## Context

Coding agents will build things in AWS account `872096535821` (Lambda, API Gateway, IAM roles for them, S3, ...), always through Terraform stacks in this repo. Until now the only IAM identity was `terraform-state`, which can only read and write the state bucket. Agents need broad rights, but every call must be traceable to an agent session, and agents must not be able to switch off that trace.

## Decision

Managed in `terraform/stacks/aws-bootstrap`:

- IAM user **`agent`**: no rights except `sts:AssumeRole` on `agent-admin` and `sts:GetCallerIdentity`. One access key, created with the AWS CLI (not `aws_iam_access_key`, so the secret is never in the Terraform state), stored in 1Password "Dev Keys" as item **"AWS agent"**.
- IAM role **`agent-admin`**: `AdministratorAccess`, trust policy for the user `agent` only, `max_session_duration` 1 h, session name must match `agent-*`. Hosts set `role_session_name = agent-<host>`, so CloudTrail shows `assumed-role/agent-admin/agent-devbox`.
- An inline **deny** on `agent-admin` (guardrails): no stopping, deleting or changing the CloudTrail trail, no writes to its log bucket, no IAM writes on `agent`, `agent-admin` and `terraform-state`. Agents therefore cannot apply `aws-bootstrap`; that stays with the owner and a one-time admin key.
- **CloudTrail**: one multi-region trail `account` (management events, log file validation) into S3 bucket `bearylabs-platform-cloudtrail-euc1`, SSE-S3, public access blocked, objects expire after 365 days. The first copy of management events is free; storage costs cents.
- **AWS Budgets**: 10 USD/month, mail at 80 % actual and 100 % forecast. The address comes from `TF_VAR_budget_email`; it is not in the repo.
- Terraform state keeps using profile `terraform-state` (backend); resources are created with `AWS_PROFILE=agent-admin` (provider).

Session tags and `sts:SourceIdentity` were considered: the AWS CLI profile settings cannot set a source identity, so requiring one would break `source_profile` chaining. The session-name condition gives the same audit value.

## Consequences

- An agent with the key has full admin rights for an hour at a time, minus the guardrails. Blast radius is the whole account; the budget alert and CloudTrail are the safety net.
- Rotating the `agent` key and every change to `aws-bootstrap` need an owner admin session (`docs/runbooks/aws.md`).
- The `agent` key is a long-lived static key on the devbox and the EliteBook. Rotate it when a host is rebuilt or the key may have leaked.
- Agents can delete things they created; CloudTrail keeps the record for 365 days (90 days in Event history regardless).
