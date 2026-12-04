import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { selectAdapter } from '../adapter.js';
import { generate, type GenerateOptions } from './generate.js';

export interface WatchCycle {
  changed: boolean;
  durationMs: number;
  hash: string;
  written: number;
}

export interface WatchSessionOptions extends Omit<GenerateOptions, 'preExtracted'> {
  debounceMs?: number;
  onCycle?: (cycle: WatchCycle) => void;
  onError?: (error: Error) => void;
}

export class WatchSession {
  private readonly options: WatchSessionOptions;
  private readonly watchers = new Map<string, FSWatcher>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private running = false;
  private pendingRerun = false;
  private lastHash: string | null = null;

  constructor(options: WatchSessionOptions) {
    this.options = options;
  }

  start(): void {
    this.stopped = false;
    const tsconfigDir = path.dirname(path.resolve(this.options.tsconfigPath));
    const entryAbsolute = path.resolve(tsconfigDir, this.options.entryFile);
    this.ensureWatched([path.dirname(entryAbsolute), tsconfigDir]);
    void this.cycle();
  }

  stop(): void {
    this.stopped = true;
    this.pendingRerun = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    for (const watcher of this.watchers.values()) {
      watcher.close();
    }
    this.watchers.clear();
  }

  private ensureWatched(dirs: Iterable<string>): void {
    const outRoot = path.resolve(this.options.outDir);
    for (const rawDir of dirs) {
      const dir = path.resolve(rawDir);
      if (this.isInside(dir, outRoot) || dir.includes(`${path.sep}node_modules`)) {
        continue;
      }
      if (this.isAlreadyCovered(dir)) continue;
      try {
        const watcher = watch(dir, { recursive: true }, (_event, filename) => {
          if (filename) {
            const changedPath = path.resolve(dir, filename.toString());
            if (
              this.isInside(changedPath, outRoot) ||
              changedPath.includes(`${path.sep}node_modules${path.sep}`)
            ) {
              return;
            }
          }
          this.schedule();
        });
        watcher.on('error', (error) => {
          this.options.onError?.(
            new Error(`watch error on ${dir}: ${(error as Error).message}`),
          );
        });
        this.watchers.set(dir, watcher);
      } catch (error) {
        this.options.onError?.(
          new Error(`failed to watch directory ${dir}: ${(error as Error).message}`),
        );
      }
    }
  }

  private isAlreadyCovered(dir: string): boolean {
    for (const existing of this.watchers.keys()) {
      if (existing === dir || this.isInside(dir, existing)) return true;
    }
    return false;
  }

  private isInside(target: string, parent: string): boolean {
    const rel = path.relative(parent, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }

  private schedule(): void {
    if (this.stopped) return;
    if (this.running) {
      this.pendingRerun = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.cycle();
    }, this.options.debounceMs ?? 300);
  }

  private async cycle(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.pendingRerun = true;
      return;
    }
    this.running = true;
    const started = Date.now();
    try {
      const adapter = await selectAdapter(this.options);
      const extracted = await adapter.extract(this.options);
      if (extracted.sourceFiles && extracted.sourceFiles.length > 0) {
        this.ensureWatched(extracted.sourceFiles.map((f) => path.dirname(f)));
      }
      if (this.lastHash !== null && extracted.ir.hash === this.lastHash) {
        this.options.onCycle?.({
          changed: false,
          durationMs: Date.now() - started,
          hash: extracted.ir.hash,
          written: 0,
        });
        return;
      }
      const result = await generate({ ...this.options, preExtracted: extracted });
      this.lastHash = result.hash;
      this.options.onCycle?.({
        changed: result.wrote,
        durationMs: Date.now() - started,
        hash: result.hash,
        written: result.files.length,
      });
    } catch (error) {
      this.options.onError?.(error as Error);
    } finally {
      this.running = false;
      if (this.pendingRerun && !this.stopped) {
        this.pendingRerun = false;
        this.schedule();
      }
    }
  }
}
