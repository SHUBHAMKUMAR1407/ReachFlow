"""Optional read-only stack checks; skipped unless explicitly enabled."""
import os
import unittest


@unittest.skipUnless(os.environ.get('REACHFLOW_RUN_AWS_TESTS') == '1',
                     'Live AWS checks require explicit opt-in')
class CampaignStackTests(unittest.TestCase):
    def test_worker_stack_outputs(self):
        import boto3
        stack_name = os.environ.get('AWS_SAM_STACK_NAME', 'reachflow-campaign-stack')
        response = boto3.client('cloudformation').describe_stacks(StackName=stack_name)
        outputs = {item['OutputKey']: item['OutputValue']
                   for item in response['Stacks'][0]['Outputs']}
        self.assertTrue(outputs['CampaignQueueUrl'].endswith('/reachflow-campaign-queue'))
        self.assertTrue(outputs['CampaignDLQUrl'].endswith('/reachflow-campaign-dlq'))
        self.assertTrue(outputs['CampaignProcessorFunctionName'])


if __name__ == '__main__':
    unittest.main()
