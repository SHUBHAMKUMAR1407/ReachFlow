import { ManagementPage } from '@/components/management/ManagementPage';
export default function Page({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) { return <ManagementPage module='suppression' searchParams={searchParams} />; }

