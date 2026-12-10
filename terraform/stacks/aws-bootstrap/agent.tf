# The `agent` access key is created with the AWS CLI so the secret stays out of state.

locals {
  agent_admin_role_arn = "arn:aws:iam::${local.account_id}:role/agent-admin"
  agent_boundary_arn   = "arn:aws:iam::${local.account_id}:policy/agent-boundary"
}

resource "aws_iam_user" "agent" {
  name = "agent"
  path = "/"

  lifecycle {
    # Console stores access-key descriptions as tags; keys are rotated by hand.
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
          # Session name carries the host so CloudTrail shows where a call came from.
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

# Shared by the agent-admin inline policy and agent-boundary so agent-created identities
# cannot escape them. Size limits: inline 10,240 chars, managed 6,144 (excl. whitespace).
locals {
  # Pre-existing unbounded identities/policies agents must not change.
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
      # CloudTrail writes via the bucket policy as a service principal, unaffected by this deny.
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
      # Identity Center could create admin identities outside IAM boundaries.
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
      Resource = concat([
        aws_iam_user.agent.arn,
        aws_iam_user.terraform_state.arn,
        local.agent_admin_role_arn,
        local.agent_boundary_arn,
      ], local.protected_iam_arns)
    },
    {
      # AddUserToGroup is authorized on the group, so an agent could otherwise join protected users to an admin group.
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
      # A missing boundary also matches StringNotEquals.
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
      # iam:PermissionsBoundary is unavailable for most of these, so scope by /agent/ path.
      # Passing service-linked roles is denied too: omit service_linked_role_arn.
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
