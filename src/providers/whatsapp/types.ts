export interface WaMedia {
  id?: string;
  mime_type?: string;
  filename?: string;
  caption?: string;
}

export interface WaMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  [mediaKey: string]: unknown;
}

export interface WaStatus {
  id: string;
  status: string;
  timestamp: string;
  recipient_id?: string;
  errors?: unknown[];
}

export interface WaContact {
  wa_id?: string;
  profile?: { name?: string };
}

export interface WaValue {
  contacts?: WaContact[];
  messages?: WaMessage[];
  statuses?: WaStatus[];
}

export interface WaWebhook {
  object?: string;
  entry?: { id?: string; changes?: { field?: string; value?: WaValue }[] }[];
}
