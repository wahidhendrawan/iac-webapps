terraform {
  # terraform_data is built in to Terraform >= 1.4 and OpenTofu >= 1.6, so this
  # demo plans fully offline without providers or cloud credentials.
  required_version = ">= 1.6.0"
}

variable "name" {
  description = "Name recorded in the demo resource."
  type        = string
  default     = "iac-webapps-policy-demo"
}

resource "terraform_data" "demo" {
  input = {
    name    = var.name
    managed = "iac-webapps"
  }
}

output "demo_id" {
  description = "ID of the demo terraform_data resource."
  value       = terraform_data.demo.id
}
