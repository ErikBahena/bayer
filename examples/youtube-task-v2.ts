import { BrowserController } from '../src/core';

async function playYouTubeVideo() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: false });

    // Step 1: Go to YouTube
    console.log('\n=== Step 1: Navigate to YouTube ===');
    await browser.navigate('https://www.youtube.com');
    await browser.wait({ for: 'network_idle', timeout: 5000 });

    // Step 2: Search using the new convenience method
    console.log('\n=== Step 2: Search for the song ===');
    const searchResult = await browser.search('miguel y miguel dos gotas de agua');

    if (!searchResult.success) {
      throw new Error(`Search failed: ${searchResult.error}`);
    }
    console.log('Search submitted successfully');

    // Wait for results to fully load (YouTube is slow)
    await browser.wait({ for: 'timeout', timeout: 3000 });

    // Step 3: Find and click the video using the new findClickable method
    console.log('\n=== Step 3: Find video to play ===');

    // Look for videos with /watch href and matching text
    const videos = await browser.findClickable({
      href: '/watch',
      text: 'dos gotas',
      limit: 10,
    });

    console.log(`Found ${videos.length} matching videos:`);
    for (const v of videos.slice(0, 5)) {
      console.log(`  ${v.ref}: "${v.layers.semantic?.name?.slice(0, 50) || 'no name'}"`);
      if (v.layers.semantic?.href) {
        console.log(`    href: ${v.layers.semantic.href.slice(0, 60)}`);
      }
    }

    // If no text match, try just finding any video
    let videoToPlay = videos.find(v =>
      v.layers.semantic?.name?.toLowerCase().includes('miguel') ||
      v.layers.semantic?.name?.toLowerCase().includes('gotas')
    );

    if (!videoToPlay && videos.length > 0) {
      // Fall back to first video result
      const firstVideo = videos[0];
      if (firstVideo) {
        videoToPlay = firstVideo;
      }
    }

    if (!videoToPlay) {
      // Last resort: any watch link
      const anyVideos = await browser.findClickable({ href: '/watch', limit: 5 });
      if (anyVideos.length > 0) {
        videoToPlay = anyVideos[0];
      }
    }

    if (!videoToPlay) {
      throw new Error('Could not find any video to play');
    }

    console.log(`\nPlaying: ${videoToPlay.ref} - "${videoToPlay.layers.semantic?.name?.slice(0, 60)}"`);
    await browser.act({ ref: videoToPlay.ref, action: 'click' });

    // Wait for video page
    await browser.wait({ for: 'network_idle', timeout: 5000 });

    // Step 4: Handle ads
    console.log('\n=== Step 4: Check for ads ===');

    for (let attempt = 0; attempt < 5; attempt++) {
      await browser.wait({ for: 'timeout', timeout: 2000 });

      // Look for skip button
      const skipButtons = await browser.findClickable({
        text: 'skip',
        limit: 5,
      });

      const skipButton = skipButtons.find(b =>
        b.layers.semantic?.name?.toLowerCase().includes('skip')
      );

      if (skipButton) {
        console.log(`Found skip button: ${skipButton.ref}`);
        await browser.act({ ref: skipButton.ref, action: 'click' });
        console.log('Ad skipped!');
        break;
      }

      if (attempt === 0) {
        console.log('No ad detected or ad not skippable yet...');
      }
    }

    console.log('\n=== Done! Video should be playing ===');
    console.log('Keeping browser open for 60 seconds (testing past 44s mark)...');
    await browser.wait({ for: 'timeout', timeout: 60000 });

  } catch (error) {
    console.error('Error:', error);
  } finally {
    console.log('\nClosing browser...');
    await browser.close();
  }
}

playYouTubeVideo();
