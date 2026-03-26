import type {
  ElementRef,
  BrowserElement,
  SnapshotResponse,
  SemanticLayer,
  SpatialLayer,
  ElementChange,
  SnapshotDiff,
} from '../types';

export type { ElementChange, SnapshotDiff };

interface TrackedElement {
  ref: ElementRef;
  selector: string;
  semantic?: SemanticLayer;
  spatial?: SpatialLayer;
  snapshotTime: number;
}

export class DiffTracker {
  private trackedElements: Map<string, TrackedElement> = new Map();
  private lastSnapshotTime = 0;

  /**
   * Record a snapshot for future comparison
   */
  recordSnapshot(snapshot: SnapshotResponse): void {
    this.trackedElements.clear();
    this.lastSnapshotTime = Date.now();

    for (const element of snapshot.elements) {
      const selector = element.layers.dom?.selector || element.ref;

      const tracked: TrackedElement = {
        ref: element.ref,
        selector,
        semantic: element.layers.semantic,
        spatial: element.layers.spatial,
        snapshotTime: this.lastSnapshotTime,
      };

      // Use selector as key for matching across snapshots
      this.trackedElements.set(selector, tracked);
    }
  }

  /**
   * Compare new snapshot against the last recorded snapshot
   */
  computeDiff(currentSnapshot: SnapshotResponse): SnapshotDiff {
    const added: ElementChange[] = [];
    const removed: ElementChange[] = [];
    const modified: ElementChange[] = [];
    const significantChanges: string[] = [];

    // Build current map from new snapshot
    const currentMap = new Map<string, BrowserElement>();
    for (const element of currentSnapshot.elements) {
      const selector = element.layers.dom?.selector || element.ref;
      currentMap.set(selector, element);
    }

    // Compare against currentElements (the last recorded snapshot)
    // Note: currentElements holds the PREVIOUS snapshot data
    for (const [selector, prevElement] of this.trackedElements) {
      const currElement = currentMap.get(selector);

      if (!currElement) {
        // Element was removed
        removed.push({
          type: 'removed',
          ref: prevElement.ref,
        });

        // Track significant removals
        if (prevElement.semantic?.role === 'dialog') {
          significantChanges.push('modal_closed');
        } else if (prevElement.semantic?.role === 'alert') {
          significantChanges.push('alert_dismissed');
        }
      } else {
        // Check for modifications
        const changes = this.detectChanges(prevElement, currElement);

        if (changes) {
          modified.push({
            type: 'modified',
            ref: currElement.ref,
            element: currElement,
            changes,
          });
        }
      }
    }

    // Find added elements (not in the previous/current tracked snapshot)
    for (const [selector, currElement] of currentMap) {
      if (!this.trackedElements.has(selector)) {
        added.push({
          type: 'added',
          ref: currElement.ref,
          element: currElement,
        });

        // Track significant additions
        if (currElement.layers.semantic?.role === 'dialog') {
          significantChanges.push('modal_opened');
        } else if (currElement.layers.semantic?.role === 'alert') {
          significantChanges.push('alert_appeared');
        } else if (currElement.layers.semantic?.role === 'listitem') {
          // Multiple list items added suggests list update
          const listItemsAdded = added.filter(
            (a) => a.element?.layers.semantic?.role === 'listitem'
          ).length;
          if (listItemsAdded > 2 && !significantChanges.includes('list_updated')) {
            significantChanges.push('list_updated');
          }
        }
      }
    }

    // Update tracked state
    this.recordSnapshot(currentSnapshot);

    return {
      added,
      removed,
      modified,
      summary: {
        addedCount: added.length,
        removedCount: removed.length,
        modifiedCount: modified.length,
        significantChanges,
      },
    };
  }

  private detectChanges(
    prev: TrackedElement,
    curr: BrowserElement
  ): ElementChange['changes'] | null {
    const changes: ElementChange['changes'] = {};
    let hasChanges = false;

    // Check semantic changes
    if (prev.semantic && curr.layers.semantic) {
      const semanticChanges: Partial<{ before: Partial<SemanticLayer>; after: Partial<SemanticLayer> }> = {
        before: {},
        after: {},
      };

      if (prev.semantic.name !== curr.layers.semantic.name) {
        semanticChanges.before!.name = prev.semantic.name;
        semanticChanges.after!.name = curr.layers.semantic.name;
        hasChanges = true;
      }

      if (prev.semantic.value !== curr.layers.semantic.value) {
        semanticChanges.before!.value = prev.semantic.value;
        semanticChanges.after!.value = curr.layers.semantic.value;
        hasChanges = true;
      }

      // Check state changes
      const prevStates = new Set(prev.semantic.state);
      const currStates = new Set(curr.layers.semantic.state);

      const stateChanged =
        prevStates.size !== currStates.size ||
        [...prevStates].some((s) => !currStates.has(s));

      if (stateChanged) {
        semanticChanges.before!.state = prev.semantic.state;
        semanticChanges.after!.state = curr.layers.semantic.state;
        hasChanges = true;
      }

      if (Object.keys(semanticChanges.before!).length > 0) {
        changes.semantic = semanticChanges as {
          before: Partial<SemanticLayer>;
          after: Partial<SemanticLayer>;
        };
      }
    }

    // Check spatial changes (position moved significantly)
    if (prev.spatial && curr.layers.spatial) {
      const prevBbox = prev.spatial.bbox;
      const currBbox = curr.layers.spatial.bbox;

      const moved =
        Math.abs(prevBbox.x - currBbox.x) > 10 ||
        Math.abs(prevBbox.y - currBbox.y) > 10;

      if (moved) {
        changes.moved = true;
        changes.spatial = {
          before: { bbox: prevBbox },
          after: { bbox: currBbox },
        };
        hasChanges = true;
      }

      // Visibility changes
      if (prev.spatial.inViewport !== curr.layers.spatial.inViewport) {
        changes.visibilityChanged = curr.layers.spatial.inViewport
          ? 'appeared'
          : 'disappeared';
        hasChanges = true;
      }
    }

    return hasChanges ? changes : null;
  }

  /**
   * Get a quick summary suitable for action results
   */
  getChangeSummary(diff: SnapshotDiff): {
    level: 'none' | 'minor' | 'major' | 'navigation';
    hint?: string;
    newInteractiveCount: number;
    removedCount: number;
    modifiedRefs: ElementRef[];
  } {
    const newInteractiveCount = diff.added.filter((a) => {
      const role = a.element?.layers.semantic?.role;
      return ['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox'].includes(role || '');
    }).length;

    const modifiedRefs = diff.modified.map((m) => m.ref);

    // Determine significance level
    let level: 'none' | 'minor' | 'major' | 'navigation' = 'none';
    let hint: string | undefined;

    if (diff.summary.significantChanges.length > 0) {
      level = 'major';
      hint = diff.summary.significantChanges[0];
    } else if (diff.added.length > 5 || diff.removed.length > 5) {
      level = 'major';
      hint = 'significant_dom_change';
    } else if (diff.added.length > 0 || diff.removed.length > 0 || diff.modified.length > 0) {
      level = 'minor';
    }

    return {
      level,
      hint,
      newInteractiveCount,
      removedCount: diff.removed.length,
      modifiedRefs,
    };
  }

  /**
   * Clear tracking state (e.g., after navigation)
   */
  reset(): void {
    this.trackedElements.clear();
    this.lastSnapshotTime = 0;
  }

  /**
   * Check if we have a previous snapshot to compare against
   */
  hasPreviousSnapshot(): boolean {
    // We can compute a diff if we have a current snapshot (which becomes previous during diff)
    return this.trackedElements.size > 0;
  }
}
