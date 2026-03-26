import { BrowserController } from '../src/core';

async function testFormContext() {
  const browser = new BrowserController();

  try {
    console.log('Launching browser...');
    await browser.launch({ headless: true });

    // Navigate to a page with forms
    console.log('Navigating to httpbin form page...');
    await browser.navigate('https://httpbin.org/forms/post');

    console.log('\n=== Snapshot with interactive layer ===');
    const snapshot = await browser.snapshot({
      layers: ['semantic', 'interactive', 'dom'],
      filter: { interactiveOnly: true },
      budget: { maxElements: 30 },
    });

    console.log(`Found ${snapshot.elements.length} interactive elements\n`);

    // Find form fields and their form refs
    const formFields = snapshot.elements.filter(
      (el) => el.layers.interactive?.formContext
    );

    console.log(`Form fields found: ${formFields.length}\n`);

    // Group fields by form ref
    const formGroups = new Map<string, typeof formFields>();
    for (const field of formFields) {
      const formRef = field.layers.interactive?.formContext?.formRef || 'unknown';
      if (!formGroups.has(formRef)) {
        formGroups.set(formRef, []);
      }
      formGroups.get(formRef)!.push(field);
    }

    console.log('Form fields grouped by form:');
    for (const [formRef, fields] of formGroups) {
      console.log(`\n  Form ${formRef}:`);
      for (const field of fields) {
        const fc = field.layers.interactive?.formContext;
        console.log(
          `    ${field.ref}: ${fc?.fieldType}${fc?.required ? ' (required)' : ''} - "${field.layers.semantic?.name || ''}"`
        );
        if (fc?.validation) {
          console.log(`      Validation: ${fc.validation}`);
        }
      }
    }

    // Verify the form ref exists in the snapshot
    console.log('\n=== Verifying form refs exist ===');
    for (const formRef of formGroups.keys()) {
      if (formRef === 'unknown' || formRef === '@e0') continue;

      const formElement = snapshot.elements.find((el) => el.ref === formRef);
      if (formElement) {
        console.log(`✓ Form ${formRef} found - role: ${formElement.layers.semantic?.role}`);
      } else {
        // Form might not be in the snapshot if it's not "interesting" by default
        console.log(`ℹ Form ${formRef} not in snapshot (may need to query separately)`);
      }
    }

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
    console.log('\nDone.');
  }
}

testFormContext();
