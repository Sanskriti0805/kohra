#!/usr/bin/env bash
# Publishes the website to Amplify Hosting. Deploy the service first (see README).
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_PAGER=""
socket=$(aws cloudformation describe-stacks --stack-name kohra --query "Stacks[0].Outputs[?OutputKey=='SocketUrl'].OutputValue" --output text | tr -d '\r')
python scripts/build-site.py "$socket"
app=$(aws amplify list-apps --query "apps[?name=='kohra'].appId | [0]" --output text | tr -d '\r')
if [ "$app" = None ]; then
  app=$(aws amplify create-app --name kohra --platform WEB --tags project=kohra --query app.appId --output text | tr -d '\r')
  aws amplify create-branch --app-id "$app" --branch-name live --stage PRODUCTION > /dev/null
fi
read -r job upload < <(aws amplify create-deployment --app-id "$app" --branch-name live --query "[jobId,zipUploadUrl]" --output text | tr -d '\r')
curl -sSf -T site.zip "$upload"
aws amplify start-deployment --app-id "$app" --branch-name live --job-id "$job" > /dev/null
for _ in $(seq 60); do
  status=$(aws amplify get-job --app-id "$app" --branch-name live --job-id "$job" --query job.summary.status --output text | tr -d '\r')
  case "$status" in SUCCEED) echo "https://live.$app.amplifyapp.com"; exit 0 ;; FAILED|CANCELLED) echo "Deployment $status"; exit 1 ;; esac
  sleep 3
done
echo "Still deploying"; exit 1
