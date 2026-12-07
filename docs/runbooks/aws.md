# AWS account 872096535821

Identities, audit trail and budget live in `terraform/stacks/aws-bootstrap` ([ADR 0012](../decisions/0012-aws-agent-admin-role.md)).

| Identity | Rights | Used for |
|---|---|---|
| user `terraform-state` | state bucket `bearylabs-platform-tfstate-euc1` only | Terraform S3 backend of every stack |
| user `agent` | `sts:AssumeRole` on `agent-admin`, `sts:GetCallerIdentity` | source profile for `agent-admin` |
| role `agent-admin` | `AdministratorAccess` minus guardrails, 1 h sessions | everything agents build (Terraform provider, AWS CLI) |
| owner admin session | full | `aws-bootstrap` applies and `agent` key rotation only |

## Profiles on hosts (devbox, hp-elitebook)

`~/.aws/credentials` (static keys from 1Password "Dev Keys"). `op inject` resolves the references inside its own process, so no secret appears as a command-line argument (`ps`, shell history). This overwrites the file: add any other profiles the host needs to the template first.

```sh
umask 077 && mkdir -p ~/.aws
op inject --force --out-file ~/.aws/credentials <<'TEMPLATE'
[agent]
aws_access_key_id     = {{ op://Dev Keys/AWS agent/access key id }}
aws_secret_access_key = {{ op://Dev Keys/AWS agent/secret access key }}

[terraform-state]
aws_access_key_id     = {{ op://Dev Keys/AWS terraform-state/access key id }}
aws_secret_access_key = {{ op://Dev Keys/AWS terraform-state/secret access key }}
TEMPLATE
chmod 600 ~/.aws/credentials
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

- Everything is a Terraform stack under `terraform/stacks/<stack>/`. The backend in `versions.tf` keeps `profile = "terraform-state"` (all stacks do; state objects are read and written by `terraform-state`, not by `agent-admin`); the `provider "aws"` block sets no profile and gets `allowed_account_ids = ["872096535821"]`.
- Run with `AWS_PROFILE=agent-admin terraform plan` / `apply`. The CLI refreshes the 1 h role session by itself.
- `aws-bootstrap` is not for agents: the guardrails deny the IAM and CloudTrail changes it makes.
- Every IAM role or user an agent creates **must** set `path = "/agent/"` and `permissions_boundary` to the `agent-boundary` policy; `iam:CreateRole`/`iam:CreateUser` without them is denied, and so is removing a boundary. The boundary allows everything except the guardrails, so it does not limit what the role's own policies grant. Trust policy changes, `iam:PassRole`, user path changes and user credentials (access keys, passwords, SSH keys, service credentials, signing certificates) only work under `/agent/`. Example, a Lambda execution role:

  ```hcl
  data "aws_caller_identity" "current" {}

  resource "aws_iam_role" "lambda" {
    name                 = "my-function"
    path                 = "/agent/"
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

- Roles and users without the boundary (the owner's and any that existed before) are off limits: no policy changes, trust changes, credentials or `iam:PassRole`.
- IAM groups are not available: `iam:AddUserToGroup`, `iam:AttachGroupPolicy` and `iam:PutGroupPolicy` are denied on every group. Attach policies to roles (or, rarely, users) directly.
- Also denied: anything but reads on the log bucket and on the state bucket itself (policy, versioning, lifecycle, ACLs, ...), deleting old state versions and changing state object ACLs, the budget `monthly-total`, and any Organizations, Account, IAM Identity Center (`sso`, `identitystore`) call. Full list: [ADR 0012](../decisions/0012-aws-agent-admin-role.md).
- Who did what: `aws cloudtrail lookup-events --lookup-attributes AttributeKey=Username,AttributeValue=agent-devbox` (90 days), older events in `s3://bearylabs-platform-cloudtrail-euc1/AWSLogs/` (365 days).

## IAM audits

**Identities without the boundary.** Every role (except service-linked ones) and user without `agent-boundary`, with the principals each role trusts:

```sh
aws iam get-account-authorization-details --filter Role User --output json | jq -r '
  (.RoleDetailList[]
     | select((.Path | startswith("/aws-service-role/")) | not)
     | select(.PermissionsBoundary == null)
     | "role \(.Arn)  trust: \([.AssumeRolePolicyDocument.Statement[].Principal] | tostring)"),
  (.UserDetailList[] | select(.PermissionsBoundary == null) | "user \(.Arn)")'
```

Expected: `role/agent-admin`, `user/agent`, `user/terraform-state` (plus `user/bootstrap-admin` until step 4 of the bootstrap). Every other entry must be one of:

- **deleted** (`aws iam delete-role` / `delete-user` after removing its policies, instance profiles, keys);
- **bounded**: `aws iam put-role-permissions-boundary --role-name <name> --permissions-boundary arn:aws:iam::872096535821:policy/agent-boundary` (or `put-user-permissions-boundary --user-name`). Run this from the owner's session: agents cannot attach the boundary to identities outside `/agent/`;
- **protected**: its ARN and the ARNs of its customer-managed policies go into `protected_iam_arns` in `terraform/stacks/aws-bootstrap/agent.tf`, then apply. Only acceptable if no existing compute (Lambda, EC2, ECS) uses it (an agent could change that code and act as the role) and its trust policy does not name this account (`arn:aws:iam::872096535821:root` or any principal in it) or `*`; otherwise `agent-admin` can still assume it.

Without any action the guardrails already block boundary, policy, trust, credential and PassRole changes on such an identity. What they cannot block is assuming a role whose trust names this account, and new versions of customer-managed policies attached to it; that is what the three options above close.

**What agents left behind.** Roles and users under `/agent/`, their access keys, and identity providers. Look for trusts to other accounts, `Federated` principals and `*`:

```sh
aws iam get-account-authorization-details --filter Role User --output json | jq -r '
  (.RoleDetailList[] | select(.Path | startswith("/agent/"))
     | "role \(.Arn)  trust: \([.AssumeRolePolicyDocument.Statement[].Principal] | tostring)"),
  (.UserDetailList[] | select(.Path | startswith("/agent/")) | "user \(.Arn)")'
for u in $(aws iam list-users --path-prefix /agent/ --query 'Users[].UserName' --output text); do
  aws iam list-access-keys --user-name "$u" --query 'AccessKeyMetadata[].[UserName,AccessKeyId,Status,CreateDate]' --output text
done
aws iam list-open-id-connect-providers --output text
aws iam list-saml-providers --output text
```

## Bootstrap apply (owner, once)

Needs the temporary IAM user `bootstrap-admin` (`AdministratorAccess`, created by the owner) with an access key as profile `aws-bootstrap-admin`. It is deleted in step 4, **before** the `agent` key exists. Done on 2026-12-07 (PR #12); that run also imported `terraform-state` and its inline policy (the import blocks are removed since). Kept as a record.

```sh
cd terraform/stacks/aws-bootstrap
export AWS_PROFILE=aws-bootstrap-admin          # provider; the backend keeps profile terraform-state
aws sts get-caller-identity                     # account 872096535821, user/bootstrap-admin

# 1. Existing identities: run "Identities without the boundary" (IAM audits above).
#    Delete or protect every unexpected entry (bound ones after step 3, the policy is created there).

# 2. Existing trail or budget? Expect empty output.
aws cloudtrail describe-trails --query 'trailList[].[Name,IsMultiRegionTrail,S3BucketName]' --output text
aws budgets describe-budgets --account-id 872096535821 --query 'Budgets[].BudgetName' --output text
# If a multi-region trail exists, reuse it and protect its bucket:
#   export TF_VAR_create_cloudtrail=false TF_VAR_cloudtrail_name=<its name> TF_VAR_cloudtrail_bucket=<its S3BucketName>
# TF_VAR_cloudtrail_bucket must be that trail's bucket, otherwise the guardrails protect a bucket that does not exist.

# 3. Plan and apply.
export TF_VAR_budget_email='<owner address>'    # not in the repo
terraform init
terraform plan -out=tfplan
#    the 2026-12-07 run showed: 2 to import (aws_iam_user.terraform_state, aws_iam_user_policy.s3_bucket_config),
#            14 to add, 0 to change, 0 to destroy (7 to add with TF_VAR_create_cloudtrail=false)
terraform apply tfplan && rm tfplan
```

4. Delete `bootstrap-admin`, from a root `aws login` session (profile `aws-root`) or in the console. A user cannot cleanly delete itself: detaching its policy ends its rights.

   ```sh
   export AWS_PROFILE=aws-root
   u=bootstrap-admin
   for k in $(aws iam list-access-keys --user-name "$u" --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
     aws iam delete-access-key --user-name "$u" --access-key-id "$k"
   done
   aws iam delete-login-profile --user-name "$u" 2>/dev/null || true
   aws iam detach-user-policy --user-name "$u" --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
   aws iam delete-user --user-name "$u"
   ```

   Remove the `[aws-bootstrap-admin]` section from `~/.aws/credentials`. Run the "Identities without the boundary" audit again: only `agent-admin`, `agent`, `terraform-state`.

5. Access key for `agent`, still as `aws-root`, straight into 1Password: the secret goes through pipes only, never into a command-line argument (ps, shell history), the state or the screen.

   ```sh
   aws iam create-access-key --user-name agent --output json \
     | jq '{title: "AWS agent", category: "API_CREDENTIAL", fields: [
         {id: "access_key_id",     type: "STRING",    label: "access key id",     value: .AccessKey.AccessKeyId},
         {id: "secret_access_key", type: "CONCEALED", label: "secret access key", value: .AccessKey.SecretAccessKey}]}' \
     | op item create --vault "Dev Keys" - >/dev/null
   op read "op://Dev Keys/AWS agent/access key id"   # check: the new key ID
   ```

6. Set up the profiles above on the devbox and the EliteBook and run the checks. End the root session (`aws logout`).
7. Tick off item 2 in `docs/runbooks/rebuild-2026-12.md` ("Open items") and drop "(apply pending)" for `aws-bootstrap` in `docs/architecture.md`.

## Rotating the `agent` key

Owner only, from a root `aws login` session (the guardrails block `agent-admin` from touching the user). An IAM user can hold two keys at a time.

```sh
export AWS_PROFILE=aws-root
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

Then update `~/.aws/credentials` on both hosts (`op inject` above), run the checks, and delete the old key: `aws iam delete-access-key --user-name agent --access-key-id "$old_id"`.

Rotation only replaces the `agent` key. Users, access keys, roles and trusts (other accounts, OIDC/SAML providers) that agents created keep working. If the key may have leaked, run both [IAM audits](#iam-audits) and delete everything under `/agent/` you do not recognise, plus any unknown identity provider; check CloudTrail for the sessions that created them.

## Rotating the `terraform-state` key

Owner only, from a root `aws login` session: the guardrails deny `agent-admin` every credential action on `terraform-state` (checked 2026-12-07: `iam:CreateAccessKey` → explicit deny). Agents may still read the key list (`aws iam list-access-keys`, `get-access-key-last-used`).

The user holds at most two keys. If it already has two, first remove the one that is **not** in 1Password (step 1), then create the new one.

```sh
export AWS_PROFILE=aws-root
cur_id=$(op read "op://Dev Keys/AWS terraform-state/access key id")

# 1. Which keys exist, which one 1Password holds, when each was last used
for k in $(aws iam list-access-keys --user-name terraform-state --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
  echo "$k $( [ "$k" = "$cur_id" ] && echo '(1Password)') $(aws iam get-access-key-last-used --access-key-id "$k" --query 'AccessKeyLastUsed.LastUsedDate' --output text)"
done
# A key that is not in 1Password: deactivate, wait a few days for failures, then delete.
aws iam update-access-key --user-name terraform-state --access-key-id <stale_id> --status Inactive
# Only after a few days without failures (separate step, do not paste with the line above):
#   aws iam delete-access-key --user-name terraform-state --access-key-id <stale_id>

# 2. New key into the existing item (same pattern as for `agent`)
aws iam create-access-key --user-name terraform-state --output json \
  | jq --slurpfile item <(op item get "AWS terraform-state" --vault "Dev Keys" --format json) '
      .AccessKey as $k | $item[0] | .fields |= map(
        if   .label == "access key id"     then .value = $k.AccessKeyId
        elif .label == "secret access key" then .value = $k.SecretAccessKey
        else . end)' \
  | op item edit "AWS terraform-state" --vault "Dev Keys" >/dev/null
```

3. Update `~/.aws/credentials` on the devbox and the EliteBook (`op inject` above) and check `AWS_PROFILE=terraform-state aws sts get-caller-identity` plus one `mise run tf:plan <stack>`.
4. Deactivate `$cur_id` (`update-access-key --status Inactive`), run a plan from every host again, then delete it.

State at 2026-12-07: two active keys. The one created 2026-12-06 is in 1Password and in use; the one created 2026-05-12 is not in 1Password and stale: step 1 removes it.
