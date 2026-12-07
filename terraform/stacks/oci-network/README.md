# oci-network

VCN `cloud-vcn` in `eu-frankfurt-1` with internet gateway, public route table and subnet `cloud-subnet-public`. State: `s3://bearylabs-platform-tfstate-euc1/oci-network/terraform.tfstate`.

It replaces `terraform/live/fra-prod/oci-networking`, which keeps the old VCN until the old UniFi instance is gone. Both VCNs use `10.0.0.0/16`; that is fine because they are not peered.

Credentials come from the 1Password item "OCI API key terraform" (vault "Dev Keys"). `op run` resolves the references, so the private key stays in memory:

```sh
export TF_VAR_tenancy_ocid="op://Dev Keys/OCI API key terraform/tenancy ocid"
export TF_VAR_compartment_id="op://Dev Keys/OCI API key terraform/tenancy ocid"  # root compartment
export TF_VAR_user_ocid="op://Dev Keys/OCI API key terraform/user ocid"
export TF_VAR_fingerprint="op://Dev Keys/OCI API key terraform/fingerprint"
export TF_VAR_private_key="op://Dev Keys/OCI API key terraform/private key"
op run -- terraform init
op run -- terraform plan
```

The region defaults to `eu-frankfurt-1` in `variables.tf`. Apply this stack before `oci-unifi`, which reads its outputs.
