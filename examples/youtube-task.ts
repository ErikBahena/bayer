import { BrowserController } from '../src/core';

async function playYouTubeVideo() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: false }); // Visible so we can see it

    // Step 1: Go to YouTube
    console.log('\n=== Step 1: Navigate to YouTube ===');
    await browser.navigate('https://www.youtube.com');
    await browser.wait({ for: 'network_idle', timeout: 5000 });

    // Step 2: Find and use the search box
    console.log('\n=== Step 2: Find search box ===');
    let snapshot = await browser.snapshot({
      layers: ['semantic', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 50 },
    });

    // Look for search input
    const searchBox = snapshot.elements.find(
      (el) =>
        el.layers.semantic?.role === 'searchbox' ||
        el.layers.semantic?.role === 'combobox' ||
        (el.layers.semantic?.role === 'textbox' &&
          (el.layers.semantic?.name?.toLowerCase().includes('search') ||
           el.layers.dom?.selector?.includes('search')))
    );

    if (!searchBox) {
      console.log('Available elements:');
      for (const el of snapshot.elements.slice(0, 15)) {
        console.log(`  ${el.ref}: ${el.layers.semantic?.role} "${el.layers.semantic?.name?.slice(0, 30) || ''}"`);
      }
      throw new Error('Could not find search box');
    }

    console.log(`Found search box: ${searchBox.ref} (${searchBox.layers.semantic?.role})`);

    // Step 3: Type the search query
    console.log('\n=== Step 3: Type search query ===');
    await browser.act({
      ref: searchBox.ref,
      action: 'click',
    });

    await browser.act({
      ref: searchBox.ref,
      action: 'type',
      value: 'miguel y miguel dos gotas de agua',
    });

    // Step 4: Submit search (find and click search button or press Enter)
    console.log('\n=== Step 4: Submit search ===');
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
      console.log(`Found search button: ${searchButton.ref}`);
      await browser.act({ ref: searchButton.ref, action: 'click' });
    } else {
      // Try pressing Enter on the search box
      console.log('No search button found, will try to find it differently');
      // Look for any button near the search input
      const anySearchBtn = snapshot.elements.find(
        (el) => el.layers.semantic?.role === 'button' && el.layers.dom?.selector?.includes('search')
      );
      if (anySearchBtn) {
        await browser.act({ ref: anySearchBtn.ref, action: 'click' });
      }
    }

    // Wait for results to load
    console.log('Waiting for search results...');
    await browser.wait({ for: 'network_idle', timeout: 5000 });
    // Extra wait for YouTube's dynamic loading
    await browser.wait({ for: 'timeout', timeout: 3000 });

    // Step 5: Find the video in results
    console.log('\n=== Step 5: Find video in results ===');

    // YouTube uses custom elements - try direct selector approach
    console.log('Looking for video results with direct selectors...');
    const videoTitleResults = await browser.find({
      bySelector: 'a#video-title, ytd-video-renderer a, a[href*="/watch"]',
      visibleOnly: true,
      limit: 20,
    });

    console.log(`Found ${videoTitleResults.length} video links via selector`);
    for (const link of videoTitleResults.slice(0, 10)) {
      console.log(`  ${link.ref}: "${link.layers.semantic?.name?.slice(0, 60) || 'no name'}"`);
    }

    // Also try extracting data directly
    const extractedLinks = await browser.extract({
      selector: 'a[href*="/watch"]',
      format: 'structured',
      includeChildren: false,
    });

    console.log(`\nExtracted ${extractedLinks.length} watch links`);
    for (const link of extractedLinks.slice(0, 5)) {
      console.log(`  href: ${link.attrs?.href?.slice(0, 50) || 'none'}, text: ${link.text?.slice(0, 40) || 'none'}`);
    }

    // Find the best match
    let videoToPlay = videoTitleResults.find(
      (el) =>
        el.layers.semantic?.name?.toLowerCase().includes('dos gotas') ||
        el.layers.semantic?.name?.toLowerCase().includes('miguel')
    );

    if (!videoToPlay && videoTitleResults.length > 0) {
      videoToPlay = videoTitleResults[0];
    }

    if (!videoToPlay) {
      // Fallback: full snapshot search
      console.log('\nFalling back to full snapshot...');
      snapshot = await browser.snapshot({
        layers: ['semantic', 'dom'],
        filter: { interactiveOnly: false, viewportOnly: false },
        budget: { maxElements: 200 },
      });

      console.log(`Snapshot has ${snapshot.elements.length} elements`);

      // Show all elements with href containing watch
      const watchLinks = snapshot.elements.filter(
        el => el.layers.dom?.attributes?.['href']?.includes('/watch')
      );
      console.log(`Found ${watchLinks.length} elements with /watch href`);

      videoToPlay = watchLinks[0];
    }

    if (!videoToPlay) {
      throw new Error('Could not find video to play');
    }

    console.log(`\nClicking video: ${videoToPlay.ref} - "${videoToPlay.layers.semantic?.name?.slice(0, 50)}"`);
    await browser.act({ ref: videoToPlay.ref, action: 'click' });

    // Wait for video page to load
    await browser.wait({ for: 'network_idle', timeout: 8000 });

    // Step 6: Handle ads if present
    console.log('\n=== Step 6: Check for ads ===');

    // Wait a bit for ad to potentially appear
    await browser.wait({ for: 'timeout', timeout: 3000 });

    // Look for skip ad button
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
        console.log(`Found skip button: ${skipButton.ref} - clicking...`);
        await browser.act({ ref: skipButton.ref, action: 'click' });
        console.log('Ad skipped!');
        break;
      }

      // Also check for "Skip Ads" text
      const skipText = snapshot.elements.find(
        (el) => el.layers.semantic?.name?.toLowerCase().includes('skip ad')
      );

      if (skipText) {
        console.log(`Found skip element: ${skipText.ref} - clicking...`);
        await browser.act({ ref: skipText.ref, action: 'click' });
        break;
      }

      if (attempt < 4) {
        console.log(`Attempt ${attempt + 1}: No skip button yet, waiting...`);
        await browser.wait({ for: 'timeout', timeout: 2000 });
      }
    }

    console.log('\n=== Done! Video should be playing ===');
    console.log('Keeping browser open for 30 seconds...');
    await browser.wait({ for: 'timeout', timeout: 30000 });

  } catch (error) {
    console.error('Error:', error);
    // Take a screenshot to see what's happening
    console.log('\nTaking debug screenshot...');
    const analysis = await browser.analyzeForScreenshot();
    console.log('Page analysis:', analysis.contentTypes);
  } finally {
    console.log('\nClosing browser...');
    await browser.close();
  }
}

playYouTubeVideo();
