import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";

export interface GroqParams {
  max_tokens: number;
  temperature: number;
  timeout_seconds: number;
}

export interface GroqLastCheck {
  at?: string | null;
  result: string;
  reason?: string | null;
}

export interface GroqSettings {
  provider: string;
  configured: boolean;
  status: "not_configured" | "ready_to_test" | "connected" | "error" | string;
  model: string;
  params: GroqParams;
  last_check: GroqLastCheck | null;
  key_fingerprint: string | null;
  encryption_ready: boolean;
  updated_at: string | null;
}

export interface GroqModelsResponse {
  result: string;
  models: string[];
  reason?: string | null;
}

export interface GroqTestResponse {
  result: string;
  model: string;
  models?: string[];
  reason?: string | null;
  checked_at: string;
}

export function getGroqSettings(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
) {
  return requireClient(authClient)<GroqSettings>("/api/integrations/groq/", {
    method: "GET",
    ...(signal ? { signal } : {}),
  });
}

export function patchGroqSettings(
  authClient: MaybeClient,
  payload: { model?: string; params?: Partial<GroqParams> },
) {
  return requireClient(authClient)<GroqSettings>("/api/integrations/groq/", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function putGroqCredentials(authClient: MaybeClient, apiKey: string) {
  return requireClient(authClient)<GroqSettings>(
    "/api/integrations/groq/credentials/",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: apiKey }),
    },
  );
}

export function deleteGroqCredentials(authClient: MaybeClient) {
  return requireClient(authClient)<GroqSettings>(
    "/api/integrations/groq/credentials/",
    {
      method: "DELETE",
    },
  );
}

export async function listGroqModels(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
): Promise<GroqModelsResponse> {
  const raw = await requireClient(authClient)<GroqModelsResponse>(
    "/api/integrations/groq/models/",
    {
      method: "GET",
      ...(signal ? { signal } : {}),
    },
  );
  return {
    ...raw,
    models: Array.isArray(raw?.models) ? raw.models : [],
  };
}

export function testGroqConnection(authClient: MaybeClient, model?: string) {
  return requireClient(authClient)<GroqTestResponse>(
    "/api/integrations/groq/test/",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(model ? { model } : {}),
    },
  );
}

export interface ActiveProviderState {
  active_provider: "groq" | "ollama";
  available_providers: Array<"groq" | "ollama">;
}

export interface OllamaSettings {
  provider: string;
  enabled: boolean;
  base_url: string;
  model: string;
  params: GroqParams;
  last_check: GroqLastCheck | null;
  updated_at: string | null;
}

export interface OllamaCatalogModel {
  id: string;
  label: string;
  size_gb: number;
  min_ram_gb: number;
  description: string;
}

export interface OllamaInstalledModel {
  name: string;
  size_bytes: number;
  modified_at?: string | null;
}

export interface OllamaModelsResponse {
  reachable: boolean;
  installed: OllamaInstalledModel[];
  catalog: OllamaCatalogModel[];
  reason?: string | null;
}

export interface OllamaPullProgress {
  model: string;
  status: "downloading" | "completed" | "error" | string;
  percent: number;
  completed_bytes: number;
  total_bytes: number;
  detail: string;
  updated_at: string;
}

export function getActiveAIProvider(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
) {
  return requireClient(authClient)<ActiveProviderState>(
    "/api/integrations/ai/provider/",
    { method: "GET", ...(signal ? { signal } : {}) },
  );
}

export function setActiveAIProvider(
  authClient: MaybeClient,
  activeProvider: "groq" | "ollama",
) {
  return requireClient(authClient)<ActiveProviderState>(
    "/api/integrations/ai/provider/",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active_provider: activeProvider }),
    },
  );
}

export function getOllamaSettings(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
) {
  return requireClient(authClient)<OllamaSettings>(
    "/api/integrations/ollama/",
    { method: "GET", ...(signal ? { signal } : {}) },
  );
}

export function patchOllamaSettings(
  authClient: MaybeClient,
  payload: { base_url?: string; model?: string; params?: Partial<GroqParams> },
) {
  return requireClient(authClient)<OllamaSettings>(
    "/api/integrations/ollama/",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export async function listOllamaModels(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
): Promise<OllamaModelsResponse> {
  const raw = await requireClient(authClient)<OllamaModelsResponse>(
    "/api/integrations/ollama/models/",
    { method: "GET", ...(signal ? { signal } : {}) },
  );
  return {
    ...raw,
    installed: Array.isArray(raw?.installed) ? raw.installed : [],
    catalog: Array.isArray(raw?.catalog) ? raw.catalog : [],
  };
}

export function pullOllamaModel(authClient: MaybeClient, model: string) {
  return requireClient(authClient)<OllamaPullProgress>(
    "/api/integrations/ollama/pull/",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
    },
  );
}

export async function getOllamaPullStatus(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
): Promise<{ downloads: OllamaPullProgress[] }> {
  const raw = await requireClient(authClient)<{
    downloads: OllamaPullProgress[];
  }>("/api/integrations/ollama/pull/status/", {
    method: "GET",
    ...(signal ? { signal } : {}),
  });
  return {
    downloads: Array.isArray(raw?.downloads) ? raw.downloads : [],
  };
}

export function testOllamaConnection(authClient: MaybeClient, model?: string) {
  return requireClient(authClient)<GroqTestResponse>(
    "/api/integrations/ollama/test/",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(model ? { model } : {}),
    },
  );
}

export type DocumentParserTier = "flash" | "basic" | "standard";

export interface DocumentParserOption {
  id: DocumentParserTier;
  label: string;
  description: string;
  available: boolean;
  locked_reason: string | null;
}

export interface DocumentParserSettings {
  provider: string;
  engine: string;
  tier: DocumentParserTier;
  configured_tier: DocumentParserTier;
  default_tier: DocumentParserTier;
  max_tier: DocumentParserTier;
  office_tier: string;
  options: DocumentParserOption[];
  updated_at: string | null;
}

export async function getDocumentParserSettings(
  authClient: MaybeClient,
  { signal }: { signal?: AbortSignal } = {},
): Promise<DocumentParserSettings> {
  const raw = await requireClient(authClient)<DocumentParserSettings>(
    "/api/integrations/document-parser/",
    { method: "GET", ...(signal ? { signal } : {}) },
  );
  return {
    ...raw,
    options: Array.isArray(raw?.options) ? raw.options : [],
  };
}

export async function patchDocumentParserSettings(
  authClient: MaybeClient,
  tier: DocumentParserTier,
): Promise<DocumentParserSettings> {
  const raw = await requireClient(authClient)<DocumentParserSettings>(
    "/api/integrations/document-parser/",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier }),
    },
  );
  return {
    ...raw,
    options: Array.isArray(raw?.options) ? raw.options : [],
  };
}
