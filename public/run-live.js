// ARCHITECTURE-004. One owner per route, including initial load and recovery.
export function watchRun(id, { read, stream, apply, append, delayed, denied }) {
  const path = "runs/" + id;
  let closed = false,
    busy = false,
    pending = false,
    expiredCursor = null,
    source,
    poll,
    heartbeat,
    polling = false;
  let cursor = 0,
    sequence = -1,
    removed = false,
    generation = 0;
  function disconnect() {
    generation++;
    source?.close();
    source = null;
    clearInterval(poll);
    clearInterval(heartbeat);
    poll = heartbeat = null;
  }
  function close() {
    closed = true;
    disconnect();
    pending = false;
  }
  function failure(error, requestedCursor) {
    if (closed) return;
    if ([401, 403, 404].includes(error?.status)) {
      close();
      denied();
      return;
    }
    disconnect();
    delayed();
    // Only poll expiry triggers an automatic read. A failed detail read
    // leaves the same lower bound in place for explicit retry.
    if (error?.status === 410 && requestedCursor !== undefined) {
      expiredCursor = requestedCursor;
      refresh();
    }
  }
  function receive(event) {
    if (
      !Number.isSafeInteger(event.sequence) ||
      event.sequence <= cursor ||
      (event.runId !== undefined && event.runId !== id)
    )
      return;
    cursor = event.sequence;
    append(event);
    if (cursor > sequence) refresh();
  }
  function connect() {
    if (heartbeat || source || closed) return;
    const version = generation;
    if (stream) {
      source = stream(path + "/stream?cursor=" + cursor);
      source.onmessage = (e) => {
        if (version !== generation) return;
        try {
          receive(JSON.parse(e.data));
        } catch {
          failure();
        }
      };
      source.onerror = () => {
        if (version !== generation) return;
        failure();
        stream = null;
        refresh();
      };
    } else {
      poll = setInterval(async () => {
        if (polling || closed || version !== generation) return;
        polling = true;
        const requestedCursor = cursor;
        try {
          const result = await read(path + "/events?cursor=" + requestedCursor);
          if (version === generation) result.events.forEach(receive);
        } catch (error) {
          if (version === generation) failure(error, requestedCursor);
        } finally {
          polling = false;
        }
      }, 1000);
    }
    // Retention can remove history without incrementing seq.
    heartbeat = setInterval(refresh, 15000);
  }
  async function refresh() {
    if (closed) return;
    if (busy) {
      pending = true;
      return;
    }
    busy = true;
    const recovering = expiredCursor !== null;
    try {
      const next = await read(path);
      if (closed) return;
      const invalidSequence = !Number.isSafeInteger(next?.seq) || next.seq < 0;
      if (next?.id !== id || (!recovering && invalidSequence))
        return failure({ status: 404 });
      if (
        invalidSequence ||
        next.seq < sequence ||
        (recovering && next.seq <= expiredCursor) ||
        (expiredCursor !== null &&
          next.removed !== undefined &&
          (!Number.isSafeInteger(next.removed) ||
            next.removed < 0 ||
            next.removed > next.seq)) ||
        (removed && !next.removed)
      ) {
        if (!heartbeat) delayed();
        return;
      }
      apply(next);
      sequence = next.seq;
      removed = !!next.removed;
      // Apply any in-flight retention changes, but only a post-expiry read
      // can restore freshness and establish a new cursor.
      if (expiredCursor !== null && !recovering) return delayed();
      if (removed || recovering) cursor = sequence;
      expiredCursor = null;
      connect();
    } catch (error) {
      failure(error);
    } finally {
      busy = false;
      if (pending) {
        pending = false;
        refresh();
      }
    }
  }
  return { refresh, close, failure };
}

export function statusFor(s) {
  if (s.reusedAt) return "plan reused";
  if (s.routedTo === "Product") return "sent to Product";
  if (
    s.status === "succeeded" &&
    s.report &&
    (s.report.verdict !== "pass" ||
      s.report.assessments?.some((a) => a.outcome !== "pass") ||
      s.report.requirementChecks?.some((a) => a.outcome !== "pass") ||
      s.report.findings?.some(
        (f) => f.status === "open" && ["high", "critical"].includes(f.severity),
      ))
  )
    return "changes requested";
  if (s.phase === "diagnose" && s.report?.diagnosis)
    return s.report.diagnosis.cause + " issue";
  return String(s.status ?? "unknown").replaceAll("_", " ");
}
