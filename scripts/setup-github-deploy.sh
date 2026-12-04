#!/usr/bin/env bash
# One-time setup so .github/workflows/deploy.yml can deploy production when main changes.
# Run it once, signed in to gcloud as a project owner:  bash scripts/setup-github-deploy.sh
#
# Creates a deployer service account (bas-github) that GitHub can use only from HaRsH00000007/BuildAtScaleOS on
# the main branch, through keyless OIDC. It can submit Cloud Builds that run as bas-build; nothing else.
set -euo pipefail

P=project-e9cf601e-0348-4e90-87b
N=480970647327
REPO=HaRsH00000007/BuildAtScaleOS
SA=bas-github@$P.iam.gserviceaccount.com

gcloud iam service-accounts create bas-github --project=$P --display-name="GitHub Actions deployer (main branch)"

gcloud iam workload-identity-pools create github --project=$P --location=global --display-name="GitHub"
gcloud iam workload-identity-pools providers create-oidc buildatscale --project=$P --location=global \
  --workload-identity-pool=github --display-name="BuildAtScaleOS repo" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'"

gcloud iam service-accounts add-iam-policy-binding $SA --project=$P --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"

for role in roles/cloudbuild.builds.editor roles/serviceusage.serviceUsageConsumer roles/logging.viewer roles/storage.objectAdmin; do
  gcloud projects add-iam-policy-binding $P --member=serviceAccount:$SA --role=$role --condition=None >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding bas-build@$P.iam.gserviceaccount.com --project=$P \
  --role=roles/iam.serviceAccountUser --member=serviceAccount:$SA >/dev/null

echo "Done. Pushes to main now deploy production."
