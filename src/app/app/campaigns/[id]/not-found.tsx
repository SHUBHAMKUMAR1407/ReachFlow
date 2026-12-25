import { EmptyState } from '@/components/dashboard/Shared';
export default function CampaignNotFound() {
  return <EmptyState title="Campaign not found" description="This campaign is unavailable in your current workspace." href="/app/campaigns" action="Back to campaigns" />;
}
