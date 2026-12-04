#!/usr/bin/env bash
set -euo pipefail
STACK_NAME="${STACK_NAME:-reachflow-campaign-stack}"
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
output() {
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
QUEUE_URL="${QUEUE_URL:-$(output CampaignQueueUrl)}"
DLQ_URL="${DLQ_URL:-$(output CampaignDLQUrl)}"
LAMBDA_FUNCTION="${LAMBDA_FUNCTION:-$(output CampaignProcessorFunctionName)}"
for value in "$QUEUE_URL" "$DLQ_URL" "$LAMBDA_FUNCTION"; do
  [[ -n "$value" && "$value" != None ]] || { echo 'Missing resource configuration' >&2; exit 1; }
done
for queue in "$QUEUE_URL" "$DLQ_URL"; do
  aws sqs get-queue-attributes --queue-url "$queue" --attribute-names All --region "$REGION" --output json
done
aws logs tail "/aws/lambda/$LAMBDA_FUNCTION" --region "$REGION" --since 10m --format short
aws lambda get-function --function-name "$LAMBDA_FUNCTION" --region "$REGION" --query 'Configuration.[FunctionName,LastModified,Runtime,Timeout,MemorySize]' --output table
