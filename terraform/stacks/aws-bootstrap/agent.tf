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

# Guardrails: agents may build anything, but not switch off the audit trail
# or change the identities in this stack. Changes here need the owner's
# bootstrap admin key (docs/runbooks/aws.md).
resource "aws_iam_role_policy" "agent_admin_guardrails" {
  name = "guardrails"
  role = aws_iam_role.agent_admin.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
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
        Sid    = "KeepCloudTrailLogs"
        Effect = "Deny"
        Action = [
          "s3:DeleteBucket",
          "s3:DeleteBucketPolicy",
          "s3:PutBucketPolicy",
          "s3:PutLifecycleConfiguration",
          "s3:DeleteObject",
          "s3:DeleteObjectVersion",
          "s3:PutObject",
        ]
        Resource = [
          "arn:aws:s3:::${var.cloudtrail_bucket}",
          "arn:aws:s3:::${var.cloudtrail_bucket}/*",
        ]
      },
      {
        Sid    = "KeepBootstrapIdentities"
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
          "iam:Tag*",
          "iam:Untag*",
          "iam:Update*",
          "iam:Upload*",
        ]
        Resource = [
          aws_iam_user.agent.arn,
          aws_iam_user.terraform_state.arn,
          local.agent_admin_role_arn,
        ]
      },
    ]
  })
}
