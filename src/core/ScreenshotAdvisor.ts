import type { Page } from 'playwright';
import type { ElementRef, SnapshotResponse, ScreenshotSuggestion } from '../types';

export interface PageAnalysis {
  shouldScreenshot: boolean;
  suggestions: ScreenshotSuggestion[];
  contentTypes: {
    hasCanvas: boolean;
    hasSvg: boolean;
    hasVideo: boolean;
    hasIframes: boolean;
    hasWebGL: boolean;
    hasCaptcha: boolean;
    hasImageHeavyContent: boolean;
  };
}

export class ScreenshotAdvisor {
  private failedActionCount = 0;
  private lastFailedRef: ElementRef | null = null;

  /**
   * Analyze the page to determine if a screenshot would be helpful
   */
  async analyzePage(page: Page): Promise<PageAnalysis> {
    const analysis = await page.evaluate(() => {
      const suggestions: Array<{
        reason: string;
        priority: 'low' | 'medium' | 'high';
        region?: 'viewport' | 'full' | 'element';
        description: string;
      }> = [];

      // Check for canvas elements
      const canvases = Array.from(document.querySelectorAll('canvas'));
      const hasCanvas = canvases.length > 0;
      if (hasCanvas) {
        // Check if canvas has significant content
        for (const canvas of canvases) {
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 100 && rect.height > 100) {
            suggestions.push({
              reason: 'canvas_content',
              priority: 'high',
              region: 'element',
              description: `Canvas element (${Math.round(rect.width)}x${Math.round(rect.height)}) - content not accessible via DOM`,
            });
          }
        }
      }

      // Check for SVG with complex content
      const svgs = document.querySelectorAll('svg');
      const hasSvg = svgs.length > 0;
      const complexSvgs = Array.from(svgs).filter((svg) => {
        const children = svg.querySelectorAll('*').length;
        return children > 20; // Complex SVG
      });
      if (complexSvgs.length > 0) {
        suggestions.push({
          reason: 'complex_svg',
          priority: 'medium',
          region: 'viewport',
          description: `Complex SVG graphics detected (${complexSvgs.length} complex SVGs)`,
        });
      }

      // Check for video/media
      const videos = document.querySelectorAll('video');
      const hasVideo = videos.length > 0;
      if (hasVideo) {
        suggestions.push({
          reason: 'video_content',
          priority: 'low',
          region: 'viewport',
          description: `Video elements present - may need visual verification`,
        });
      }

      // Check for iframes (potential cross-origin content)
      const iframes = document.querySelectorAll('iframe');
      const hasIframes = iframes.length > 0;
      if (hasIframes) {
        // Check for cross-origin iframes
        const crossOrigin = Array.from(iframes).filter((iframe) => {
          try {
            // This will throw if cross-origin
            const _ = iframe.contentDocument;
            return false;
          } catch {
            return true;
          }
        });
        if (crossOrigin.length > 0) {
          suggestions.push({
            reason: 'cross_origin_iframe',
            priority: 'high',
            region: 'viewport',
            description: `Cross-origin iframe(s) detected - content not accessible`,
          });
        }
      }

      // Check for WebGL context
      let hasWebGL = false;
      for (const canvas of canvases) {
        try {
          const gl =
            canvas.getContext('webgl') || canvas.getContext('webgl2');
          if (gl) {
            hasWebGL = true;
            suggestions.push({
              reason: 'webgl_content',
              priority: 'high',
              region: 'element',
              description: 'WebGL/3D content detected - requires visual inspection',
            });
            break;
          }
        } catch {
          // Context not available
        }
      }

      // Check for CAPTCHA-like elements
      const captchaIndicators = [
        'captcha',
        'recaptcha',
        'hcaptcha',
        'turnstile',
        'challenge',
      ];
      let hasCaptcha = false;
      const allElements = Array.from(document.querySelectorAll('*'));
      for (const el of allElements) {
        const id = el.id?.toLowerCase() || '';
        const className = el.className?.toString().toLowerCase() || '';
        const src = (el as HTMLImageElement).src?.toLowerCase() || '';

        if (
          captchaIndicators.some(
            (ind) => id.includes(ind) || className.includes(ind) || src.includes(ind)
          )
        ) {
          hasCaptcha = true;
          suggestions.push({
            reason: 'captcha_detected',
            priority: 'high',
            region: 'viewport',
            description: 'CAPTCHA detected - screenshot required for verification',
          });
          break;
        }
      }

      // Check for image-heavy content (many images relative to text)
      const images = document.querySelectorAll('img');
      const totalText = document.body.innerText?.length || 0;
      const hasImageHeavyContent = images.length > 10 && totalText < 1000;
      if (hasImageHeavyContent) {
        suggestions.push({
          reason: 'image_heavy',
          priority: 'medium',
          region: 'viewport',
          description: 'Image-heavy page with minimal text - visual inspection recommended',
        });
      }

      // Check for elements with background images that might contain content
      const elementsWithBgImages = document.querySelectorAll('[style*="background-image"]');
      if (elementsWithBgImages.length > 5) {
        suggestions.push({
          reason: 'background_images',
          priority: 'low',
          region: 'viewport',
          description: 'Multiple elements with background images - some content may be visual only',
        });
      }

      return {
        suggestions,
        contentTypes: {
          hasCanvas,
          hasSvg,
          hasVideo,
          hasIframes,
          hasWebGL,
          hasCaptcha,
          hasImageHeavyContent,
        },
      };
    });

