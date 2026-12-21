// Lightweight compatibility shims for older Android System WebViews (Android 5.1 - 9.0).
// No-op on modern Chrome / WebView 10+.

if (typeof globalThis === 'undefined') {
  (window as unknown as { globalThis: Window }).globalThis = window;
}

if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    value: function hasOwn(obj: object, prop: PropertyKey): boolean {
      return Object.prototype.hasOwnProperty.call(obj, prop);
    },
    configurable: true,
    writable: true,
  });
}

if (typeof Object.fromEntries !== 'function') {
  Object.defineProperty(Object, 'fromEntries', {
    value: function fromEntries<T = unknown>(entries: Iterable<readonly [PropertyKey, T]>): Record<string, T> {
      const out: Record<string, T> = {};
      for (const pair of entries) {
        out[pair[0] as string] = pair[1];
      }
      return out;
    },
    configurable: true,
    writable: true,
  });
}

if (typeof Promise.allSettled !== 'function') {
  Object.defineProperty(Promise, 'allSettled', {
    value: function allSettled<T>(values: Iterable<T | PromiseLike<T>>) {
      return Promise.all(
        Array.from(values, (v) =>
          Promise.resolve(v).then(
            (value) => ({ status: 'fulfilled' as const, value }),
            (reason) => ({ status: 'rejected' as const, reason }),
          ),
        ),
      );
    },
    configurable: true,
    writable: true,
  });
}

if (typeof String.prototype.replaceAll !== 'function') {
  Object.defineProperty(String.prototype, 'replaceAll', {
    value: function replaceAll(
      this: string,
      search: string | RegExp,
      replacement: string | ((substring: string, ...args: unknown[]) => string),
    ): string {
      if (search instanceof RegExp) {
        if (!search.global) {
          throw new TypeError('String.prototype.replaceAll called with a non-global RegExp');
        }
        return this.replace(search, replacement as string);
      }
      return this.split(search).join(
        typeof replacement === 'function' ? replacement(search) : replacement,
      );
    },
    configurable: true,
    writable: true,
  });
}

if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    value: function at<T>(this: T[], index: number): T | undefined {
      const n = Math.trunc(index) || 0;
      const k = n < 0 ? this.length + n : n;
      if (k < 0 || k >= this.length) return undefined;
      return this[k];
    },
    configurable: true,
    writable: true,
  });
}

if (typeof String.prototype.at !== 'function') {
  Object.defineProperty(String.prototype, 'at', {
    value: function at(this: string, index: number): string | undefined {
      const n = Math.trunc(index) || 0;
      const k = n < 0 ? this.length + n : n;
      if (k < 0 || k >= this.length) return undefined;
      return this.charAt(k);
    },
    configurable: true,
    writable: true,
  });
}

if (typeof Array.prototype.flat !== 'function') {
  Object.defineProperty(Array.prototype, 'flat', {
    value: function flat<T>(this: T[], depth = 1): unknown[] {
      const out: unknown[] = [];
      const flatten = (arr: unknown[], d: number) => {
        for (const item of arr) {
          if (Array.isArray(item) && d > 0) flatten(item, d - 1);
          else out.push(item);
        }
      };
      flatten(this, depth);
      return out;
    },
    configurable: true,
    writable: true,
  });
}

if (typeof Array.prototype.flatMap !== 'function') {
  Object.defineProperty(Array.prototype, 'flatMap', {
    value: function flatMap<T, U>(
      this: T[],
      cb: (value: T, index: number, array: T[]) => U | readonly U[],
      thisArg?: unknown,
    ): U[] {
      return (this.map(cb, thisArg) as unknown[]).flat(1) as U[];
    },
    configurable: true,
    writable: true,
  });
}

export {};
