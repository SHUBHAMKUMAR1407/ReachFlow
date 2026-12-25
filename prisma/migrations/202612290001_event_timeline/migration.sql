-- Workspace event paging, including a deterministic tie-breaker at equal timestamps.
CREATE INDEX "EmailEvent_workspaceId_occurredAt_id_idx"
  ON "EmailEvent"("workspaceId", "occurredAt", "id");
