variable "create_cloudtrail" {
  description = "Create the account trail. Set to false if a multi-region trail already exists (check before the first apply, docs/runbooks/aws.md)."
  type        = bool
  default     = true
}

variable "cloudtrail_name" {
  description = "Name of the multi-region management-events trail"
  type        = string
  default     = "account"
}

variable "cloudtrail_bucket" {
  description = "S3 bucket receiving the CloudTrail logs"
  type        = string
  default     = "bearylabs-platform-cloudtrail-euc1"
}

variable "cloudtrail_retention_days" {
  description = "Days CloudTrail log files are kept in S3"
  type        = number
  default     = 365
}

variable "budget_limit_usd" {
  description = "Monthly cost budget for the account in USD"
  type        = number
  default     = 10
}

variable "budget_email" {
  description = "Address for budget alerts. No default: the repo is public; pass it as TF_VAR_budget_email."
  type        = string
  sensitive   = true
}
