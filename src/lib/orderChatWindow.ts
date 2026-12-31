export function createChatWindow<T extends { expiresAtMs: number }>(onData: (visible: T[]) => void) {
  let messages: T[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    messages = [];
  }

  function publish() {
    const now = Date.now();
    let nextExpiry = Infinity;
    messages = messages.filter(({ expiresAtMs }) => {
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return false;
      nextExpiry = Math.min(nextExpiry, expiresAtMs);
      return true;
    });
    if (nextExpiry < Infinity) {
      timer = setTimeout(publish, Math.min(nextExpiry - now, 2_147_483_647));
    } else {
      timer = undefined;
    }
    onData(messages);
  }

  return {
    replace(next: T[]) {
      stop();
      messages = next;
      publish();
    },
    stop,
  };
}
