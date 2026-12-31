export interface PaperStreamClient {
  send: (chunk: string) => void;
}

const g = globalThis as typeof globalThis & {
  __radarPaperStreams?: Set<PaperStreamClient>;
};

function clients(): Set<PaperStreamClient> {
  if (!g.__radarPaperStreams) g.__radarPaperStreams = new Set();
  return g.__radarPaperStreams;
}

export function subscribePaperStream(client: PaperStreamClient): () => void {
  const set = clients();
  if (set.size >= 8) {
    const first = set.values().next().value;
    if (first) set.delete(first);
  }
  set.add(client);
  return () => {
    set.delete(client);
  };
}

export function publishPaperStream(payload: unknown): void {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients()) {
    try {
      client.send(line);
    } catch {
      clients().delete(client);
    }
  }
}
