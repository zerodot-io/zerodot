CREATE INDEX "invitation_pending_email_idx" ON "invitation" USING btree ("email") WHERE "invitation"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "invitation_org_pending_expires_idx" ON "invitation" USING btree ("organization_id","expires_at","created_at" DESC NULLS LAST) WHERE "invitation"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "member_user_org_idx" ON "member" USING btree ("user_id","organization_id");--> statement-breakpoint
CREATE INDEX "user_created_id_idx" ON "user" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "run_org_status_created_idx" ON "run" USING btree ("organization_id","status","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "run_created_idx" ON "run" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "run_finished_idx" ON "run" USING btree ("finished_at") WHERE "run"."finished_at" is not null and "run"."started_at" is not null;--> statement-breakpoint
CREATE INDEX "run_active_workflow_idx" ON "run" USING btree ("workflow_id") WHERE "run"."status" in ('queued', 'running', 'waiting');--> statement-breakpoint
CREATE INDEX "trigger_webhook_address_idx" ON "trigger" USING btree (coalesce(nullif("config"->>'path', ''), "config"->>'token')) WHERE "trigger"."type" = 'webhook';--> statement-breakpoint
CREATE INDEX "trigger_org_type_idx" ON "trigger" USING btree ("organization_id","type");--> statement-breakpoint
CREATE INDEX "error_stats_bucket_idx" ON "error_stats" USING btree ("bucket_start");--> statement-breakpoint
CREATE INDEX "node_stats_bucket_idx" ON "node_stats" USING btree ("bucket_start");--> statement-breakpoint
CREATE INDEX "run_stats_bucket_idx" ON "run_stats" USING btree ("bucket_start");--> statement-breakpoint
CREATE INDEX "data_table_row_updated_idx" ON "data_table_row" USING btree ("table_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "workflow_org_name_pattern_idx" ON "workflow" USING btree ("organization_id","name" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "workflow_version_workflow_created_idx" ON "workflow_version" USING btree ("workflow_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);