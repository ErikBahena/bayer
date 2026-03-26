import { test, expect, describe, beforeEach } from 'bun:test';
import { RefManager } from '../../src/core/RefManager';

// Mock ElementHandle — we only need the methods RefManager actually calls
function mockHandle(opts: { isVisible?: boolean; isConnected?: boolean } = {}) {
  const { isVisible = true, isConnected = true } = opts;
  return {
    isVisible: async () => isVisible,
    evaluate: async (fn: (el: Element) => any) => {
      // Simulate el.isConnected
      return isConnected;
    },
  } as any;
}

describe('RefManager', () => {
  let rm: RefManager;

  beforeEach(() => {
    rm = new RefManager();
  });

  describe('createRef', () => {
    test('creates sequential refs starting at @e1', async () => {
      const h1 = mockHandle();
      const h2 = mockHandle();
      const ref1 = await rm.createRef(h1, 'button#a');
      const ref2 = await rm.createRef(h2, 'button#b');
      expect(ref1).toBe('@e1');
      expect(ref2).toBe('@e2');
    });

    test('deduplicates — same handle returns same ref', async () => {
      const h = mockHandle();
      const ref1 = await rm.createRef(h, 'button#a');
      const ref2 = await rm.createRef(h, 'button#a');
      expect(ref1).toBe(ref2);
      expect(rm.getRefCount()).toBe(1);
    });

    test('different handles get different refs', async () => {
      const h1 = mockHandle();
      const h2 = mockHandle();
      await rm.createRef(h1, 'a');
      await rm.createRef(h2, 'b');
      expect(rm.getRefCount()).toBe(2);
    });
  });

  describe('getHandle', () => {
    test('returns handle for valid ref', async () => {
      const h = mockHandle({ isVisible: true });
      const ref = await rm.createRef(h, 'sel');
      const got = await rm.getHandle(ref);
      expect(got).toBe(h);
    });

    test('returns null for unknown ref', async () => {
      const got = await rm.getHandle('@e999');
      expect(got).toBeNull();
    });

    test('returns null when handle becomes stale', async () => {
      const h = mockHandle();
      // Override isVisible to throw (simulates detached element)
      h.isVisible = async () => { throw new Error('detached'); };
      const ref = await rm.createRef(h, 'sel');
      const got = await rm.getHandle(ref);
      expect(got).toBeNull();
    });
  });

  describe('epoch tracking', () => {
    test('starts at epoch 0', () => {
      expect(rm.getCurrentEpoch()).toBe(0);
    });

    test('incrementEpoch advances and returns new value', () => {
      expect(rm.incrementEpoch()).toBe(1);
      expect(rm.incrementEpoch()).toBe(2);
      expect(rm.getCurrentEpoch()).toBe(2);
    });

    test('refs are stamped with creation epoch', async () => {
      rm.incrementEpoch(); // epoch 1
      rm.incrementEpoch(); // epoch 2
      const h = mockHandle();
      const ref = await rm.createRef(h, 'sel');
      const status = await rm.getStatus(ref);
      expect(status.validSinceEpoch).toBe(2);
    });
  });

  describe('getStatus', () => {
    test('returns "removed" for unknown ref', async () => {
      const status = await rm.getStatus('@e999');
      expect(status.status).toBe('removed');
      expect(status.validSinceEpoch).toBe(-1);
    });

    test('returns "stable" when element is connected and epoch is recent', async () => {
      const h = mockHandle({ isConnected: true });
      const ref = await rm.createRef(h, 'sel');
      const status = await rm.getStatus(ref);
      expect(status.status).toBe('stable');
    });

    test('returns "removed" when element is disconnected', async () => {
      const h = mockHandle({ isConnected: false });
      const ref = await rm.createRef(h, 'sel');
      const status = await rm.getStatus(ref);
      expect(status.status).toBe('removed');
    });

    test('returns "stale" when >5 epochs have passed since last validation', async () => {
      const h = mockHandle({ isConnected: true });
      const ref = await rm.createRef(h, 'sel');
      // Advance epoch by 6
      for (let i = 0; i < 6; i++) rm.incrementEpoch();
      const status = await rm.getStatus(ref);
      expect(status.status).toBe('stale');
    });

    test('returns "removed" when evaluate throws', async () => {
      const h = mockHandle();
      h.evaluate = async () => { throw new Error('detached'); };
      const ref = await rm.createRef(h, 'sel');
      const status = await rm.getStatus(ref);
      expect(status.status).toBe('removed');
    });
  });

  describe('validateRefs', () => {
    test('returns status for all tracked refs', async () => {
      const h1 = mockHandle({ isConnected: true });
      const h2 = mockHandle({ isConnected: false });
      await rm.createRef(h1, 'a');
      await rm.createRef(h2, 'b');
      const statuses = await rm.validateRefs();
      expect(statuses.size).toBe(2);
      expect(statuses.get('@e1')!.status).toBe('stable');
      expect(statuses.get('@e2')!.status).toBe('removed');
    });
  });

  describe('cleanup', () => {
    test('removes detached refs and returns count', async () => {
      const alive = mockHandle({ isConnected: true });
      const dead = mockHandle({ isConnected: false });
      await rm.createRef(alive, 'a');
      await rm.createRef(dead, 'b');
      expect(rm.getRefCount()).toBe(2);
      const removed = await rm.cleanup();
      expect(removed).toBe(1);
      expect(rm.getRefCount()).toBe(1);
    });

    test('removes refs whose evaluate throws', async () => {
      const h = mockHandle();
      h.evaluate = async () => { throw new Error('gone'); };
      await rm.createRef(h, 'a');
      const removed = await rm.cleanup();
      expect(removed).toBe(1);
      expect(rm.getRefCount()).toBe(0);
    });
  });

  describe('reset', () => {
    test('clears all refs and resets counters', async () => {
      await rm.createRef(mockHandle(), 'a');
      await rm.createRef(mockHandle(), 'b');
      rm.incrementEpoch();
      rm.reset();
      expect(rm.getRefCount()).toBe(0);
      expect(rm.getCurrentEpoch()).toBe(0);
    });

    test('increments pageId when no explicit id given', () => {
      expect(rm.getPageId()).toBe(0);
      rm.reset();
      expect(rm.getPageId()).toBe(1);
      rm.reset();
      expect(rm.getPageId()).toBe(2);
    });

    test('sets explicit pageId when given', () => {
      rm.reset(42);
      expect(rm.getPageId()).toBe(42);
    });

    test('new refs after reset start at @e1 again', async () => {
      await rm.createRef(mockHandle(), 'a');
      await rm.createRef(mockHandle(), 'b');
      rm.reset();
      const ref = await rm.createRef(mockHandle(), 'c');
      expect(ref).toBe('@e1');
    });
  });
});
