/** One operations diagnosis frame; transport adapters serialize the payload as JSON. */
export interface SseEvent {
  event: string
  data: Record<string, unknown>
}
