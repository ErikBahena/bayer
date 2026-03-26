import { BrowserController } from '../src/core';

async function playUptownFunk() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: false });

    console.log('\n=== Navigating to YouTube ===');
    await browser.navigate('https://www.youtube.com');
    await browser.wait({ for: 'network_idle', timeout: 5000 });

    console.log('\n=== Finding search box ===');
    let snapshot = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    const searchBox = snapshot.elements.find(
      (el) =>
        el.layers.semantic?.role === 'searchbox' ||
        el.layers.semantic?.role === 'combobox' ||
        (el.layers.semantic?.role === 'textbox' &&
          (el.layers.semantic?.name?.toLowerCase().includes('search') ||
           el.layers.dom?.selector?.includes('search')))
    );

    if (!searchBox) {
      throw new Error('Could not find search box');
    }

    console.log(`Found search box: ${searchBox.ref}`);

    console.log('\n=== Searching for "Bruno Mars Uptown Funk" ===');
    await browser.act({
      ref: searchBox.ref,
      action: 'click',
    });

    await browser.act({
      ref: searchBox.ref,
      action: 'type',
      value: 'bruno mars uptown funk',
    });

    console.log('\n=== Submitting search ===');
    snapshot = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    const searchButton = snapshot.elements.find(
      (el) =>
        el.layers.semantic?.role === 'button' &&
        (el.layers.semantic?.name?.toLowerCase().includes('search') ||
         el.layers.dom?.attributes?.['aria-label']?.toLowerCase().includes('search'))
    );

    if (searchButton) {
      await browser.act({ ref: searchButton.ref, action: 'click' });
    }

    await browser.wait({ for: 'network_idle', timeout: 5000 });
    await browser.wait({ for: 'timeout', timeout: 3000 });

    console.log('\n=== Finding video in results ===');
    const videoTitleResults = await browser.find({
      bySelector: 'a#video-title, ytd-video-renderer a, a[href*="/watch"]',
      visibleOnly: true,
      limit: 20,
    });

    console.log(`Found ${videoTitleResults.length} video links`);

    let videoToPlay = videoTitleResults.find(
      (el) =>
        el.layers.semantic?.name?.toLowerCase().includes('uptown funk') ||
        el.layers.semantic?.name?.toLowerCase().includes('bruno mars')
    );

    if (!videoToPlay && videoTitleResults.length > 0) {
      videoToPlay = videoTitleResults[0];
    }

    if (!videoToPlay) {
      throw new Error('Could not find video to play');
    }

    console.log(`\nClicking video: "${videoToPlay.layers.semantic?.name?.slice(0, 50)}"`);
    await browser.act({ ref: videoToPlay.ref, action: 'click' });

    await browser.wait({ for: 'network_idle', timeout: 8000 });

    console.log('\n=== Checking for ads ===');
    await browser.wait({ for: 'timeout', timeout: 3000 });

    for (let attempt = 0; attempt < 5; attempt++) {
      snapshot = await browser.snapshot({
        layers: ['semantic', 'dom'],
        filter: { interactiveOnly: true },
        budget: { maxElements: 50 },
      });

      const skipButton = snapshot.elements.find(
        (el) =>
          (el.layers.semantic?.role === 'button' &&
           (el.layers.semantic?.name?.toLowerCase().includes('skip') ||
            el.layers.dom?.selector?.includes('skip') ||
            el.layers.dom?.attributes?.['class']?.includes('skip')))
      );

      if (skipButton) {
        console.log('Found skip button - clicking...');
        await browser.act({ ref: skipButton.ref, action: 'click' });
        console.log('Ad skipped!');
        break;
      }

      if (attempt < 4) {
        console.log(`No skip button yet, waiting...`);
        await browser.wait({ for: 'timeout', timeout: 2000 });
      }
    }

    console.log('\n=== Done! "Uptown Funk" should be playing ===');
    console.log('Browser will stay open...');

    // Keep browser open indefinitely so you can enjoy the music
    await new Promise(() => {});

  } catch (error) {
    console.error('Error:', error);
  }
}

playUptownFunk();
