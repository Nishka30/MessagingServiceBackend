import type { FastifyInstance } from 'fastify';
import type { InboundEventsRepo } from '../../db/inbound-events.repo.js';
import type { OutboxRepo } from '../../outbox/repo.js';
import type { WhatsAppCloudProvider } from '../../providers/whatsapp/provider.js';

export interface WhatsAppWebhookDeps {
  provider: WhatsAppCloudProvider;
  inboundEventsRepo: InboundEventsRepo;
  outboxRepo: OutboxRepo;
}

export function whatsappWebhookRoutes(deps: WhatsAppWebhookDeps) {
  return async function (app: FastifyInstance): Promise<void> {
    // Encapsulated parser: keep exact raw bytes for HMAC verification, plus parsed JSON.
    app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
      const buf = body as Buffer;
      (req as unknown as { rawBody: Buffer }).rawBody = buf;
      try {
        done(null, buf.length ? JSON.parse(buf.toString('utf8')) : {});
      } catch (err) {
        (err as { statusCode?: number }).statusCode = 400;
        done(err as Error);
      }
    });

    app.get('/webhooks/whatsapp', async (req, reply) => {
      const challenge = deps.provider.verifyChallenge(req.query as Record<string, unknown>);
      if (challenge === null) return reply.code(403).send();
      return reply.code(200).type('text/plain').send(challenge);
    });

    app.post('/webhooks/whatsapp', async (req, reply) => {
      const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody ?? Buffer.alloc(0);
      const sig = req.headers['x-hub-signature-256'];
      if (typeof sig !== 'string' || !deps.provider.verifySignature(rawBody, sig)) {
        return reply.code(401).send();
      }
      const body = req.body;
      let events: ReturnType<WhatsAppCloudProvider['parseInbound']> = [];
      try {
        events = deps.provider.parseInbound(body);
      } catch (err) {
        req.log.error({ err }, 'whatsapp parse failed');
      }
      for (const ev of events) {
        try {
          const isMsg = ev.kind === 'message';
          const item = ev.kind === 'message' ? ev.message : ev.status;
          const eventKey =
            ev.kind === 'message'
              ? `msg:${ev.message.providerMessageId}`
              : `status:${ev.status.providerMessageId}:${ev.status.status}`;
          const { inserted, id } = await deps.inboundEventsRepo.insertIfNew({
            eventKey,
            provider: 'whatsapp',
            providerMessageId: item.providerMessageId,
            kind: ev.kind,
            payload: item,
            rawPost: body,
          });
          if (!inserted) continue;
          await deps.outboxRepo.enqueue({
            type: isMsg ? 'process_inbound_whatsapp' : 'handle_whatsapp_status',
            payload: isMsg
              ? { inboundEventId: id, message: item }
              : { inboundEventId: id, status: item },
            idempotencyKey: eventKey,
          });
        } catch (err) {
          req.log.error({ err }, 'whatsapp inbound event handling failed');
        }
      }
      return reply.code(200).send();
    });
  };
}
