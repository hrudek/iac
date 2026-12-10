# oci-network

VCN `cloud-vcn` in `eu-frankfurt-1`. Apply before `oci-unifi`.

```sh
export TF_VAR_tenancy_ocid="op://Dev Keys/OCI API key terraform/tenancy ocid"
export TF_VAR_compartment_id="op://Dev Keys/OCI API key terraform/tenancy ocid"
export TF_VAR_user_ocid="op://Dev Keys/OCI API key terraform/user ocid"
export TF_VAR_fingerprint="op://Dev Keys/OCI API key terraform/fingerprint"
export TF_VAR_private_key="op://Dev Keys/OCI API key terraform/private key"
op run -- terraform init
op run -- terraform plan
```
