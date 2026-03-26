import { BrowserController } from '../src/core';

async function testSpatialRelations() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: true });

    // Navigate to a page with multiple elements to test spatial relations
    console.log('Navigating to a test page...');
    await browser.navigate('https://news.ycombinator.com');

    console.log('\nTaking snapshot WITH spatial relations...');
    const snapshotWithRelations = await browser.snapshot({
      layers: ['semantic', 'spatial'],
      filter: {
        viewportOnly: true,
        interactiveOnly: true
      },
      budget: { maxElements: 15 },
      includeSpatialRelations: true,
    });

    console.log(`Found ${snapshotWithRelations.elements.length} elements\n`);

    // Show elements with their spatial relations
    for (const el of snapshotWithRelations.elements.slice(0, 5)) {
      console.log('---');
      console.log(`${el.ref}: ${el.layers.semantic?.role} "${el.layers.semantic?.name?.slice(0, 30) || ''}"`);
      console.log(`  BBox: x=${el.layers.spatial?.bbox.x}, y=${el.layers.spatial?.bbox.y}`);

      if (el.layers.spatial?.spatialRelations) {
        const relations = el.layers.spatial.spatialRelations;
        if (relations.above.length) console.log(`  Above: ${relations.above.join(', ')}`);
        if (relations.below.length) console.log(`  Below: ${relations.below.join(', ')}`);
        if (relations.leftOf.length) console.log(`  Left of: ${relations.leftOf.join(', ')}`);
        if (relations.rightOf.length) console.log(`  Right of: ${relations.rightOf.join(', ')}`);
        if (relations.inside) console.log(`  Inside: ${relations.inside}`);
        if (relations.overlaps.length) console.log(`  Overlaps: ${relations.overlaps.join(', ')}`);
      }
    }

    console.log('\n\nComparison: WITHOUT spatial relations...');
    const snapshotWithout = await browser.snapshot({
      layers: ['semantic', 'spatial'],
      filter: {
        viewportOnly: true,
        interactiveOnly: true
      },
      budget: { maxElements: 15 },
      includeSpatialRelations: false,
    });

    console.log(`Token estimate WITH relations: ${snapshotWithRelations.budgetUsed.tokensEstimate}`);
    console.log(`Token estimate WITHOUT relations: ${snapshotWithout.budgetUsed.tokensEstimate}`);

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
    console.log('\nDone.');
  }
}

testSpatialRelations();
