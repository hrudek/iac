output "terraform_state_user_arn" {
  description = "ARN of the IAM user used by the S3 state backend"
  value       = aws_iam_user.terraform_state.arn
}
