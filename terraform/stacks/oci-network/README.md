# oci-network

VCN `cloud-vcn` in `eu-frankfurt-1`. Apply before `oci-unifi`.

```sh
export TF_VAR_tenancy_ocid="deadbolt://OCI API key terraform/tenancy-ocid"
export TF_VAR_compartment_id="deadbolt://OCI API key terraform/tenancy-ocid"
export TF_VAR_user_ocid="deadbolt://OCI API key terraform/user-ocid"
export TF_VAR_fingerprint="deadbolt://OCI API key terraform/fingerprint"
export TF_VAR_private_key="deadbolt://OCI API key terraform/private-key"
deadbolt run -- terraform init
deadbolt run -- terraform plan
```
