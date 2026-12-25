import 'server-only';
import type { Prisma } from '@/generated/prisma/client';

/** Call under the campaign lock or address lock, before releasing a consent fence. */
export async function stopPendingSteps(tx:Prisma.TransactionClient,workspaceId:string,
  recipients:Prisma.CampaignRecipientWhereInput,now:Date) {
  const affected = {workspaceId,campaignRecipient:{...recipients,workspaceId,consentAt:{not:null}}};
  await tx.deliveryAttempt.updateMany({
    where:{workspaceId,status:'CLAIMED',emailJob:affected},
    data:{status:'SUPPRESSED',completedAt:now,errorCode:'WORKFLOW_STOPPED'},
  });
  await tx.emailJob.updateMany({
    where:{...affected,status:{in:['PENDING','RETRY','CLAIMED']}},
    data:{status:'SUPPRESSED',lastErrorCode:'WORKFLOW_STOPPED',leaseToken:null,leaseExpiresAt:null},
  });
}
