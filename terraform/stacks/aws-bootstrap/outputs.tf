output "terraform_state_user_arn" {
  description = "ARN of the IAM user used by the S3 state backend"
  value       = aws_iam_user.terraform_state.arn
}

output "agent_user_arn" {
  description = "ARN of the IAM user agent (source profile `agent`)"
  value       = aws_iam_user.agent.arn
}

output "agent_admin_role_arn" {
  description = "role_arn for the AWS CLI profile `agent-admin`"
  value       = aws_iam_role.agent_admin.arn
}

output "cloudtrail_bucket" {
  description = "S3 bucket with the CloudTrail logs, null if the trail is not managed here"
  value       = var.create_cloudtrail ? aws_s3_bucket.cloudtrail[0].id : null
}

output "agent_boundary_arn" {
  description = "permissions_boundary for every IAM role/user agents create"
  value       = aws_iam_policy.agent_boundary.arn
}
