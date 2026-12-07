# Admin access for coding agents (ADR 0012). The IAM user `agent` can do
# nothing but assume the role `agent-admin`; the role has AdministratorAccess
# for one hour. Every agent session shows up in CloudTrail as
# assumed-role/agent-admin/<role_session_name>.
#
# The access key of `agent` is created with the AWS CLI, not with
# aws_iam_access_key, so the secret never lands in the Terraform state (see
# docs/runbooks/aws.md).

locals {
  agent_admin_role_arn = "arn:aws:iam::${local.account_id}:role/agent-admin"
  agent_boundary_arn   = "arn:aws:iam::${local.account_id}:policy/agent-boundary"
}

resource "aws_iam_user" "agent" {
  name = "agent"
  path = "/"

  lifecycle {
    # The console stores access-key descriptions as user tags keyed by the
    # key ID; keys are rotated by hand, so their tags stay out of Terraform.
    ignore_changes = [tags]
  }
}

resource "aws_iam_user_policy" "agent_assume_admin" {
  name = "assume-agent-admin"
  user = aws_iam_user.agent.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "AssumeAgentAdmin"
        Effect   = "Allow"
        Action   = "sts:AssumeRole"
        Resource = local.agent_admin_role_arn
      },
      {
        Sid      = "WhoAmI"
        Effect   = "Allow"
        Action   = "sts:GetCallerIdentity"
        Resource = "*"
      },
    ]
  })
}

