/**
 * Message bus between API workers started by cluster.ts.
 * Does nothing when the API runs as a single process.
 */
type Handler = (payload: any) => void;
type BusMessage = { __bus: true; topic: string; payload: unknown };

const handlers = new Map<string, Handler[]>();
let listening = false;

export const clusterBusEnabled = (): boolean =>
  Boolean(process.env.CLUSTER_WORKER_INDEX) && typeof process.send === 'function';

export const isClusterLeader = (): boolean =>
  !process.env.CLUSTER_WORKER_INDEX || process.env.CLUSTER_WORKER_INDEX === '0';

export function onClusterMessage(topic: string, handler: Handler): void {
  const list = handlers.get(topic) || [];
  list.push(handler);
  handlers.set(topic, list);
  if (listening || !clusterBusEnabled()) return;
  listening = true;
  process.on('message', (message: BusMessage) => {
    if (!message || message.__bus !== true) return;
    for (const fn of handlers.get(message.topic) || []) {
      try {
        fn(message.payload);
      } catch {
        // One bad handler must not stop the worker.
      }
    }
  });
}

export function publishClusterMessage(topic: string, payload: unknown): void {
  if (!clusterBusEnabled() || !process.connected) return;
  process.send?.({ __bus: true, topic, payload } satisfies BusMessage);
}
