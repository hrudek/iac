# IAM user that every other stack uses for the S3 state backend. Created by
# hand on 2026-05-12 and imported here unchanged. The state bucket itself
# (bearylabs-platform-tfstate-euc1, versioning enabled) is not managed yet.

locals {
  account_id       = "872096535821"
  state_bucket_arn = "arn:aws:s3:::bearylabs-platform-tfstate-euc1"
}

import {
  to = aws_iam_user.terraform_state
  id = "terraform-state"
}

resource "aws_iam_user" "terraform_state" {
  name = "terraform-state"
  path = "/"

  lifecycle {
    # The console stores access-key descriptions as user tags keyed by the key
    # ID; keys are rotated by hand, so their tags stay out of Terraform.
    # force_destroy only exists in state and shows as a diff after import.
    ignore_changes = [tags, force_destroy]
  }
}

import {
  to = aws_iam_user_policy.s3_bucket_config
  id = "terraform-state:s3-bucket-config"
}

resource "aws_iam_user_policy" "s3_bucket_config" {
  name = "s3-bucket-config"
  user = aws_iam_user.terraform_state.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "BucketConfig"
        Effect = "Allow"
        Action = [
          "s3:ListBucket",
          "s3:GetBucketLocation",
          "s3:GetBucketVersioning",
          "s3:PutBucketVersioning",
          "s3:GetEncryptionConfiguration",
          "s3:PutEncryptionConfiguration",
        ]
        Resource = local.state_bucket_arn
      },
      {
        Sid      = "StateObjects"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${local.state_bucket_arn}/*"
      },
    ]
  })
}
