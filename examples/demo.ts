import { BrowserController } from '../src/core';

async function demo() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: false });

    console.log('Navigating to example.com...');
    const context = await browser.navigate('https://example.com');
    console.log('Page context:', context);

    console.log('\nTaking snapshot (semantic + spatial layers)...');
    const snapshot = await browser.snapshot({
      layers: ['semantic', 'spatial'],
      filter: { interactiveOnly: false },
      budget: { maxElements: 20 },
    });

    console.log(`Found ${snapshot.elements.length} elements`);
    console.log('Budget used:', snapshot.budgetUsed);

    for (const el of snapshot.elements.slice(0, 5)) {
      console.log('\n---');
      console.log(`Ref: ${el.ref}`);
      if (el.layers.semantic) {
        console.log(`Role: ${el.layers.semantic.role}`);
        console.log(`Name: ${el.layers.semantic.name}`);
      }
      if (el.layers.spatial) {
        console.log(`In viewport: ${el.layers.spatial.inViewport}`);
        console.log(`BBox: ${JSON.stringify(el.layers.spatial.bbox)}`);
      }
    }

    // Find specific elements
    console.log('\n\nFinding links...');
    const links = await browser.find({
      byRole: 'link',
      visibleOnly: true,
    });

    console.log(`Found ${links.length} links`);
    for (const link of links) {
      console.log(`- ${link.ref}: "${link.layers.semantic?.name}"`);
    }

    // Example interaction
    const firstLink = links[0];
    if (firstLink) {
      console.log(`\nClicking first link: ${firstLink.ref}`);
      const result = await browser.act({
        ref: firstLink.ref,
        action: 'click',
      });
      console.log('Action result:', result);

      if (result.success) {
        await browser.wait({ for: 'network_idle', timeout: 3000 });

        const newSnapshot = await browser.snapshot({
          layers: ['semantic'],
          budget: { maxElements: 10 },
        });
        console.log('\nAfter click, page has', newSnapshot.elements.length, 'elements');
        console.log('New URL:', newSnapshot.context.url);
      }
    }
  } catch (error) {
    console.error('Error:', error);
  } finally {
    console.log('\nClosing browser...');
    await browser.close();
  }
}

demo();
