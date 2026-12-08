import { expect, test, type Page } from '@playwright/test';

interface Diagnostics {
  consoleErrors: string[];
  pageErrors: string[];
  externalRequests: string[];
  failedRequests: string[];
}

function attachDiagnostics(page: Page): Diagnostics {
  const diag: Diagnostics = {
    consoleErrors: [],
    pageErrors: [],
    externalRequests: [],
    failedRequests: [],
  };

  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') {
      diag.consoleErrors.push(text);
    } else if (
      msg.type() === 'warning' &&
      /WebGL|Shader|GL_INVALID|Context\s*Lost/i.test(text)
    ) {
      diag.consoleErrors.push(`[warn] ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    diag.pageErrors.push(err.message || String(err));
  });
  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) {
      return;
    }
    const parsed = new URL(url);
    if (parsed.host !== '127.0.0.1:4173' && parsed.host !== 'localhost:4173') {
      diag.externalRequests.push(url);
    }
  });
  page.on('requestfailed', (req) => {
    if (req.failure()?.errorText !== 'net::ERR_ABORTED') {
      diag.failedRequests.push(`${req.url()}: ${req.failure()?.errorText ?? 'failed'}`);
    }
  });

  return diag;
}

function assertCleanDiagnostics(diag: Diagnostics): void {
  expect(diag.consoleErrors, `Console errors: ${diag.consoleErrors.join('\n')}`).toEqual([]);
  expect(diag.pageErrors, `Page errors: ${diag.pageErrors.join('\n')}`).toEqual([]);
  expect(diag.externalRequests, `External requests: ${diag.externalRequests.join('\n')}`).toEqual([]);
  expect(diag.failedRequests, `Failed requests: ${diag.failedRequests.join('\n')}`).toEqual([]);
}

async function waitFrames(page: Page, count = 3): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = (): void => {
          left -= 1;
          if (left <= 0) resolve();
          else window.requestAnimationFrame(step);
        };
        window.requestAnimationFrame(step);
      }),
    count,
  );
}

async function waitRafMs(page: Page, ms: number): Promise<void> {
  await page.evaluate(
    (duration) =>
      new Promise<void>((resolve) => {
        const start = performance.now();
        const step = (now: number): void => {
          if (now - start >= duration) {
            resolve();
            return;
          }
          window.requestAnimationFrame(step);
        };
        window.requestAnimationFrame(step);
      }),
    ms,
  );
}

async function focusCanvas(page: Page): Promise<void> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.tagName !== 'CANVAS') {
      active.blur();
    }
    const canvas = document.querySelector('[data-testid="game-canvas"]');
    if (canvas instanceof HTMLElement) {
      canvas.focus({ preventScroll: true });
    }
  });
}

async function runSlashCommand(page: Page, cmd: string): Promise<string> {
  const input = page.getByTestId('chat-input');
  const log = page.getByTestId('chat-log');
  const beforeCount = await log.locator('.mc-chat-line').count();

  await focusCanvas(page);
  await page.keyboard.press('KeyT');
  await expect(input).toBeVisible();
  await input.fill(cmd);
  await input.press('Enter');
  await expect(input).toBeHidden();

  await expect
    .poll(() => log.locator('.mc-chat-line').count(), { timeout: 8_000 })
    .toBe(beforeCount + 1);

  const last = log.locator('.mc-chat-line').last();
  return ((await last.textContent()) ?? '').trim();
}

test.describe('M2 Vertical Slice Smoke Suite', () => {
  test('Procedural worldgen, weather visuals, tools, falling sand & worker chunk streaming run cleanly', async ({
    page,
  }) => {
    const diag = attachDiagnostics(page);
    await page.goto('/?rd=4&dpr=1&seed=1337&autostart=1', { waitUntil: 'domcontentloaded' });

    const canvas = page.getByTestId('game-canvas');
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    await waitFrames(page, 4);

    await focusCanvas(page);
    await page.keyboard.press('F3');
    await expect(page.getByTestId('f3-overlay')).toBeVisible();
    await expect(page.getByTestId('f3-biome')).toContainText(/Ebene|Plains/i);

    // Clear vs Rain vs Thunder sky & precipitation visual difference
    const clearShot = await canvas.screenshot({ animations: 'allow' });
    const rainMsg = await runSlashCommand(page, '/weather rain');
    expect(rainMsg).toMatch(/Regen|Rain/i);
    await waitFrames(page, 4);
    const rainShot = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(clearShot, rainShot)).not.toBe(0);

    const thunderMsg = await runSlashCommand(page, '/weather thunder');
    expect(thunderMsg).toMatch(/Gewitter|Thunder/i);
    await waitFrames(page, 4);
    const thunderShot = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(rainShot, thunderShot)).not.toBe(0);

    await runSlashCommand(page, '/weather clear');

    // Give M2 tools & blocks, place sand and water in creative
    await runSlashCommand(page, '/gamemode creative');
    await runSlashCommand(page, '/give diamond_pickaxe 1');
    await runSlashCommand(page, '/give sand 4');
    await runSlashCommand(page, '/give lava_bucket 1');
    await runSlashCommand(page, '/tp 0.5 64 0.5');

    // Aim down & place sand
    await focusCanvas(page);
    await page.keyboard.down('ArrowRight');
    await waitRafMs(page, 700);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('ArrowDown');
    await waitRafMs(page, 400);
    await page.keyboard.up('ArrowDown');

    const box = (await canvas.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.click(cx, cy, { button: 'right' });
    await waitFrames(page, 4);

    // Teleport far away to exercise dynamic chunk streaming & worker meshing
    await runSlashCommand(page, '/tp 180 95 180');
    await waitRafMs(page, 400);
    await waitFrames(page, 4);
    const farShot = await canvas.screenshot({ animations: 'allow' });
    expect(farShot.byteLength).toBeGreaterThan(4000);

    assertCleanDiagnostics(diag);
  });
});
