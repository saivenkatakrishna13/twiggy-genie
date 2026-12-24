// Small client-side sequencing gate. Each new request or invalidation takes a
// higher token, so late responses from older requests can be ignored safely.
export type SequenceGate = {
  next: () => number;
  invalidate: () => void;
  isCurrent: (token: number) => boolean;
};

export function createSequenceGate(): SequenceGate {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    invalidate() {
      current += 1;
    },
    isCurrent(token) {
      return token === current;
    },
  };
}

// A timer must not supersede an explicit order selection or cancellation.
export function createOrderDetailGate() {
  const gate = createSequenceGate();
  let pendingCancel: number | undefined;
  return {
    isCurrent: gate.isCurrent,
    select() {
      pendingCancel = undefined;
      return gate.next();
    },
    poll() {
      return pendingCancel === undefined ? gate.next() : undefined;
    },
    cancel() {
      pendingCancel = gate.next();
      return pendingCancel;
    },
    finishCancel(token: number) {
      if (token !== pendingCancel) return false;
      pendingCancel = undefined;
      return true;
    },
  };
}
