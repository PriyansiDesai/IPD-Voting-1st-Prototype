// Voter journey: sign in → first-time setup → ballot → eavesdropper abort → retry → receipt → verify → results.

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

/** Change presenter settings the way the panel would (persisted demo settings). */
async function setDemo(page, patch) {
  await page.evaluate((p) => {
    const key = 'quantumvote-demo-settings';
    const v = JSON.parse(localStorage.getItem(key) ?? '{"state":{},"version":0}');
    v.state = { ...v.state, ...p };
    localStorage.setItem(key, JSON.stringify(v));
  }, patch);
}

async function castFor(page, base, candidate) {
  await page.goto(`${base}/sessions/SESS-004`);
  await page.getByRole('radio', { name: new RegExp(candidate) }).click();
  await page.getByRole('button', { name: /Review vote/ }).click();
  await page.getByRole('button', { name: 'Cast my vote' }).click();
  await page.waitForURL('**/casting');
}

export async function voterJourney({ page, base, step }) {
  await step('sign-in page suggests the demo voter', async () => {
    await page.goto(`${base}/login`);
    await page.getByRole('button', { name: /Priya Sharma/ }).waitFor();
  });

  await step('first sign-in goes to first-time setup', async () => {
    await page.getByRole('button', { name: /Priya Sharma/ }).click();
    await page.waitForURL('**/provision');
  });

  await step('a wrong setup code is rejected', async () => {
    await page.getByLabel('Setup code').fill('PROV-WRONG-CODE');
    await page.getByRole('button', { name: 'Link my account' }).click();
    await page.getByRole('alert').filter({ hasText: 'invalid' }).waitFor();
  });

  await step('the demo code links the account', async () => {
    await page.getByRole('button', { name: 'Use it' }).click();
    await page.getByRole('button', { name: 'Link my account' }).click();
    await page.waitForURL('**/sessions');
    await page.getByText('Your vote is waiting').waitFor();
  });

  await step('ballot lists all 15 candidates', async () => {
    await page.getByRole('link', { name: /Vote now/ }).first().click();
    await page.getByRole('radio').first().waitFor();
    expect((await page.getByRole('radio').count()) === 15, 'expected 15 candidates');
  });

  await step('an eavesdropper aborts the vote and records nothing', async () => {
    await setDemo(page, { eavesdrop: true, speed: 'fast' });
    await castFor(page, base, 'Diya Patel');
    await page.getByText('We stopped your vote to keep it safe').waitFor({ timeout: 15000 });
    await page.goto(`${base}/sessions/SESS-004`);
    await page.getByRole('radio').first().waitFor(); // still able to vote
  });

  await step('retrying without the eavesdropper records the vote', async () => {
    await setDemo(page, { eavesdrop: false });
    await castFor(page, base, 'Diya Patel');
    await page.getByText('Your vote is recorded').waitFor({ timeout: 15000 });
  });

  await step('the receipt opens and verifies on an intact chain', async () => {
    await page.getByRole('link', { name: /View receipt/ }).click();
    await page.getByText('Vote recorded').waitFor();
    await page.getByRole('link', { name: /Verify on the ledger/ }).click();
    await page.getByText('Vote verified').waitFor({ timeout: 10000 });
  });

  await step('voting twice is not possible', async () => {
    await page.goto(`${base}/sessions/SESS-004`);
    await page.getByText('already voted').waitFor();
  });

  await step('results stay hidden until voting closes', async () => {
    await page.goto(`${base}/sessions/SESS-004/results`);
    await page.getByText('Results aren’t available yet').waitFor();
  });

  await step('closed-session results show the winner', async () => {
    await page.goto(`${base}/sessions/SESS-001/results`);
    await page.getByText('Final results').waitFor();
    await page.getByText(/ahead of/).waitFor();
  });

  await step('the How it works page explains each step', async () => {
    await page.goto(`${base}/about`);
    await page.getByRole('heading', { name: 'The journey of a vote' }).waitFor();
    expect((await page.getByText(/^Step \d$/).count()) === 5, 'expected 5 steps');
  });

  await step('no sideways scrolling on a phone', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/sessions', '/sessions/SESS-001/results', '/about']) {
      await page.goto(`${base}${path}`);
      await page.waitForTimeout(600);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow <= 0, `${path} overflows by ${overflow}px`);
    }
  });
}
