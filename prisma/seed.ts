/** Fictional local draft fixtures only. Never sends email or creates EmailJob rows. */
import { createHash } from "node:crypto";

async function main() {
  if (process.env.NODE_ENV !== "development" || process.env.REACHFLOW_ALLOW_SEED !== "true") {
    throw new Error("Seeding requires NODE_ENV=development and REACHFLOW_ALLOW_SEED=true.");
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Parent configuration must supply DATABASE_URL.");
  const databaseUrl = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
    !["localhost", "127.0.0.1", "[::1]", "::1"].includes(databaseUrl.hostname)
  ) {
    throw new Error("Fictional seed is restricted to a local PostgreSQL database.");
  }

  // Load the generated client only after all environment guards pass.
  const { PrismaClient } = await import("@/generated/prisma/client");
  const { WorkspaceRole, CampaignStatus } = await import("@/generated/prisma/enums");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const ids = {
    user: "00000000-0000-4000-8000-000000000001",
    workspace: "00000000-0000-4000-8000-000000000002",
    member: "00000000-0000-4000-8000-000000000003",
    contact: "00000000-0000-4000-8000-000000000004",
    list: "00000000-0000-4000-8000-000000000005",
    listMember: "00000000-0000-4000-8000-000000000006",
    template: "00000000-0000-4000-8000-000000000007",
    campaign: "00000000-0000-4000-8000-000000000008",
  };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.upsert({
        where: { id: ids.user }, update: {},
        create: { id: ids.user, email: "demo.operator@example.invalid", name: "Fictional Demo Operator" },
      });
      await tx.workspace.upsert({
        where: { id: ids.workspace }, update: {},
        create: { id: ids.workspace, name: "Fictional Local Demo", slug: "fictional-local-demo" },
      });
      await tx.workspaceMember.upsert({
        where: { workspaceId_id: { workspaceId: ids.workspace, id: ids.member } }, update: {},
        create: { id: ids.member, workspaceId: ids.workspace, userId: ids.user, role: WorkspaceRole.OWNER },
      });
      await tx.contact.upsert({
        where: { workspaceId_id: { workspaceId: ids.workspace, id: ids.contact } }, update: {},
        create: {
          id: ids.contact, workspaceId: ids.workspace, email: "avery@example.invalid",
          normalizedEmail: "avery@example.invalid", firstName: "Avery", lastName: "Example", company: "Fictional Studio",
        },
      });
      await tx.contactList.upsert({
        where: { workspaceId_id: { workspaceId: ids.workspace, id: ids.list } }, update: {},
        create: { id: ids.list, workspaceId: ids.workspace, name: "Fictional contacts" },
      });
      await tx.contactListMember.upsert({
        where: { workspaceId_id: { workspaceId: ids.workspace, id: ids.listMember } }, update: {},
        create: { id: ids.listMember, workspaceId: ids.workspace, contactListId: ids.list, contactId: ids.contact },
      });
      const content = {
        subject: "Fictional draft — local preview only",
        htmlBody: "<p>Hello Avery,</p><p>This fictional message is for a local draft preview.</p>",
        textBody: "Hello Avery,\nThis fictional message is for a local draft preview.",
      };
      await tx.emailTemplate.upsert({
        where: { workspaceId_id: { workspaceId: ids.workspace, id: ids.template } }, update: {},
        create: { id: ids.template, workspaceId: ids.workspace, name: "Fictional draft", ...content },
      });
      await tx.campaign.upsert({
        where: { workspaceId_id: { workspaceId: ids.workspace, id: ids.campaign } }, update: {},
        create: {
          id: ids.campaign, workspaceId: ids.workspace, name: "Fictional local draft",
          status: CampaignStatus.DRAFT, contactListId: ids.list, emailTemplateId: ids.template,
          requestKey: "fictional-local-draft-v1",
          contentHash: createHash("sha256").update(JSON.stringify(content)).digest("hex"),
          subject: content.subject, htmlContent: content.htmlBody, textBody: content.textBody,
        },
      });
    });
    console.info("Fictional draft seed complete. No accounts, recipients, tokens, or email jobs created.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  // Do not print adapter errors: connection details may contain credentials.
  console.error("Local seed failed. Check the development flags, local database, and generated Prisma client.");
  process.exitCode = 1;
});
