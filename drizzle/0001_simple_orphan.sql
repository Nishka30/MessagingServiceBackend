ALTER TABLE "messages" ADD COLUMN "outbound_key" text;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_outbound_key_unique" UNIQUE("outbound_key");