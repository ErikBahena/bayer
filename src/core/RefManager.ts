import type { ElementRef, RefStatus, PageContext } from '../types';
import type { ElementHandle } from 'playwright';

interface RefEntry {
  ref: ElementRef;
  handle: ElementHandle;
  createdAtEpoch: number;
  selector: string;
  lastValidated: number;
}

export class RefManager {
  private refs: Map<ElementRef, RefEntry> = new Map();
  private handleToRef: WeakMap<ElementHandle, ElementRef> = new WeakMap();
  private nextRefId = 1;
  private currentEpoch = 0;
  private pageId = 0;

  reset(newPageId?: number) {
    this.refs.clear();
    this.nextRefId = 1;
    this.currentEpoch = 0;
    if (newPageId !== undefined) {
      this.pageId = newPageId;
    } else {
      this.pageId++;
    }
  }

  incrementEpoch(): number {
    return ++this.currentEpoch;
  }

  getCurrentEpoch(): number {
    return this.currentEpoch;
  }

  getPageId(): number {
    return this.pageId;
  }

  async createRef(handle: ElementHandle, selector: string): Promise<ElementRef> {
    // Check if we already have a ref for this handle
    const existingRef = this.handleToRef.get(handle);
    if (existingRef) {
      return existingRef;
    }

    const ref: ElementRef = `@e${this.nextRefId++}`;
    const entry: RefEntry = {
      ref,
      handle,
      createdAtEpoch: this.currentEpoch,
      selector,
      lastValidated: this.currentEpoch,
    };

    this.refs.set(ref, entry);
    this.handleToRef.set(handle, ref);

    return ref;
  }

  async getHandle(ref: ElementRef): Promise<ElementHandle | null> {
    const entry = this.refs.get(ref);
    if (!entry) return null;

    // Check if handle is still valid
    try {
      const isVisible = await entry.handle.isVisible();
      if (isVisible !== undefined) {
        entry.lastValidated = this.currentEpoch;
        return entry.handle;
      }
    } catch {
      // Handle is stale
    }

    return null;
  }

  async getStatus(ref: ElementRef): Promise<RefStatus> {
    const entry = this.refs.get(ref);

    if (!entry) {
      return {
        ref,
        validSinceEpoch: -1,
        status: 'removed',
      };
    }

    try {
      // Check if element still exists and is attached
      const isAttached = await entry.handle.evaluate(el => el.isConnected);

      if (!isAttached) {
        return {
          ref,
          validSinceEpoch: entry.createdAtEpoch,
          status: 'removed',
        };
      }

      // Check if it's been modified since creation
      const epochDiff = this.currentEpoch - entry.lastValidated;

      if (epochDiff > 5) {
        return {
          ref,
          validSinceEpoch: entry.createdAtEpoch,
          status: 'stale',
        };
      }

      return {
        ref,
        validSinceEpoch: entry.createdAtEpoch,
        status: 'stable',
      };
    } catch {
      return {
        ref,
        validSinceEpoch: entry.createdAtEpoch,
        status: 'removed',
      };
    }
  }

  async validateRefs(): Promise<Map<ElementRef, RefStatus>> {
    const statuses = new Map<ElementRef, RefStatus>();

    for (const ref of this.refs.keys()) {
      statuses.set(ref, await this.getStatus(ref));
    }

    return statuses;
  }

  async cleanup(): Promise<number> {
    const toRemove: ElementRef[] = [];

    for (const [ref, entry] of this.refs) {
      try {
        const isAttached = await entry.handle.evaluate(el => el.isConnected);
        if (!isAttached) {
          toRemove.push(ref);
        }
      } catch {
        toRemove.push(ref);
      }
    }

    for (const ref of toRemove) {
      this.refs.delete(ref);
    }

    return toRemove.length;
  }

  getRefCount(): number {
    return this.refs.size;
  }
}
