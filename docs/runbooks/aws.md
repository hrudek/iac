# AWS account 872096535821

Identities, audit trail and budget live in `terraform/stacks/aws-bootstrap` ([ADR 0012](../decisions/0012-aws-agent-admin-role.md)).

| Identity | Rights | Used for |
|---|---|---|
| user `terraform-state` | state bucket `bearylabs-platform-tfstate-euc1` only | Terraform S3 backend of every stack |
| user `agent` | `sts:AssumeRole` on `agent-admin`, `sts:GetCallerIdentity` | source profile for `agent-admin` |
| role `agent-admin` | `AdministratorAccess` minus guardrails, 1 h sessions | everything agents build (Terraform provider, AWS CLI) |
| owner admin session | full | `aws-bootstrap` applies and `agent` key rotation only |

## Profiles on hosts (devbox, hp-elitebook)

`~/.aws/credentials` (static keys from 1Password "Dev Keys"):

```sh
op_aws() { op read "op://Dev Keys/$1/$2"; }
aws configure set aws_access_key_id     "$(op_aws 'AWS agent' 'access key id')"     --profile agent
aws configure set aws_secret_access_key "$(op_aws 'AWS agent' 'secret access key')" --profile agent
aws configure set aws_access_key_id     "$(op_aws 'AWS terraform-state' 'access key id')"     --profile terraform-state
aws configure set aws_secret_access_key "$(op_aws 'AWS terraform-state' 'secret access key')" --profile terraform-state
```

`~/.aws/config` (set `role_session_name` to `agent-<hostname>`; the trust policy only accepts `agent-*`):

```ini
[profile terraform-state]
region = eu-central-1

[profile agent]
region = eu-central-1

[profile agent-admin]
region = eu-central-1
role_arn = arn:aws:iam::872096535821:role/agent-admin
source_profile = agent
role_session_name = agent-devbox
duration_seconds = 3600
```

Check:

```sh
AWS_PROFILE=agent aws s3 ls                          # AccessDenied: the user alone can do nothing
AWS_PROFILE=agent-admin aws sts get-caller-identity  # .../assumed-role/agent-admin/agent-devbox
```

## How agents work in AWS

- Everything is a Terraform stack under `terraform/stacks/<stack>/`. The backend in `versions.tf` keeps `profile = "terraform-state"`; the `provider "aws"` block sets no profile and gets `allowed_account_ids = ["872096535821"]`.
- Run with `AWS_PROFILE=agent-admin terraform plan` / `apply`. The CLI refreshes the 1 h role session by itself.
- `aws-bootstrap` is not for agents: the guardrails deny the IAM and CloudTrail changes it makes.
- Every IAM role or user an agent creates **must** set `permissions_boundary` to the `agent-boundary` policy; `iam:CreateRole`/`iam:CreateUser` without it is denied, and so is removing a boundary. The boundary allows everything except the guardrails, so it does not limit what the role's own policies grant. Example, a Lambda execution role:

  ```hcl
  data "aws_caller_identity" "current" {}

  resource "aws_iam_role" "lambda" {
    name                 = "my-function"
    permissions_boundary = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/agent-boundary"
    assume_role_policy = jsonencode({
      Version = "2012-10-17"
      Statement = [{
        Effect    = "Allow"
        Principal = { Service = "lambda.amazonaws.com" }
        Action    = "sts:AssumeRole"
      }]
    })
  }
  ```

- IAM groups are not available: `iam:AddUserToGroup` is denied on every group. Attach policies to roles (or, rarely, users) directly.
- Also denied: changes to the log bucket (read-only), the state bucket's policy/versioning/lifecycle and old state versions, the budget `monthly-total`, and any Organizations, Account, IAM Identity Center (`sso`, `identitystore`) call. Full list: [ADR 0012](../decisions/0012-aws-agent-admin-role.md).
- Who did what: `aws cloudtrail lookup-events --lookup-attributes AttributeKey=Username,AttributeValue=agent-devbox` (90 days), older events in `s3://bearylabs-platform-cloudtrail-euc1/AWSLogs/` (365 days).

## Bootstrap apply (owner, once)

Needs an admin session for the account, for example a root `aws login` session or a temporary access key of an admin user, as profile `aws-bootstrap-admin`. The same run adopts the pending imports of `terraform-state` and its inline policy.

```sh
cd terraform/stacks/aws-bootstrap
export AWS_PROFILE=aws-bootstrap-admin          # provider; the backend keeps profile terraform-state
aws sts get-caller-identity                     # account 872096535821

# 1. Existing trail or budget? Expect empty output.
aws cloudtrail describe-trails --query 'trailList[].[Name,IsMultiRegionTrail,S3BucketName]' --output text
aws budgets describe-budgets --account-id 872096535821 --query 'Budgets[].BudgetName' --output text
# If a multi-region trail exists: export TF_VAR_create_cloudtrail=false TF_VAR_cloudtrail_name=<its name>
# (guardrails then protect that trail; its bucket is not protected unless TF_VAR_cloudtrail_bucket matches).

# 2. Plan and apply.
export TF_VAR_budget_email='<owner address>'    # not in the repo
terraform init
terraform plan -out=tfplan
#    expect: 2 to import (aws_iam_user.terraform_state, aws_iam_user_policy.s3_bucket_config),
#            14 to add, 0 to change, 0 to destroy
terraform apply tfplan && rm tfplan

# 3. Access key for agent, straight into 1Password: the secret goes through pipes
#    only, never into a command-line argument (ps, shell history), the state or the screen.
aws iam create-access-key --user-name agent --output json \
  | jq '{title: "AWS agent", category: "API_CREDENTIAL", fields: [
      {id: "access_key_id",     type: "STRING",    label: "access key id",     value: .AccessKey.AccessKeyId},
      {id: "secret_access_key", type: "CONCEALED", label: "secret access key", value: .AccessKey.SecretAccessKey}]}' \
  | op item create --vault "Dev Keys" - >/dev/null
op read "op://Dev Keys/AWS agent/access key id"   # check: the new key ID
```

4. Set up the profiles above on the devbox and the EliteBook and run the checks.
5. End the admin session: `aws logout` for a root session, or delete the temporary admin access key / user (`aws iam delete-access-key`, `aws iam delete-user`).
6. Tick off item 2 in `docs/runbooks/rebuild-2026-12.md` ("Open items") and drop "(apply pending)" for `aws-bootstrap` in `docs/architecture.md`.

## Rotating the `agent` key

Owner admin session again (the guardrails block `agent-admin` from touching the user). An IAM user can hold two keys at a time.

```sh
export AWS_PROFILE=aws-bootstrap-admin
old_id=$(op read "op://Dev Keys/AWS agent/access key id")

# New key into the existing item: the current item JSON is read from a file
# descriptor, the new key from stdin, the result piped to `op item edit`.
aws iam create-access-key --user-name agent --output json \
  | jq --slurpfile item <(op item get "AWS agent" --vault "Dev Keys" --format json) '
      .AccessKey as $k | $item[0] | .fields |= map(
        if   .label == "access key id"     then .value = $k.AccessKeyId
        elif .label == "secret access key" then .value = $k.SecretAccessKey
        else . end)' \
  | op item edit "AWS agent" --vault "Dev Keys" >/dev/null
```

Then update `~/.aws/credentials` on both hosts (profile commands above), run the checks, and delete the old key: `aws iam delete-access-key --user-name agent --access-key-id "$old_id"`.
