import { isStaticDemoMode, staticApiFetch, staticApiDownloadBlob, staticApiStream } from './static-api';

const TOKEN_KEY = 'cisoteam_v5_token';
const LEGACY_TOKEN_KEY = 'cisoteam_v4_token';
const WORKSPACE_KEY = 'cisoteam_v5_workspace_id';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  } else {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  }
}

export function getActiveWorkspaceId(): string | null {
  return localStorage.getItem(WORKSPACE_KEY);
}

export function setActiveWorkspaceId(workspaceId: string | null): void {
  if (workspaceId && workspaceId.trim()) {
    localStorage.setItem(WORKSPACE_KEY, workspaceId.trim());
  } else {
    localStorage.removeItem(WORKSPACE_KEY);
  }
}

function buildHeaders(options: RequestInit = {}, skipJsonContentType = false): Record<string, string> {
  const token = getStoredToken();
  const workspaceId = getActiveWorkspaceId();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };

  if (!isFormData && !skipJsonContentType && !('Content-Type' in headers) && !('content-type' in headers)) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (workspaceId && !('X-Workspace-Id' in headers) && !('x-workspace-id' in headers)) {
    headers['X-Workspace-Id'] = workspaceId;
  }
  return headers;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (isStaticDemoMode()) {
    return staticApiFetch<T>(path, options, getStoredToken());
  }

  const headers = buildHeaders(options);

  const resp = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await resp.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!resp.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${resp.status}`;
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }

  return data as T;
}

export async function apiDownloadBlob(
  path: string,
  filename: string,
  options: RequestInit = {}
): Promise<void> {
  if (isStaticDemoMode()) {
    return staticApiDownloadBlob(path, filename, getStoredToken());
  }

  const headers = buildHeaders(options, true);
  const resp = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    let errMsg = `HTTP ${resp.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (parsed?.error) errMsg = String(parsed.error);
    } catch {
      if (text) errMsg = text.slice(0, 200);
    }
    throw new Error(errMsg);
  }

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function apiStream(
  path: string,
  body: unknown,
  onChunk: (event: Record<string, unknown>) => void,
  signal?: AbortSignal
): Promise<void> {
  if (isStaticDemoMode()) {
    return staticApiStream(path, body, onChunk, getStoredToken());
  }

  const headers = buildHeaders({
    method: 'POST',
    headers: { Accept: 'text/event-stream' },
  });

  const resp = await fetch(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    credentials: 'include',
    signal,
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    let errMsg = `HTTP ${resp.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (parsed?.error) errMsg = String(parsed.error);
    } catch {
      if (text) errMsg = text.slice(0, 200);
    }
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }

  if (!resp.body) {
    throw new Error('Streaming response body unavailable');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n').trim();
    if (!raw || raw === '[DONE]') return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      onChunk(parsed);
    } catch {
      onChunk({ type: 'token', delta: raw });
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      processBlock(block);
      sepIdx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) {
    processBlock(buffer);
  }
}
