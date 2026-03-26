import { BrowserController } from '../src/core';

async function testPagination() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: true });

    // Navigate to a page with many elements
    console.log('Navigating to Hacker News (lots of links)...');
    await browser.navigate('https://news.ycombinator.com');

    // Take first page with small limit
    console.log('\n=== First page (limit 10) ===');
    const page1 = await browser.snapshot({
      layers: ['semantic'],
      filter: { interactiveOnly: true, viewportOnly: false },
      budget: { maxElements: 10 },
    });

    console.log(`Returned: ${page1.elements.length} elements`);
    console.log(`Total available: ${page1.pagination?.totalAvailable || 'N/A'}`);
    console.log(`Has more: ${page1.pagination?.hasMore}`);
    console.log(`Continue token: ${page1.pagination?.continueToken ? 'present' : 'none'}`);

    // Show first few elements
    console.log('\nFirst page elements:');
    for (const el of page1.elements.slice(0, 5)) {
      console.log(`  ${el.ref}: ${el.layers.semantic?.role} "${el.layers.semantic?.name?.slice(0, 30) || ''}"`);
    }

    // Continue to second page
    if (page1.pagination?.continueToken) {
      console.log('\n=== Second page (continuing) ===');
      const page2 = await browser.snapshot({
        layers: ['semantic'],
        filter: { interactiveOnly: true, viewportOnly: false },
        budget: { maxElements: 10 },
        continueToken: page1.pagination.continueToken,
      });

      console.log(`Returned: ${page2.elements.length} elements`);
      console.log(`Has more: ${page2.pagination?.hasMore}`);

      console.log('\nSecond page elements:');
      for (const el of page2.elements.slice(0, 5)) {
        console.log(`  ${el.ref}: ${el.layers.semantic?.role} "${el.layers.semantic?.name?.slice(0, 30) || ''}"`);
      }

      // Continue to third page
      if (page2.pagination?.continueToken) {
        console.log('\n=== Third page (continuing) ===');
        const page3 = await browser.snapshot({
          layers: ['semantic'],
          filter: { interactiveOnly: true, viewportOnly: false },
          budget: { maxElements: 10 },
          continueToken: page2.pagination.continueToken,
        });

        console.log(`Returned: ${page3.elements.length} elements`);
        console.log(`Has more: ${page3.pagination?.hasMore}`);

        console.log('\nThird page elements:');
        for (const el of page3.elements.slice(0, 5)) {
          console.log(`  ${el.ref}: ${el.layers.semantic?.role} "${el.layers.semantic?.name?.slice(0, 30) || ''}"`);
        }
      }
    }

    // Test that refs don't collide between pages
    console.log('\n=== Verifying ref uniqueness ===');
    const allRefs = new Set<string>();
    let collisions = 0;

    const fullSnapshot = await browser.snapshot({
      layers: ['semantic'],
      filter: { interactiveOnly: true, viewportOnly: false },
      budget: { maxElements: 50 },
    });

    for (const el of fullSnapshot.elements) {
      if (allRefs.has(el.ref)) {
        collisions++;
      }
      allRefs.add(el.ref);
    }

    console.log(`Total refs collected: ${allRefs.size}`);
    console.log(`Collisions: ${collisions}`);

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
    console.log('\nDone.');
  }
}

testPagination();
