import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import test from 'node:test';
import assert from 'node:assert/strict';

test(
  'campaign stack exposes queue, DLQ and processor',
  {
    skip: process.env.REACHFLOW_RUN_AWS_TESTS !== '1',
  },
  async () => {
    const client = new CloudFormationClient({});
    try {
      const result = await client.send(
        new DescribeStacksCommand({
          StackName: process.env.AWS_SAM_STACK_NAME || 'reachflow-campaign-stack',
        }),
      );
      const outputs = Object.fromEntries(
        (result.Stacks?.[0]?.Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue]),
      );
      assert.ok(outputs.CampaignQueueUrl?.endsWith('/reachflow-campaign-queue'));
      assert.ok(outputs.CampaignDLQUrl?.endsWith('/reachflow-campaign-dlq'));
      assert.ok(outputs.CampaignProcessorFunctionName);
    } finally {
      client.destroy();
    }
  },
);
