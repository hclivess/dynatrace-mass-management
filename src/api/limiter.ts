/** Lets `size` calls run at a time. A request's 30 s timeout starts when it is sent, so hundreds at once would time out while queued. */
export function limiter(size: number): <T>(call: () => Promise<T>) => Promise<T> {
  let free = size;
  const waiting: (() => void)[] = [];
  return async (call) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await call();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}