    // Determine if we should screenshot based on suggestions
    const shouldScreenshot =
      analysis.suggestions.some((s) => s.priority === 'high') ||
      analysis.suggestions.filter((s) => s.priority === 'medium').length >= 2;

    return {
      shouldScreenshot,
      suggestions: analysis.suggestions,
      contentTypes: analysis.contentTypes,
    };
  }

  /**
   * Track failed actions to suggest screenshots after repeated failures
   */
  recordFailedAction(ref: ElementRef): ScreenshotSuggestion | null {
    if (ref === this.lastFailedRef) {
      this.failedActionCount++;
    } else {
      this.failedActionCount = 1;
      this.lastFailedRef = ref;
    }

    if (this.failedActionCount >= 2) {
      return {
        reason: 'repeated_failures',
        priority: 'high',
        region: 'element',
        elementRef: ref,
        description: `Repeated failures on ${ref} - screenshot may help diagnose issue`,
      };
    }

    return null;
  }

  /**
   * Clear failure tracking (e.g., after successful action)
   */
  recordSuccessfulAction(): void {
    this.failedActionCount = 0;
    this.lastFailedRef = null;
  }

  /**
   * Analyze a snapshot to suggest if screenshots would help
   */
  analyzeSnapshot(snapshot: SnapshotResponse): ScreenshotSuggestion[] {
    const suggestions: ScreenshotSuggestion[] = [];

    // Check for elements with names that suggest visual content
    for (const element of snapshot.elements) {
      const name = element.layers.semantic?.name?.toLowerCase() || '';
      const role = element.layers.semantic?.role || '';

      // Check for chart/graph indicators
      if (name.includes('chart') || name.includes('graph') || name.includes('diagram')) {
        suggestions.push({
          reason: 'chart_graph',
          priority: 'medium',
          region: 'element',
          elementRef: element.ref,
          description: `Visual content indicator: "${element.layers.semantic?.name}"`,
        });
      }

      // Check for images without alt text
      if (role === 'img' && !element.layers.semantic?.name) {
        suggestions.push({
          reason: 'image_no_alt',
          priority: 'low',
          region: 'element',
          elementRef: element.ref,
          description: 'Image without alt text - content unknown',
        });
      }
    }

    return suggestions;
  }

  /**
   * Reset tracking state
   */
  reset(): void {
    this.failedActionCount = 0;
    this.lastFailedRef = null;
  }
}
