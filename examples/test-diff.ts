import { BrowserController } from '../src/core';

async function testChangeDiffing() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: true });

    // Navigate to a page with forms
    console.log('Navigating to example form page...');
    await browser.navigate('https://httpbin.org/forms/post');

    // Take first snapshot (baseline) with change tracking
    console.log('\n=== First snapshot (baseline) ===');
    const snapshot1 = await browser.snapshot({
      layers: ['semantic', 'spatial', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 20 },
      trackChanges: true,
    });

    console.log(`Baseline: ${snapshot1.elements.length} elements`);
    console.log('Diff:', snapshot1.diff ? 'present' : 'none (first snapshot)');

    // Debug: show an input's initial value
    const inputBefore = snapshot1.elements.find(e => e.layers.semantic?.role === 'textbox');
    if (inputBefore) {
      console.log(`Sample input ${inputBefore.ref}: value="${inputBefore.layers.semantic?.value}" selector="${inputBefore.layers.dom?.selector?.slice(0, 50)}"`);
    }

    // Find an input from the snapshot itself (more reliable than find())
    const textboxElement = snapshot1.elements.find(e => e.layers.semantic?.role === 'textbox');

    if (textboxElement) {
      console.log(`\n=== Typing into ${textboxElement.ref} (selector: ${textboxElement.layers.dom?.selector?.slice(0, 40)}) ===`);
      console.log(`Before typing - value: "${textboxElement.layers.semantic?.value}"`);

      await browser.act({
        ref: textboxElement.ref,
        action: 'type',
        value: 'Hello World',
      });

      // Take second snapshot with diff
      console.log('\n=== Second snapshot (after typing) ===');
      const snapshot2 = await browser.snapshot({
        layers: ['semantic', 'spatial', 'dom'],
        filter: { interactiveOnly: true },
        budget: { maxElements: 20 },
        trackChanges: true,
      });

      console.log(`Elements: ${snapshot2.elements.length}`);

      // Find the same element by selector
      const selector = textboxElement.layers.dom?.selector;
      const inputAfter = snapshot2.elements.find(e => e.layers.dom?.selector === selector);
      console.log(`After typing - value: "${inputAfter?.layers.semantic?.value}"`);
      console.log(`Refs: before=${textboxElement.ref}, after=${inputAfter?.ref}`);

      console.log('\nDiff object:', snapshot2.diff ? 'exists' : 'undefined');
      if (snapshot2.diff) {
        console.log('\nDiff summary:');
        console.log(`  Added: ${snapshot2.diff.summary.addedCount}`);
        console.log(`  Removed: ${snapshot2.diff.summary.removedCount}`);
        console.log(`  Modified: ${snapshot2.diff.summary.modifiedCount}`);

        if (snapshot2.diff.modified.length > 0) {
          console.log('\nModified elements:');
          for (const mod of snapshot2.diff.modified) {
            console.log(`  ${mod.ref}:`);
            if (mod.changes?.semantic) {
              console.log(`    Semantic change:`);
              console.log(`      Before: ${JSON.stringify(mod.changes.semantic.before)}`);
              console.log(`      After: ${JSON.stringify(mod.changes.semantic.after)}`);
            }
            if (mod.changes?.moved) {
              console.log(`    Element moved`);
            }
          }
        }

        if (snapshot2.diff.summary.significantChanges.length > 0) {
          console.log('\nSignificant changes:', snapshot2.diff.summary.significantChanges);
        }
      }
    }

    // Now navigate to trigger a bigger change
    console.log('\n=== Navigating to new page ===');
    await browser.navigate('https://example.com');

    // Take snapshot - diffTracker should have been reset on navigation
    const snapshot3 = await browser.snapshot({
      layers: ['semantic'],
      budget: { maxElements: 10 },
      trackChanges: true,
    });

    console.log(`Post-navigation: ${snapshot3.elements.length} elements`);
    console.log('Diff after navigation:', snapshot3.diff ? 'present' : 'none (reset on nav)');

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
    console.log('\nDone.');
  }
}

testChangeDiffing();
