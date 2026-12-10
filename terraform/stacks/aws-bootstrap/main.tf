locals {
  account_id       = "872096535821"
  state_bucket_arn = "arn:aws:s3:::bearylabs-platform-tfstate-euc1"
}

resource "aws_iam_user" "terraform_state" {
  name = "terraform-state"
  path = "/"

  lifecycle {
    # Console stores access-key descriptions as tags; force_destroy diffs after import.
    ignore_changes = [tags, force_destroy]
  }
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
