// -----------------------------------------------------------------------------
// Tracks how many concurrent WebSocket connections each authenticated user
// currently has open, so we can enforce config.wsMaxConnectionsPerUser
// (abuse protection: prevents a single compromised/malicious credential
// from opening unbounded connections and exhausting server resources).
// -----------------------------------------------------------------------------

export class ConnectionRegistry {
  private readonly countByUser = new Map<string, number>();

  /** @returns true and increments the count if under the limit; false (no-op) if at/over the limit. */
  tryAcquire(userId: string, maxPerUser: number): boolean {
    const current = this.countByUser.get(userId) ?? 0;
    if (current >= maxPerUser) return false;
    this.countByUser.set(userId, current + 1);
    return true;
  }

  release(userId: string): void {
    const current = this.countByUser.get(userId);
    if (current === undefined) return;
    if (current <= 1) {
      this.countByUser.delete(userId);
    } else {
      this.countByUser.set(userId, current - 1);
    }
  }

  countFor(userId: string): number {
    return this.countByUser.get(userId) ?? 0;
  }
}
