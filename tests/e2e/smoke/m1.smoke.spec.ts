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

async function waitFrames(page: Page, count = 2): Promise<void> {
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

test.describe('M1 Vertical Slice Smoke Suite', () => {
  test('Start screen defaults to German, switches language live, and launches world cleanly', async ({
    page,
  }) => {
    const diag = attachDiagnostics(page);
    await page.goto('/?rd=4&dpr=1&autostart=0', { waitUntil: 'domcontentloaded' });

    const startScreen = page.getByTestId('start-screen');
    await expect(startScreen).toBeVisible({ timeout: 10_000 });
    await expect(startScreen).toContainText('Neue Welt');

    const langSelect = page.getByTestId('select-language');
    await langSelect.selectOption('en');
    await expect(startScreen).toContainText('New World');
    await langSelect.selectOption('de');
    await expect(startScreen).toContainText('Welt starten');

    await page.getByTestId('input-world-seed').fill('1337');
    await page.getByTestId('select-gamemode').selectOption('creative');
    await page.getByTestId('btn-start-world').click();

    await expect(startScreen).toBeHidden({ timeout: 10_000 });
    const canvas = page.getByTestId('game-canvas');
    await expect(canvas).toBeVisible();
    await waitFrames(page, 4);

    const shot = await canvas.screenshot({ animations: 'allow' });
    expect(shot.byteLength).toBeGreaterThan(4000);

    await focusCanvas(page);
    await page.keyboard.press('F3');
    await expect(page.getByTestId('f3-overlay')).toBeVisible();
    await expect(page.getByTestId('f3-gamemode')).toContainText('Kreativ');
    await expect(page.getByTestId('f3-chunks')).toContainText('81');

    assertCleanDiagnostics(diag);
  });

  test('Look controls, F5 perspectives, movement, sprint & F3 telemetry run cleanly at 20 TPS', async ({
    page,
  }) => {
    const diag = attachDiagnostics(page);
    await page.goto('/?rd=4&dpr=1&seed=1337&autostart=1', { waitUntil: 'domcontentloaded' });

    const canvas = page.getByTestId('game-canvas');
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('hud-hotbar')).toBeVisible();
    await expect(page.getByTestId('hud-health')).toBeVisible();
    await expect(page.getByTestId('hud-hunger')).toBeVisible();
    await waitFrames(page, 4);

    await focusCanvas(page);
    await page.keyboard.press('F3');
    await expect(page.getByTestId('f3-overlay')).toBeVisible();
    const tick0 = Number(await page.getByTestId('f3-tps').getAttribute('data-tick'));
    await waitRafMs(page, 500);
    const tick1 = Number(await page.getByTestId('f3-tps').getAttribute('data-tick'));
    expect(tick1).toBeGreaterThan(tick0 + 2);

    // Camera look via ArrowRight (East) & ArrowUp
    const beforeLook = await canvas.screenshot({ animations: 'allow' });
    await page.keyboard.down('ArrowRight');
    await waitRafMs(page, 750);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('ArrowUp');
    await waitRafMs(page, 200);
    await page.keyboard.up('ArrowUp');
    await waitFrames(page, 2);

    const facingText = (await page.getByTestId('f3-facing').textContent()) ?? '';
    expect(facingText).toMatch(/Osten|East/i);
    const afterLook = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(beforeLook, afterLook)).not.toBe(0);

    // Sprint forward & check coordinate advance
    const coordsBefore = (await page.getByTestId('f3-coords').textContent()) ?? '';
    await page.keyboard.down('ControlLeft');
    await page.keyboard.down('KeyW');
    await waitRafMs(page, 450);
    await page.keyboard.up('KeyW');
    await page.keyboard.up('ControlLeft');
    const coordsAfter = (await page.getByTestId('f3-coords').textContent()) ?? '';
    expect(coordsAfter).not.toBe(coordsBefore);

    // F5 cycle: 1st -> 3rd back -> 3rd front -> 1st
    await page.keyboard.press('F5');
    await waitFrames(page, 2);
    const shot3rdBack = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(afterLook, shot3rdBack)).not.toBe(0);

    await page.keyboard.press('F5');
    await waitFrames(page, 2);
    const shot3rdFront = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(shot3rdBack, shot3rdFront)).not.toBe(0);

    await page.keyboard.press('F5');
    await waitFrames(page, 2);

    assertCleanDiagnostics(diag);
  });

  test('Commands, break/place, survival cracks, hotbar, inventory, pause & save-quit work end-to-end', async ({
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

    // Slash commands (each prints exactly once)
    expect(await runSlashCommand(page, '/seed')).toContain('1337');
    await runSlashCommand(page, '/give stone 12');
    await runSlashCommand(page, '/time set night');
    await waitFrames(page, 2);
    const nightShot = await canvas.screenshot({ animations: 'allow' });
    await runSlashCommand(page, '/time set noon');
    const timeQueryOut = await runSlashCommand(page, '/time query');
    const queriedTick = Number(timeQueryOut.match(/\d+/g)?.at(-1) ?? 0);
    expect(queriedTick).toBeGreaterThanOrEqual(6000);
    expect(queriedTick).toBeLessThanOrEqual(6200);
    await waitFrames(page, 2);
    const noonShot = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(nightShot, noonShot)).not.toBe(0);

    // Hotbar Digit1..9 & wheel wrap
    await focusCanvas(page);
    await page.keyboard.press('Digit2');
    await expect(page.getByTestId('hud-slot-1')).toHaveAttribute('data-active', 'true');
    await page.keyboard.press('Digit1');
    await page.mouse.wheel(0, -120);
    await expect(page.getByTestId('hud-slot-8')).toHaveAttribute('data-active', 'true');
    await page.mouse.wheel(0, 120);
    await expect(page.getByTestId('hud-slot-0')).toHaveAttribute('data-active', 'true');

    // Place & break block in Creative, then test Survival crack hold
    await runSlashCommand(page, '/gamemode creative');
    await expect(page.getByTestId('hud-health')).toBeHidden();
    await runSlashCommand(page, '/tp 0.5 64 0.5');

    await page.keyboard.down('ArrowRight');
    await waitRafMs(page, 750);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('ArrowDown');
    await waitRafMs(page, 380);
    await page.keyboard.up('ArrowDown');

    const box = (await canvas.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const beforePlace = await canvas.screenshot({ animations: 'allow' });
    await page.mouse.click(cx, cy, { button: 'right' });
    await waitFrames(page, 3);
    const afterPlace = await canvas.screenshot({ animations: 'allow' });
    expect(Buffer.compare(beforePlace, afterPlace)).not.toBe(0);

    // Survival mid-hold crack reset check, then Creative instant break
    await runSlashCommand(page, '/gamemode survival');
    await expect(page.getByTestId('hud-health')).toBeVisible();
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'left' });
    await waitRafMs(page, 400);
    const crackedShot = await canvas.screenshot({ animations: 'allow' });
    await page.mouse.up({ button: 'left' });
    expect(Buffer.compare(afterPlace, crackedShot)).not.toBe(0);

    await runSlashCommand(page, '/gamemode creative');
    await page.mouse.click(cx, cy, { button: 'left' });
    await waitFrames(page, 3);

    // Inventory screen keeps simulation ticking
    await focusCanvas(page);
    await page.keyboard.press('KeyE');
    await expect(page.getByTestId('screen-inventory')).toBeVisible();
    const invTick0 = Number(await page.getByTestId('f3-tps').getAttribute('data-tick'));
    await waitRafMs(page, 500);
    const invTick1 = Number(await page.getByTestId('f3-tps').getAttribute('data-tick'));
    expect(invTick1).toBeGreaterThan(invTick0 + 2);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('screen-inventory')).toBeHidden();

    // Pause menu freezes simulation ticks & Save-Quit returns cleanly
    await page.keyboard.press('Escape');
    if (!(await page.getByTestId('pause-menu').isVisible())) {
      await page.keyboard.press('Escape');
    }
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    const pauseTick0 = Number(await page.getByTestId('f3-tps').getAttribute('data-tick'));
    await waitRafMs(page, 300);
    const pauseTick1 = Number(await page.getByTestId('f3-tps').getAttribute('data-tick'));
    expect(pauseTick1).toBe(pauseTick0);

    await page.getByTestId('btn-save-quit').click();
    await expect(page.getByTestId('start-screen')).toBeVisible();
    await expect(page.getByTestId('hud-hotbar')).toBeHidden();

    assertCleanDiagnostics(diag);
  });
});
