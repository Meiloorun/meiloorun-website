export function cachedMediaFeed<T>(key: string, maxAge: number, load: () => Promise<T>,
  options?: { previousKey?: string; timeoutBackoff?: number }): Promise<T>;
