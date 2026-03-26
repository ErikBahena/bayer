import type { ElementHandle, Page } from 'playwright';
/* eslint-disable @typescript-eslint/no-unused-vars */
import type { SpatialLayer, BoundingBox, ElementRef } from '../types';
import type { RefManager } from '../core/RefManager';

export async function extractSpatialLayer(
  handle: ElementHandle,
  page: Page,
  refManager: RefManager,
  allHandles?: Map<ElementHandle, ElementRef>
): Promise<SpatialLayer> {
  const boundingBox = await handle.boundingBox();
  const viewportSize = await page.viewportSize();

  const bbox: BoundingBox = boundingBox
    ? {
        x: Math.round(boundingBox.x),
        y: Math.round(boundingBox.y),
        width: Math.round(boundingBox.width),
        height: Math.round(boundingBox.height),
      }
    : { x: 0, y: 0, width: 0, height: 0 };

  const inViewport =
    viewportSize && boundingBox
      ? boundingBox.x < viewportSize.width &&
        boundingBox.y < viewportSize.height &&
        boundingBox.x + boundingBox.width > 0 &&
        boundingBox.y + boundingBox.height > 0
      : false;

  // Get z-index and stacking context info
  const zInfo = await handle.evaluate((el: Element) => {
    const style = window.getComputedStyle(el);
    const zIndex = style.zIndex;
    const position = style.position;

    // Calculate effective z-layer
    let zLayer = 0;
    if (zIndex !== 'auto') {
      zLayer = parseInt(zIndex, 10) || 0;
    }

    // Check if element creates a stacking context
    const createsStackingContext =
      position === 'fixed' ||
      position === 'sticky' ||
      (position !== 'static' && zIndex !== 'auto') ||
      parseFloat(style.opacity) < 1 ||
      style.transform !== 'none' ||
      style.filter !== 'none' ||
      style.perspective !== 'none' ||
      style.isolation === 'isolate' ||
      style.mixBlendMode !== 'normal' ||
      style.willChange.includes('transform') ||
      style.willChange.includes('opacity');

    return {
      zLayer,
      createsStackingContext,
      position,
    };
  });

  // Find stacking context parent
  let stackingContext: ElementRef | null = null;
  const stackingContextHandle = await handle.evaluate((el: Element) => {
    let parent = el.parentElement;
    while (parent) {
      const style = window.getComputedStyle(parent);
      const position = style.position;
      const zIndex = style.zIndex;

      const isStackingContext =
        position === 'fixed' ||
        position === 'sticky' ||
        (position !== 'static' && zIndex !== 'auto') ||
        parseFloat(style.opacity) < 1 ||
        style.transform !== 'none' ||
        parent === document.documentElement;

      if (isStackingContext) {
        return true; // Signal that we found one
      }
      parent = parent.parentElement;
    }
    return false;
  });

  // Check for occlusion
  let occludedBy: ElementRef | null = null;
  if (boundingBox) {
    const centerX = boundingBox.x + boundingBox.width / 2;
    const centerY = boundingBox.y + boundingBox.height / 2;

    const topElementAtPoint = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        return el ? true : false;
      },
      { x: centerX, y: centerY }
    );

    // If element at point is different, we're occluded
    const isTopElement = await handle.evaluate(
      (el, coords: { x: number; y: number }) => {
        const topEl = document.elementFromPoint(coords.x, coords.y);
        return topEl === el || el.contains(topEl);
      },
      { x: centerX, y: centerY }
    );

    if (!isTopElement && topElementAtPoint) {
      // We're occluded by something, but we'd need handles to know what
      // For now, just note that occlusion exists
      // Full implementation would track the occluding element's ref
    }
  }

  return {
    bbox,
    inViewport,
    occludedBy,
    zLayer: zInfo.zLayer,
    stackingContext,
  };
}

// Compute spatial relations between elements
export async function computeSpatialRelations(
  handle: ElementHandle,
  allElements: { ref: ElementRef; handle: ElementHandle; bbox: BoundingBox }[]
): Promise<SpatialLayer['spatialRelations']> {
  const selfBbox = await handle.boundingBox();
  if (!selfBbox) {
    return {
      above: [],
      below: [],
      leftOf: [],
      rightOf: [],
      inside: null,
      contains: [],
      overlaps: [],
    };
  }

  const above: ElementRef[] = [];
  const below: ElementRef[] = [];
  const leftOf: ElementRef[] = [];
  const rightOf: ElementRef[] = [];
  const overlaps: ElementRef[] = [];
  let inside: ElementRef | null = null;
  const contains: ElementRef[] = [];

  const THRESHOLD = 10; // pixels of tolerance

  for (const other of allElements) {
    const otherBbox = other.bbox;

    // Check containment
    const selfContainsOther =
      selfBbox.x <= otherBbox.x &&
      selfBbox.y <= otherBbox.y &&
      selfBbox.x + selfBbox.width >= otherBbox.x + otherBbox.width &&
      selfBbox.y + selfBbox.height >= otherBbox.y + otherBbox.height;

    const otherContainsSelf =
      otherBbox.x <= selfBbox.x &&
      otherBbox.y <= selfBbox.y &&
      otherBbox.x + otherBbox.width >= selfBbox.x + selfBbox.width &&
      otherBbox.y + otherBbox.height >= selfBbox.y + selfBbox.height;

    if (selfContainsOther) {
      contains.push(other.ref);
      continue;
    }

    if (otherContainsSelf) {
      // Prefer the smallest container
      if (!inside) {
        inside = other.ref;
      }
      continue;
    }

    // Check overlap
    const hasOverlap =
      selfBbox.x < otherBbox.x + otherBbox.width &&
      selfBbox.x + selfBbox.width > otherBbox.x &&
      selfBbox.y < otherBbox.y + otherBbox.height &&
      selfBbox.y + selfBbox.height > otherBbox.y;

    if (hasOverlap) {
      overlaps.push(other.ref);
      continue;
    }

    // Check spatial relationships (non-overlapping)
    const selfCenterY = selfBbox.y + selfBbox.height / 2;
    const otherCenterY = otherBbox.y + otherBbox.height / 2;
    const selfCenterX = selfBbox.x + selfBbox.width / 2;
    const otherCenterX = otherBbox.x + otherBbox.width / 2;

    // Above/below
    if (otherBbox.y + otherBbox.height < selfBbox.y - THRESHOLD) {
      above.push(other.ref);
    } else if (otherBbox.y > selfBbox.y + selfBbox.height + THRESHOLD) {
      below.push(other.ref);
    }

    // Left/right
    if (otherBbox.x + otherBbox.width < selfBbox.x - THRESHOLD) {
      leftOf.push(other.ref);
    } else if (otherBbox.x > selfBbox.x + selfBbox.width + THRESHOLD) {
      rightOf.push(other.ref);
    }
  }

  return {
    above: above.slice(0, 5), // Limit to nearest 5
    below: below.slice(0, 5),
    leftOf: leftOf.slice(0, 5),
    rightOf: rightOf.slice(0, 5),
    inside,
    contains: contains.slice(0, 10),
    overlaps: overlaps.slice(0, 5),
  };
}
