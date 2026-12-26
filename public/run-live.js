// ARCHITECTURE-004. One owner per route, including initial load and recovery.
export function watchRun(id, { read, stream, apply, append, delayed, denied }) {
  const path = "runs/" + id;
  let closed = false,
    busy = false,
    pending = false,
    resync = false,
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
  function failure(error) {
    if (closed) return;
    if ([401, 403, 404].includes(error?.status)) {
      close();
      denied();
      return;
    }
    disconnect();
    delayed();
    if (error?.status === 410) {
      resync = true;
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
        if (polling || closed) return;
        polling = true;
        try {
          const result = await read(path + "/events?cursor=" + cursor);
          if (version === generation) result.events.forEach(receive);
        } catch (error) {
          if (version === generation) failure(error);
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
    const recovering = resync;
    try {
      const next = await read(path);
      if (closed) return;
      if (next.id !== id || !Number.isSafeInteger(next.seq) || next.seq < 0)
        return failure({ status: 404 });
      if (
        next.seq < sequence ||
        (recovering && next.seq < cursor) ||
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
      if (resync && !recovering) return delayed();
      if (removed || recovering) cursor = sequence;
      resync = false;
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
