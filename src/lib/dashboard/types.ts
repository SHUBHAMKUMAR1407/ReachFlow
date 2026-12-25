export interface PerformancePoint { date: string; sent: number; opened: number; clicked: number; replied: number }
export interface DashboardMetrics {
  tracked:number; sent: number; delivered: number; opened: number; clicked: number; replied: number;
  openRate: number; clickRate: number; replyRate: number; activeCampaigns: number;
  contacts: number; accounts: number; campaigns: number;
}
export interface OverviewData { metrics: DashboardMetrics; series: PerformancePoint[]; from: string; through: string; days: number }
export interface CampaignRow {
  id: string; name: string; status: string; recipients: number; sent: number; openRate: number; replyRate: number; updatedAt: string;
}
export interface CampaignPage { rows: CampaignRow[]; page: number; pages: number; total: number }
export interface DashboardShellState {
  name: string; email: string; userMode: boolean; postgres: boolean; role: string;
  workspaceId: string | null; workspaceName: string; branding?: { logo?: string; brand?: string; color?: string }; verified: boolean;
  workspaces: { id: string; name: string; role: string }[];
}
export interface IntegrationStatus { name: string; scope: string; configured: boolean; status: string; description: string }
