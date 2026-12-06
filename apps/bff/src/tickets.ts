import { randomBytes } from 'node:crypto'

export interface Ticket {
  id: string
  sourceId: string
  identity: string
  expiresAt: number
}

const MAX_TICKETS = 5000

/**
 * Media tags cannot send the lulu header, so listing responses carry a random
 * ticket in their signed URLs. Tickets live only in this process and never
 * leave it; they expire with the token they were minted from.
 */
export class TicketService {
  private readonly tickets = new Map<string, Ticket>()

  issue(identity: string, sourceId: string, ttlMs: number): string | null {
    if (ttlMs < 1000) return null
    this.prune()
    const id = randomBytes(24).toString('base64url')
    this.tickets.set(id, { id, sourceId, identity, expiresAt: Date.now() + ttlMs })
    while (this.tickets.size > MAX_TICKETS) {
      const oldest = this.tickets.keys().next().value
      if (oldest === undefined) break
      this.tickets.delete(oldest)
    }
    return id
  }

  get(id: string, sourceId: string): Ticket | null {
    const ticket = this.tickets.get(id)
    if (!ticket || ticket.expiresAt < Date.now() || ticket.sourceId !== sourceId) return null
    return ticket
  }

  private prune(): void {
    const now = Date.now()
    for (const [id, ticket] of this.tickets) {
      if (ticket.expiresAt < now) this.tickets.delete(id)
    }
  }
}

/** Media links are capped at an hour even when the source token lives longer. */
export function ticketTtl(identityExpiresAt: number | null): number {
  const until = identityExpiresAt ?? Date.now() + 30 * 60_000
  return Math.min(60 * 60_000, until - Date.now() - 5000)
}
