# 0012. AWS admin access for coding agents via an assumed role

Status: accepted, 2026-12-07

## Context

Coding agents will build things in AWS account `872096535821` (Lambda, API Gateway, IAM roles for them, S3, ...), always through Terraform stacks in this repo. Until now the only IAM identity was `terraform-state`, which can only read and write the state bucket. Agents need broad rights, but every call must be traceable to an agent session, and agents must not be able to switch off that trace.

## Decision

Managed in `terraform/stacks/aws-bootstrap`:

- IAM user **`agent`**: no rights except `sts:AssumeRole` on `agent-admin` and `sts:GetCallerIdentity`. One access key, created with the AWS CLI (not `aws_iam_access_key`, so the secret is never in the Terraform state), stored in 1Password "Dev Keys" as item **"AWS agent"**.
- IAM role **`agent-admin`**: `AdministratorAccess`, trust policy for the user `agent` only, `max_session_duration` 1 h, session name must match `agent-*`. Hosts set `role_session_name = agent-<host>`, so CloudTrail shows `assumed-role/agent-admin/agent-devbox`.
- **Guardrails**: one list of deny statements, used twice: as the inline policy `guardrails` on `agent-admin` and, after an `Allow *`, as the managed policy **`agent-boundary`**. They deny:
  - stopping, deleting or changing the CloudTrail trail; anything but `s3:Get*`/`s3:List*` on its log bucket and objects (the CloudTrail service still writes through the bucket policy);
  - anything but `s3:Get*`/`s3:List*` on the state bucket `bearylabs-platform-tfstate-euc1` itself (policy, versioning, lifecycle, ACLs, deletion), and `s3:DeleteObjectVersion`, `s3:PutObjectAcl`, `s3:PutObjectVersionAcl` on its objects. State is read and written by `terraform-state` (backend profile of every stack), not by `agent-admin`;
  - changing or deleting the budget `monthly-total`; any `organizations:*`, `account:*`, `sso:*`, `identitystore:*` call;
  - IAM writes on `agent`, `agent-admin` (including its inline policy and boundary), `terraform-state`, the policy `agent-boundary` (versions, deletion) and anything listed in `protected_iam_arns`;
  - `iam:AddUserToGroup`, `iam:AttachGroupPolicy`, `iam:PutGroupPolicy` on any group (`AddUserToGroup` is authorized on the group, not the user, so it would bypass the identity protection above);
  - creating a role or user, or setting a boundary, unless the boundary is `agent-boundary`; removing any boundary;
  - attaching, detaching, putting or deleting policies of a role or user that does not carry `agent-boundary` (`iam:PermissionsBoundary` condition), so identities agents did not create cannot be given more rights;
  - outside path `/agent/` (roles and users): `iam:CreateRole`, `iam:CreateUser`, `iam:UpdateAssumeRolePolicy`, `iam:PassRole`, `iam:UpdateUser` and every user-credential action (access keys, login profiles, service-specific credentials, SSH keys, signing certificates). `iam:PermissionsBoundary` is not available for these actions; the path is, through the resource ARN, and role paths cannot be changed. Tag-based scoping was rejected: tags are not tied to the boundary, and protecting the tag key would also block tagging at `CreateRole`. So pre-existing roles keep their trust policy and cannot be passed to a service, and pre-existing users (the `agent` user, a forgotten admin user) get no new credentials.

  So a role or user an agent creates is capped by `agent-boundary`, which carries the same denies, including the boundary and path requirements. Agents cannot apply `aws-bootstrap`; that stays with the owner and a one-time admin session (a temporary IAM user `bootstrap-admin`, deleted right after the apply, before the `agent` key exists). Policy sizes (minified JSON as of this ADR): `guardrails` 2,973 of 10,240 chars, `agent-boundary` 3,037 of 6,144.
- **CloudTrail**: one multi-region trail `account` (management events, log file validation) into S3 bucket `bearylabs-platform-cloudtrail-euc1`, SSE-S3, public access blocked, objects expire after 365 days. The first copy of management events is free; storage costs cents.
- **AWS Budgets**: 10 USD/month, mail at 80 % actual and 100 % forecast. The address comes from `TF_VAR_budget_email`; it is not in the repo.
- Terraform state keeps using profile `terraform-state` (backend); resources are created with `AWS_PROFILE=agent-admin` (provider).

Session tags and `sts:SourceIdentity` were considered: the AWS CLI profile settings cannot set a source identity, so requiring one would break `source_profile` chaining. The session-name condition gives the same audit value.

## Consequences

- An agent with the key has full admin rights for an hour at a time, minus the guardrails. Blast radius is the whole account; the budget alert and CloudTrail are the safety net.
- Every IAM role or user an agent creates must set `permissions_boundary` to `agent-boundary` (otherwise `CreateRole`/`CreateUser` fails). IAM groups are effectively unavailable: they can be created, but nobody can be added.
- Every IAM role or user an agent creates must also use path `/agent/`.
- Residual risks: the guardrails only cover what is listed. Agents can still delete or change anything else (their own resources, other S3 buckets, the state objects themselves; old state versions survive), assume pre-existing roles whose trust policy names this account, create new versions of customer-managed policies attached to pre-existing identities, run up cost until the budget mail arrives, and read every secret in the account. That is why the bootstrap starts with an audit of every role and user without the boundary; each is deleted, bounded or listed in `protected_iam_arns` (runbook, "IAM audits"). Service-linked roles cannot have a boundary but have fixed AWS-defined rights. A new deny that is added later must go into the shared list, so `guardrails` and `agent-boundary` stay identical.
- Rotating the `agent` key and every change to `aws-bootstrap` need an owner admin session (`docs/runbooks/aws.md`); key rotation stays with the owner.
- The `agent` key is a long-lived static key on the devbox and the EliteBook. Rotate it when a host is rebuilt or the key may have leaked. Rotation does not undo what a leaked key did: users and access keys under `/agent/`, roles trusting other accounts or `*`, and OIDC/SAML providers created by agents keep working. After a suspected leak, run the runbook's IAM audits and remove what is not recognised.
- Agents can delete things they created; the record stays: CloudTrail Event history keeps management events for 90 days, and the log files in S3 (read-only for agents) expire after 365 days through the bucket lifecycle rule. The owner can still delete them earlier.
