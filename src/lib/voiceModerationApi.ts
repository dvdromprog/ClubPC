export interface VoiceModerationEvent {
  id: string;
  hostId: number;
  matchedWord: string;
  occurredAt: string;
}

interface ApiError {
  error?: string;
}

async function getApiError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as ApiError;
    return payload.error || fallback;
  } catch {
    return fallback;
  }
}

export async function createVoiceAgentToken(
  token: string,
  hostId: number,
  words: string[]
): Promise<{token: string; expiresAt: number}> {
  const response = await fetch('/api/moderation/agent-token', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({hostId, words}),
  });
  if (!response.ok) {
    throw new Error(await getApiError(response, `Не удалось создать код агента (HTTP ${response.status}).`));
  }
  const payload = (await response.json()) as {token?: string; expiresAt?: number};
  if (typeof payload.token !== 'string' || typeof payload.expiresAt !== 'number') {
    throw new Error('Сервер вернул некорректный код агента.');
  }
  return {token: payload.token, expiresAt: payload.expiresAt};
}

export async function fetchVoiceModerationEvents(token: string): Promise<VoiceModerationEvent[]> {
  const response = await fetch('/api/moderation/events', {
    headers: {Authorization: `Bearer ${token}`},
  });
  if (!response.ok) {
    throw new Error(await getApiError(response, `Не удалось загрузить события (HTTP ${response.status}).`));
  }
  const payload = (await response.json()) as {items?: VoiceModerationEvent[]};
  if (!Array.isArray(payload.items)) {
    throw new Error('Сервер вернул некорректный список событий.');
  }
  return payload.items;
}
