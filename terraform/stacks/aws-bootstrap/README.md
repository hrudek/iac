# aws-bootstrap

Identities and account-wide controls for AWS account `872096535821`. State: `s3://bearylabs-platform-tfstate-euc1/aws-bootstrap/terraform.tfstate`.

| File | What |
|---|---|
| `main.tf` | IAM user `terraform-state` and its inline policy (import blocks, adopted on the first apply) |
| `agent.tf` | IAM user `agent`, role `agent-admin` (AdministratorAccess, 1 h), its inline `guardrails` and the permissions boundary `agent-boundary` (same denies) required on every role/user agents create (path `/agent/`) |
| `cloudtrail.tf` | multi-region management-events trail `account`, log bucket with 365-day expiry |
| `budget.tf` | 10 USD/month budget, mail to `TF_VAR_budget_email` |

Design: [ADR 0012](../../../docs/decisions/0012-aws-agent-admin-role.md). Apply procedure, host profiles and key rotation: [docs/runbooks/aws.md](../../../docs/runbooks/aws.md).

Only the owner applies this stack, with an admin session (`AWS_PROFILE=aws-bootstrap-admin`, temporary user `bootstrap-admin`, deleted after the apply). `terraform-state` has no IAM rights, so a plan with it fails on the IAM reads (expected). `agent-admin` can plan, but its guardrails deny the apply.

The `agent` access key is created with the AWS CLI on purpose: `aws_iam_access_key` would write the secret into the S3 state (readable by anyone with `terraform-state`), and a PGP-encrypted variant would add a key to manage.
