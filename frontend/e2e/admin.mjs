// Admin journey: dashboard → certify → close early with a reason → ledger tamper → key exchange → provisioning → audit.

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

export async function adminJourney({ page, base, step }) {
  await step('administrator lands on the dashboard', async () => {
    await page.goto(`${base}/login`);
    await page.getByRole('button', { name: /Election administrator/ }).click();
    await page.waitForURL('**/admin');
    await page.getByText('Live now').waitFor();
    await page.getByText('Certify Hybrid Work Policy').waitFor();
  });

  await step('the sidebar collapses to icons and remembers it', async () => {
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.getByRole('button', { name: 'Expand sidebar' }).waitFor();
    // The width animates for ~200 ms; wait for it to settle rather than measuring mid-transition.
    await page
      .waitForFunction(() => (document.querySelector('aside')?.getBoundingClientRect().width ?? 999) < 100, null, { timeout: 3000 })
      .catch(async () => {
        const width = await page.locator('aside').first().evaluate((el) => el.getBoundingClientRect().width);
        expect(false, `collapsed sidebar is ${width}px wide`);
      });
    await page.reload();
    await page.getByRole('button', { name: 'Expand sidebar' }).waitFor();
    await page.getByRole('link', { name: 'Sessions' }).first().click(); // icon link still works
    await page.waitForURL('**/admin/sessions');
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await page.getByRole('button', { name: 'Collapse sidebar' }).waitFor();
  });

  await step('a closed session can be certified', async () => {
    await page.getByRole('link', { name: 'Hybrid Work Policy' }).click();
    await page.getByRole('button', { name: 'Certify results' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Certify' }).click();
    await page.getByText('Results certified').waitFor();
  });

  await step('closing early requires a reason', async () => {
    await page.goto(`${base}/admin/sessions/SESS-004`);
    await page.getByRole('button', { name: 'Close voting' }).click();
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Close voting' });
    expect(await confirm.isDisabled(), 'close button should be disabled without a reason');
    await page.getByRole('dialog').getByRole('textbox').fill('End-to-end test');
    await confirm.click();
    await page.getByText('Voting closed').waitFor();
    await page.getByRole('tab', { name: /Audit trail/ }).click();
    await page.getByText('End-to-end test').waitFor();
  });

  await step('the ledger detects tampering', async () => {
    await page.goto(`${base}/admin/ledger?session=SESS-004`);
    await page.getByText('Chain intact').waitFor();
    await page.getByRole('button', { name: 'Tamper demo' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Alter block/ }).click();
    await page.getByText('Tampering detected').waitFor();
  });

  await step('key exchange health shows aborted runs', async () => {
    await page.goto(`${base}/admin/security`);
    await page.getByText('Error rate per exchange').waitFor();
    await page.getByRole('table', { name: 'Aborted key exchanges' }).waitFor();
  });

  await step('a setup code can be issued', async () => {
    await page.goto(`${base}/admin/provisioning`);
    await page.getByPlaceholder('Find a voter by name or id').fill('V010');
    await page.getByRole('button', { name: /V010/ }).click();
    await page.getByRole('button', { name: 'Issue code' }).click();
    await page.getByText('Give this code to').waitFor();
  });

  await step('the audit log filters by action', async () => {
    await page.goto(`${base}/admin/audit`);
    await page.getByRole('table').waitFor();
    await page.getByLabel('Filter by action').selectOption('CERTIFY_SESSION');
    expect((await page.locator('tbody tr').count()) === 3, 'expected 3 certification events');
  });

  await step('presenter reset restores the seeded data', async () => {
    await page.getByRole('button', { name: /Presenter controls/ }).click();
    await page.getByRole('button', { name: 'Reset demo data' }).click();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.goto(`${base}/admin/ledger?session=SESS-004`);
    await page.getByText('Chain intact').waitFor();
  });

  await step('no sideways scrolling on a phone', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/admin', '/admin/sessions', '/admin/ledger', '/admin/security']) {
      await page.goto(`${base}${path}`);
      await page.waitForTimeout(600);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow <= 0, `${path} overflows by ${overflow}px`);
    }
  });
}
