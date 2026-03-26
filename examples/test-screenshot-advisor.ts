import { BrowserController } from '../src/core';

async function testScreenshotAdvisor() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: true });

    // Test 1: Regular page (should have minimal suggestions)
    console.log('\n=== Test 1: Regular page (example.com) ===');
    await browser.navigate('https://example.com');

    const analysis1 = await browser.analyzeForScreenshot();
    console.log('Should screenshot:', analysis1.shouldScreenshot);
    console.log('Content types:', analysis1.contentTypes);
    console.log('Suggestions:', analysis1.suggestions.length);
    for (const s of analysis1.suggestions) {
      console.log(`  [${s.priority}] ${s.reason}: ${s.description}`);
    }

    // Test 2: Canvas-heavy page (should suggest screenshot)
    console.log('\n=== Test 2: Interactive demo with canvas ===');
    await browser.navigate('https://codepen.io');

    const analysis2 = await browser.analyzeForScreenshot();
    console.log('Should screenshot:', analysis2.shouldScreenshot);
    console.log('Content types:', analysis2.contentTypes);
    console.log('Suggestions:', analysis2.suggestions.length);
    for (const s of analysis2.suggestions.slice(0, 3)) {
      console.log(`  [${s.priority}] ${s.reason}: ${s.description}`);
    }

    // Test 3: Snapshot-based analysis
    console.log('\n=== Test 3: Snapshot-based analysis ===');
    await browser.navigate('https://news.ycombinator.com');

    const snapshot = await browser.snapshot({
      layers: ['semantic'],
      budget: { maxElements: 30 },
    });

    const suggestions = browser.getScreenshotSuggestions(snapshot);
    console.log(`Found ${suggestions.length} suggestions from snapshot analysis`);
    for (const s of suggestions.slice(0, 5)) {
      console.log(`  [${s.priority}] ${s.reason}: ${s.description}`);
    }

    // Test 4: Repeated failures
    console.log('\n=== Test 4: Simulating repeated failures ===');
    // Try to interact with a non-existent element multiple times
    const fakeRef = '@e9999' as const;

    const result1 = await browser.act({ ref: fakeRef, action: 'click' });
    console.log(`First attempt - success: ${result1.success}, suggestion: ${result1.screenshotSuggestion?.reason || 'none'}`);

    const result2 = await browser.act({ ref: fakeRef, action: 'click' });
    console.log(`Second attempt - success: ${result2.success}, suggestion: ${result2.screenshotSuggestion?.reason || 'none'}`);

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
    console.log('\nDone.');
  }
}

testScreenshotAdvisor();