resource "aws_iam_role" "agent_admin" {
  name                 = "agent-admin"
  description          = "Admin role for coding agents, assumed by IAM user agent (ADR 0012)"
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "OnlyAgentUser"
        Effect    = "Allow"
        Principal = { AWS = aws_iam_user.agent.arn }
        Action    = "sts:AssumeRole"
        Condition = {
          # Session names name the host (agent-devbox, agent-hp-elitebook),
          # so CloudTrail shows where a call came from.
          StringLike = { "sts:RoleSessionName" = "agent-*" }
        }
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "agent_admin" {
  role       = aws_iam_role.agent_admin.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

# Guardrails (ADR 0012). The same deny statements sit in two places:
#
# - inline policy `guardrails` on agent-admin, and
# - managed policy `agent-boundary`, the permissions boundary every IAM role
#   or user created by an agent must carry (enforced by RequireBoundary).
#
# So an agent cannot escape the guardrails by creating a new admin role or
# user: that identity is capped by the boundary, which contains the same
# denies, including RequireBoundary itself. Roles that trust an OIDC or SAML
# provider an agent creates (iam:CreateOpenIDConnectProvider/CreateSAMLProvider)
# are still created with iam:CreateRole, so they carry the boundary as well.
# Service-linked roles (iam:CreateServiceLinkedRole) cannot have a boundary;
# their permissions are fixed by AWS and cannot be changed.
#
# Identities that agents did not create (no boundary, path other than /agent/)
# cannot be taken over: their policies cannot be changed (OnlyBoundedPolicies),
# and they get no new credentials, trust policy, path or PassRole (AgentPaths).
# Roles and users agents create live under path /agent/.
#
# Changes here need the owner's bootstrap admin session (docs/runbooks/aws.md).
# Size limits: inline role policies 10,240 chars, managed policies 6,144
# chars (whitespace not counted); see docs/decisions/0012 for current sizes.
locals {
  # Pre-existing roles, users and their customer-managed policies that stay
  # without the boundary and must not be changed by agents (runbook step 1).
  protected_iam_arns = []

  guardrail_statements = [
    {
      Sid    = "KeepCloudTrail"
      Effect = "Deny"
      Action = [
        "cloudtrail:DeleteTrail",
        "cloudtrail:StopLogging",
        "cloudtrail:UpdateTrail",
        "cloudtrail:PutEventSelectors",
        "cloudtrail:PutInsightSelectors",
      ]
      Resource = "arn:aws:cloudtrail:*:${local.account_id}:trail/${var.cloudtrail_name}"
    },
    {
      # Log bucket and its objects, and the state bucket's configuration, are
      # read-only for agents. CloudTrail writes through the bucket policy as a
      # service principal, which this deny does not touch. State objects are
      # read and written by terraform-state (backend), not by agent-admin.
      Sid       = "ReadOnlyBuckets"
      Effect    = "Deny"
      NotAction = ["s3:Get*", "s3:List*"]
      Resource = [
        "arn:aws:s3:::${var.cloudtrail_bucket}",
        "arn:aws:s3:::${var.cloudtrail_bucket}/*",
        local.state_bucket_arn,
      ]
    },
    {
      Sid      = "KeepStateObjects"
      Effect   = "Deny"
      Action   = ["s3:DeleteObjectVersion", "s3:PutObjectAcl", "s3:PutObjectVersionAcl"]
      Resource = "${local.state_bucket_arn}/*"
    },
    {
      Sid      = "KeepBudget"
      Effect   = "Deny"
      Action   = ["budgets:ModifyBudget", "budgets:DeleteBudget"]
      Resource = "arn:aws:budgets::${local.account_id}:budget/${aws_budgets_budget.monthly.name}"
    },
    {
      # Account settings, Organizations and IAM Identity Center (which can
      # create admin identities outside IAM and its boundaries).
      Sid      = "NoAccountLevelChanges"
      Effect   = "Deny"
      Action   = ["organizations:*", "account:*", "sso:*", "identitystore:*"]
      Resource = "*"
    },
    {
      Sid    = "KeepProtectedIam"
      Effect = "Deny"
      Action = [
        "iam:Add*",
        "iam:Attach*",
        "iam:Change*",
        "iam:Create*",
        "iam:Deactivate*",
        "iam:Delete*",
        "iam:Detach*",
        "iam:Enable*",
        "iam:Put*",
        "iam:Remove*",
        "iam:Reset*",
        "iam:Resync*",
        "iam:Set*",
        "iam:Tag*",
        "iam:Untag*",
        "iam:Update*",
        "iam:Upload*",
      ]
      # The role covers its inline policy `guardrails` (Put/DeleteRolePolicy)
      # and its boundary (Put/DeleteRolePermissionsBoundary); the boundary
      # policy covers new versions, default version and deletion.
      Resource = concat([
        aws_iam_user.agent.arn,
        aws_iam_user.terraform_state.arn,
        local.agent_admin_role_arn,
        local.agent_boundary_arn,
      ], local.protected_iam_arns)
    },
    {
      # AddUserToGroup is authorized on the group, not the user, so without
      # this an agent could put terraform-state or agent into a new admin
      # group. Agents do not get groups at all.
      Sid      = "NoGroups"
      Effect   = "Deny"
      Action   = ["iam:AddUserToGroup", "iam:AttachGroupPolicy", "iam:PutGroupPolicy"]
      Resource = "arn:aws:iam::${local.account_id}:group/*"
    },
    {
      Sid    = "RequireBoundary"
      Effect = "Deny"
      Action = [
        "iam:CreateRole",
        "iam:CreateUser",
        "iam:PutRolePermissionsBoundary",
        "iam:PutUserPermissionsBoundary",
      ]
      Resource  = "*"
      Condition = { StringNotEquals = { "iam:PermissionsBoundary" = local.agent_boundary_arn } }
    },
    {
      # Policies of roles and users without the boundary (pre-existing ones)
      # stay as they are. A missing boundary also matches StringNotEquals.
      Sid    = "OnlyBoundedPolicies"
      Effect = "Deny"
      Action = [
        "iam:AttachRolePolicy",
        "iam:DetachRolePolicy",
        "iam:PutRolePolicy",
        "iam:DeleteRolePolicy",
        "iam:AttachUserPolicy",
        "iam:DetachUserPolicy",
        "iam:PutUserPolicy",
        "iam:DeleteUserPolicy",
      ]
      Resource  = "*"
      Condition = { StringNotEquals = { "iam:PermissionsBoundary" = local.agent_boundary_arn } }
    },
    {
      Sid      = "KeepBoundaries"
      Effect   = "Deny"
      Action   = ["iam:DeleteRolePermissionsBoundary", "iam:DeleteUserPermissionsBoundary"]
      Resource = "*"
    },
    {
      # iam:PermissionsBoundary is not available for most of these actions, so
      # they are scoped by path: new roles and users go under /agent/; boundary
      # attachment, trust policies, PassRole, user path changes and user
      # credentials only there (bounding a pre-existing identity is the owner's
      # job, runbook step 1). Explicitly passing a service-linked role
      # (role/aws-service-role/*) is denied too: omit service_linked_role_arn. Role
      # paths cannot be changed, and pre-existing identities are not under
      # /agent/. The user `agent` (path /) stays owner-managed.
      Sid    = "AgentPaths"
      Effect = "Deny"
      Action = [
        "iam:CreateRole",
        "iam:CreateUser",
        "iam:PutRolePermissionsBoundary",
        "iam:PutUserPermissionsBoundary",
        "iam:UpdateAssumeRolePolicy",
        "iam:PassRole",
        "iam:UpdateUser",
        "iam:CreateAccessKey",
        "iam:UpdateAccessKey",
        "iam:CreateLoginProfile",
        "iam:UpdateLoginProfile",
        "iam:CreateServiceSpecificCredential",
        "iam:UpdateServiceSpecificCredential",
        "iam:ResetServiceSpecificCredential",
        "iam:UploadSSHPublicKey",
        "iam:UpdateSSHPublicKey",
        "iam:UploadSigningCertificate",
        "iam:UpdateSigningCertificate",
      ]
      NotResource = [
        "arn:aws:iam::${local.account_id}:role/agent/*",
        "arn:aws:iam::${local.account_id}:user/agent/*",
      ]
    },
  ]
}

resource "aws_iam_role_policy" "agent_admin_guardrails" {
  name = "guardrails"
  role = aws_iam_role.agent_admin.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = local.guardrail_statements
  })
}

resource "aws_iam_policy" "agent_boundary" {
  name        = "agent-boundary"
  description = "Permissions boundary for every IAM role/user created by agents (ADR 0012)"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [{ Sid = "AllowAll", Effect = "Allow", Action = "*", Resource = "*" }],
      local.guardrail_statements,
    )
  })
}
